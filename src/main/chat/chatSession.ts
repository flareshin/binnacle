import { createHash } from 'node:crypto';
import type { AccountInfo, ModelInfo, PermissionResult, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { authFailedText, NOT_SIGNED_IN_TEXT, warnedKeySource, type ChatAuth } from '../../shared/auth.ts';
import { CHAT_PERMISSION_MODE, COMPACTED_TEXT, REPLY_CUT_OFF_TEXT, effortLevelsFor, isEffortLevel, MAX_QUESTIONS, NEW_CONVERSATION_REFUSED, startsNewConversation, type ChatControls, type ChatImage, type ChatItem, type ChatModelOption, type ChatUsage, type EffortLevel, type PermissionChoice, type PermissionResolution } from '../../shared/chat.ts';
import type { SessionDelivery } from '../../shared/delivery.ts';
import type { SessionState } from '../../shared/ipc.ts';
import type { SessionDeny } from '../keelLogs.ts';
import type { SpawnEnv } from '../spawnEnv.ts';
import { hideSecrets } from '../ownerConfirm.ts';
import { authLogFields, chatAuth, isAuthError, unreadAuth } from './chatAuth.ts';
import { chatCommands, shownParts, commandNames, fileEditFrom, identicalCallKey, QUESTION_TOOL, permissionInputPreview, questionsFrom, sessionAllowKey, toolCallItem, toolCallsCutOff, toolResults, toolTarget, contextUseFrom, tokensByBillingClass, usageFrom } from './chatItems.ts';
import { pinnedClaudeSpawner, type SpawnChild } from './chatProcess.ts';
import type { AskOwner, ChatQuery, ChatQueryStarter, OwnerAsk } from './chatQuery.ts';
import { DeliveryTracker } from './deliveryTracker.ts';
import { InputQueue } from './inputQueue.ts';
import type { ShellTabsReader } from '../shellOutput.ts';
import type { ChatSessionsAccess, SessionsAccess } from './sessionReport.ts';
import { sentMessageText, type CoordinationAccess, type SessionCoordination } from './sessionSend.ts';
import { OWNER_CONFIRMED_TOOLS, type ProgressNotesAccess } from './shellTool.ts';

export { QUESTION_TOOL };
export const DENIED_BY_OWNER = 'The owner denied this in binnacle.';
const CALL_KEY_ENCODING = 'utf16le';
export const CANCELLED_BY_STOP = 'The owner stopped the turn in binnacle.';
export const OTHER_CONVERSATION_STARTED = 'Chat closed: claude started a new conversation inside this tab. binnacle matches keel denies and Resume to the conversation the tab began with, so it stopped here. Open a new chat.';
export const QUESTIONS_OUT_OF_RANGE = `binnacle shows 1 to ${MAX_QUESTIONS} questions per card; this question request was denied.`;
const STDERR_TAIL_CHARS = 4096;
const LOGGED_STDERR_LINE_CHARS = 120;
const LOGGED_ERROR_CHARS = 120;
const SDK_STDERR_MARK = '. stderr: ';
const URL_TARGET = /^[a-z][a-z0-9+.-]*:\/\//i;
const PATH_TARGET = /^(?:\/|~|\.{1,2}\/)/;

type OwnerMessage = Extract<ChatItem, { kind: 'message' }>;

interface QueuedMessage {
  message: OwnerMessage;
  images: readonly ChatImage[];
  typedAfterStop: boolean;
  held: boolean;
}

export interface ChatSessionRequest {
  sessionId: string;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
  resume?: { history: readonly ChatItem[] };
  readShellTabs: ShellTabsReader;
  progress?: ProgressNotesAccess;
  sessions?: SessionsAccess;
  coordination?: SessionCoordination;
}

export interface ChatSessionEvents {
  item(item: ChatItem): void;
  state(state: SessionState): void;
  started(pid: number): void;
  exited?(pid: number): void;
  auth(auth: ChatAuth): void;
  controls?(controls: ChatControls): void;
  usage?(usage: ChatUsage): void;
  delivery(delivery: SessionDelivery): void;
}

export interface ChatSessionDeps {
  startQuery: ChatQueryStarter;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
  readDenies: (sessionId: string) => Promise<SessionDeny[]>;
  permissionPromptsDeniedIn: () => string | null;
  spawnChild?: SpawnChild;
}

type AnswerWaiter = (result: PermissionResult) => void;

interface AskedCall {
  toolUseId: string;
  toolAndInput: string;
}

interface PendingCard {
  itemId: string;
  call: AskedCall | null;
  waiters: Set<AnswerWaiter>;
}

type OwnerConfirmedCard = { raisedBy: 'sdk'; approvalKey: string } | { raisedBy: 'binnacle' };

type Pending = PendingCard & ({ kind: 'permission'; sessionKey: string | null; ownerConfirmed: OwnerConfirmedCard | null } | { kind: 'question'; input: Record<string, unknown> });

const CANCELLED: PermissionResult = { behavior: 'deny', message: CANCELLED_BY_STOP, interrupt: true };

const STOPPED_TEXT = 'Stopped.';

export class ChatSession {
  readonly #deps: ChatSessionDeps;
  readonly #events: ChatSessionEvents;
  readonly #request: ChatSessionRequest;
  readonly #inputs = new InputQueue<SDKUserMessage>();
  readonly #items = new Map<string, ChatItem>();
  readonly #pending = new Map<string, Pending>();
  readonly #openCardByToolUse = new Map<string, string>();
  readonly #answeredCalls = new Map<string, { toolAndInput: string; result: PermissionResult }>();
  readonly #toolStartedAt = new Map<string, number>();
  readonly #allowedThisSession = new Set<string>();
  readonly #ownerApprovals = new Map<string, number>();
  #waits = new AbortController();
  readonly #shownDenies = new Set<string>();
  readonly #earlierDenies: Promise<void>;
  readonly #delivery = new DeliveryTracker();
  readonly #query: ChatQuery;
  #state: SessionState = { phase: 'starting' };
  #turnRunning = false;
  readonly #queued: QueuedMessage[] = [];
  #closed = false;
  #usage: ChatUsage | null = null;
  #turnsWithUsage = 0;
  #pid: number | null = null;
  #exitCode: number | null = null;
  #stderrTail = '';
  #stderrLength = 0;
  #nextId = 0;
  #auth: ChatAuth | null = null;
  #initKeySource: string | null = null;
  #initHandled = false;
  #authFailed = false;
  #turnAuthFailed = false;
  #turnsEnded = 0;
  #interruptsBeingDelivered = 0;
  #interruptAccepted = false;
  #notSignedInShown = false;
  #controls: ChatControls = { models: [], commands: [], model: null, effort: null, runningModel: null };
  #listedCommands: unknown = [];
  #terminalCommands: ReadonlySet<string> = new Set();
  #commandsPushed = false;
  #controlChange: Promise<boolean> = Promise.resolve(true);

  constructor(deps: ChatSessionDeps, events: ChatSessionEvents, request: ChatSessionRequest) {
    this.#deps = deps;
    this.#events = events;
    this.#request = request;
    for (const item of request.resume?.history ?? []) this.#items.set(item.id, item);
    this.#nextId = highestItemNumber(this.#items.keys());
    this.#earlierDenies = request.resume ? this.#rememberEarlierDenies() : Promise.resolve();
    const spawn = pinnedClaudeSpawner(
      request.claudePath,
      {
        mayStart: () => !this.#closed,
        started: (pid, envNames) => this.#onStarted(pid, envNames),
        stderr: (text) => {
          this.#stderrTail = (this.#stderrTail + text).slice(-STDERR_TAIL_CHARS);
          this.#stderrLength += text.length;
        },
        exited: (code, signal) => {
          this.#exitCode = code;
          deps.log('chat.process_exited', { sessionId: request.sessionId, code, signal, ...this.#stderrLogFields() });
        },
      },
      deps.spawnChild,
    );
    const askOwner: AskOwner = (tool, input, ask) => this.#askOwner(tool, input, ask);
    const { sessionId, cwd, claudePath, env, readShellTabs, progress } = request;
    const sessions = request.sessions && this.#sessionsAccess(request.sessions);
    const coordination = this.#coordinationAccess(request.coordination);
    this.#query = deps.startQuery(this.#inputs, {
      sessionId,
      cwd,
      claudePath,
      env,
      resume: request.resume !== undefined,
      askOwner,
      spawn,
      readShellTabs,
      ...(progress ? { progress } : {}),
      ...(sessions ? { sessions } : {}),
      ...(coordination ? { coordination } : {}),
    });
    void this.#consume();
    void this.#readModels();
    void this.#readCommands();
  }

  get pid(): number | null {
    return this.#pid;
  }

  items(): ChatItem[] {
    return [...this.#items.values()];
  }

  delivery(): SessionDelivery {
    return this.#delivery.view();
  }

  send(text: string, images: readonly ChatImage[] = []): boolean {
    return this.#accept(text, images, null);
  }

  sendFromSession(sender: string, message: string): boolean {
    return this.#accept(sentMessageText(sender, message), [], sender);
  }

  #accept(text: string, images: readonly ChatImage[], sentBy: string | null): boolean {
    if (this.#closed || this.#isOver()) return false;
    if (startsNewConversation(text)) {
      this.#notice(NEW_CONVERSATION_REFUSED);
      return false;
    }
    const message: OwnerMessage = { kind: 'message', id: this.#newId('u'), author: 'You', text, ...(images.length > 0 && { imageCount: images.length }), ...(sentBy !== null && { sentBy }) };
    if (this.#turnRunning) {
      this.#queued.push({ message, images, typedAfterStop: this.#stopPending(), held: false });
      this.#upsert({ ...message, delivery: 'queued' });
      return true;
    }
    this.#hand({ message, images });
    return true;
  }

  #stopPending(): boolean {
    return this.#interruptAccepted || this.#interruptsBeingDelivered > 0;
  }

  withdrawQueued(itemId: string): boolean {
    const queued = this.#takeQueued(itemId);
    if (queued === null) return false;
    this.#upsert({ ...queued.message, delivery: 'withdrawn' });
    return true;
  }

  sendQueuedNow(itemId: string): boolean {
    if (this.#closed || this.#isOver()) return false;
    const queued = this.#takeQueued(itemId);
    if (queued === null) return false;
    this.#hand(queued);
    return true;
  }

  #takeQueued(itemId: string): QueuedMessage | null {
    const index = this.#queued.findIndex((queued) => queued.message.id === itemId);
    return index === -1 ? null : this.#queued.splice(index, 1)[0]!;
  }

  #hand({ message, images }: Pick<QueuedMessage, 'message' | 'images'>): void {
    this.#items.delete(message.id);
    this.#upsert(message);
    this.#inputs.push({ type: 'user', message: { role: 'user', content: userContent(message.text, images) }, parent_tool_use_id: null });
    this.#turnRunning = true;
    this.#refreshState();
  }

  #handNextQueued(): void {
    const next = this.#queued.find((queued) => !queued.held);
    if (next !== undefined) this.#hand(this.#takeQueued(next.message.id)!);
  }

  #holdQueuedBeforeStop(): void {
    for (const queued of this.#queued.filter((candidate) => !candidate.typedAfterStop && !candidate.held)) {
      queued.held = true;
      this.#upsert({ ...queued.message, delivery: 'held' });
    }
  }

  #markQueuedUnsent(): void {
    for (const queued of this.#queued.splice(0)) this.#upsert({ ...queued.message, delivery: 'unsent' });
  }

  setModel(value: string | null): Promise<boolean> {
    return this.#afterPendingControlChange(() => this.#changeModel(value));
  }

  setEffort(level: EffortLevel | null): Promise<boolean> {
    return this.#afterPendingControlChange(() => this.#changeEffort(level));
  }

  #afterPendingControlChange(change: () => Promise<boolean>): Promise<boolean> {
    const result = this.#controlChange.then(change);
    this.#controlChange = result.catch(() => false);
    return result;
  }

  async #changeModel(value: string | null): Promise<boolean> {
    if (this.#closed || this.#isOver()) return false;
    const option = value === null ? null : this.#controls.models.find((model) => model.value === value);
    if (option === undefined) return false;
    try {
      await this.#query.setModel(value ?? undefined);
    } catch (error) {
      this.#notice(`Model not changed: ${errorText(error)}`);
      return false;
    }
    this.#setControls({ ...this.#controls, model: value, runningModel: null });
    this.#notice(`Model for the next response: ${option?.label ?? 'claude default'}`);
    await this.#dropUnlistedEffort();
    return true;
  }

  async #dropUnlistedEffort(): Promise<boolean> {
    const effort = this.#controls.effort;
    if (effort === null || effortLevelsFor(this.#controls).includes(effort)) return true;
    return this.#changeEffort(null);
  }

  async #changeEffort(level: EffortLevel | null): Promise<boolean> {
    if (this.#closed || this.#isOver()) return false;
    if (level !== null && !effortLevelsFor(this.#controls).includes(level)) return false;
    try {
      await this.#query.applyFlagSettings({ effortLevel: level });
    } catch (error) {
      this.#notice(`Effort not changed: ${errorText(error)}`);
      return false;
    }
    this.#setControls({ ...this.#controls, effort: level });
    this.#notice(`Effort for the next response: ${level ?? 'model default'}`);
    return true;
  }

  async stop(): Promise<void> {
    if (this.#closed || !this.#turnRunning) return;
    this.#cancelPending();
    const stoppedTurn = this.#turnsEnded;
    this.#interruptsBeingDelivered += 1;
    this.#deps.log('chat.stop', { sessionId: this.#request.sessionId });
    try {
      await this.#query.interrupt();
      if (stoppedTurn === this.#turnsEnded) this.#interruptAccepted = true;
    } catch (error) {
      this.#deps.log('chat.interrupt_failed', { sessionId: this.#request.sessionId, message: loggedErrorText(error) });
    } finally {
      if (stoppedTurn === this.#turnsEnded) this.#interruptsBeingDelivered -= 1;
    }
  }

  answerPermission(itemId: string, choice: PermissionChoice): boolean {
    const pending = this.#pending.get(itemId);
    if (pending?.kind !== 'permission') return false;
    if (choice === 'allow_session') {
      if (pending.sessionKey === null) return false;
      this.#allowedThisSession.add(pending.sessionKey);
    }
    if (choice === 'allow_once' && pending.ownerConfirmed?.raisedBy === 'sdk') this.#recordOwnerApproval(pending.ownerConfirmed.approvalKey);
    this.#settle(itemId, choice, choice === 'deny' ? { behavior: 'deny', message: DENIED_BY_OWNER } : { behavior: 'allow' });
    return true;
  }

  answerQuestion(itemId: string, answers: readonly string[]): boolean {
    const pending = this.#pending.get(itemId);
    const item = this.#items.get(itemId);
    if (pending?.kind !== 'question' || item?.kind !== 'question' || answers.length !== item.questions.length) return false;
    const byQuestion = Object.fromEntries(item.questions.map((question, index) => [question.question, answers[index]!]));
    this.#upsert({ ...item, resolution: { kind: 'answered', answer: answers.join('; ') } });
    this.#answer(pending, { behavior: 'allow', updatedInput: { ...pending.input, answers: byQuestion } });
    this.#refreshState();
    return true;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#ownerApprovals.clear();
    this.#cancelPending();
    this.#inputs.end();
    this.#query.close();
  }

  async #consume(): Promise<void> {
    try {
      for await (const message of this.#query) this.#onMessage(message);
      this.#finish(null);
    } catch (error) {
      this.#finish(error);
    }
  }

  #onMessage(message: SDKMessage): void {
    if (message.type === 'assistant' && isAuthError(message.error)) this.#onAuthFailed();
    if (message.type === 'assistant' && message.parent_tool_use_id === null) {
      this.#onAssistant(message.message.content);
      if (message.aborted === true && shownParts(message.message.content).length > 0 && !this.#stopPending()) this.#notice(REPLY_CUT_OFF_TEXT);
    }
    else if (message.type === 'user') this.#onToolResults(message.message.content);
    else if (message.type === 'result') {
      this.#onUsage(message.total_cost_usd, message.modelUsage);
      this.#onResult(message.subtype, 'errors' in message ? message.errors : [], message.is_error);
    }
    else if (message.type === 'system' && message.subtype === 'init') {
      if (this.#closedForOtherConversation(message.session_id)) return;
      this.#showCommands(this.#listedCommands, commandNames(message.terminal_slash_commands));
      this.#onInit(message.permissionMode, message.apiKeySource ?? null, message.model);
    } else if (message.type === 'system' && message.subtype === 'commands_changed') {
      this.#commandsPushed = true;
      this.#showCommands(message.commands, this.#terminalCommands);
    } else if (message.type === 'system' && message.subtype === 'compact_boundary') this.#notice(COMPACTED_TEXT);
    if (this.#delivery.noteMessage(message)) this.#events.delivery(this.#delivery.view());
    if (mayFollowKeelDeny(message)) void this.#showNewDenies();
  }

  async #rememberEarlierDenies(): Promise<void> {
    for (const deny of await this.#readDenies()) this.#shownDenies.add(denyKey(deny));
  }

  async #readDenies(): Promise<SessionDeny[]> {
    try {
      return await this.#deps.readDenies(this.#request.sessionId);
    } catch (error) {
      this.#deps.log('chat.denies_unread', { sessionId: this.#request.sessionId, message: loggedErrorText(error) });
      return [];
    }
  }

  async #showNewDenies(): Promise<void> {
    await this.#earlierDenies;
    const denies = await this.#readDenies();
    if (this.#closed) return;
    for (const deny of denies) {
      const key = denyKey(deny);
      if (this.#shownDenies.has(key)) continue;
      this.#shownDenies.add(key);
      this.#upsert({ kind: 'blocked', id: this.#newId('b'), hook: deny.hook, ruleId: deny.ruleId, command: deny.detail });
    }
  }

  #onInit(permissionMode: string, apiKeySource: string | null, model: unknown): void {
    this.#deps.log('chat.init', { sessionId: this.#request.sessionId, permissionMode });
    if (permissionMode !== CHAT_PERMISSION_MODE) {
      this.#notice(`Chat closed: claude started in permission mode "${permissionMode}", not "${CHAT_PERMISSION_MODE}".`);
      this.close();
      return;
    }
    this.#turnRunning = true;
    this.#refreshState();
    if (typeof model === 'string' && model !== '') {
      this.#setControls({ ...this.#controls, runningModel: model });
      void this.#afterPendingControlChange(() => this.#dropUnlistedEffort());
    }
    if (this.#initHandled) return;
    this.#initHandled = true;
    const promptsDeniedIn = this.#deps.permissionPromptsDeniedIn();
    if (promptsDeniedIn !== null) this.#notice(promptsDeniedNotice(promptsDeniedIn));
    this.#initKeySource = apiKeySource;
    void this.#readAccount(apiKeySource);
  }

  async #readModels(): Promise<void> {
    let models: ModelInfo[];
    try {
      models = await this.#query.supportedModels();
    } catch (error) {
      if (!this.#closed) this.#deps.log('chat.models_unread', { sessionId: this.#request.sessionId, message: loggedErrorText(error) });
      return;
    }
    if (this.#closed) return;
    this.#deps.log('chat.models', { sessionId: this.#request.sessionId, count: models.length });
    this.#setControls({ ...this.#controls, models: models.map(modelOption) });
  }

  #closedForOtherConversation(claudeSessionId: unknown): boolean {
    if (typeof claudeSessionId !== 'string' || claudeSessionId === this.#request.sessionId) return false;
    this.#deps.log('chat.other_conversation', { sessionId: this.#request.sessionId, claudeSessionId });
    this.#notice(OTHER_CONVERSATION_STARTED);
    this.close();
    return true;
  }

  async #readCommands(): Promise<void> {
    let listed: unknown;
    try {
      listed = await this.#query.supportedCommands();
    } catch (error) {
      if (!this.#closed) this.#deps.log('chat.commands_unread', { sessionId: this.#request.sessionId, message: loggedErrorText(error) });
      return;
    }
    if (this.#closed || this.#commandsPushed) return;
    this.#showCommands(listed, this.#terminalCommands);
  }

  #showCommands(listed: unknown, terminalOnly: ReadonlySet<string>): void {
    this.#listedCommands = listed;
    this.#terminalCommands = terminalOnly;
    const commands = chatCommands(listed, terminalOnly);
    if (JSON.stringify(commands) === JSON.stringify(this.#controls.commands)) return;
    this.#deps.log('chat.commands', { sessionId: this.#request.sessionId, count: commands.length });
    this.#setControls({ ...this.#controls, commands });
  }

  #setControls(controls: ChatControls): void {
    this.#controls = controls;
    this.#events.controls?.(controls);
  }

  async #readAccount(apiKeySource: string | null): Promise<void> {
    let account: AccountInfo;
    try {
      account = await this.#query.accountInfo();
    } catch (error) {
      if (this.#closed) return;
      this.#deps.log('chat.auth_unread', { sessionId: this.#request.sessionId, message: loggedErrorText(error) });
      this.#setAuth(unreadAuth(apiKeySource));
      return;
    }
    if (this.#closed) return;
    this.#setAuth(chatAuth(account, apiKeySource));
    if (this.#auth?.kind === 'none') this.#showNotSignedIn(NOT_SIGNED_IN_TEXT);
  }

  #onAuthFailed(): void {
    this.#deps.log('chat.auth_failed', { sessionId: this.#request.sessionId });
    this.#authFailed = true;
    this.#turnAuthFailed = true;
    if (this.#auth !== null) this.#setAuth(this.#auth);
    this.#showNotSignedIn(authFailedText(warnedKeySource(this.#auth?.apiKeySource, this.#initKeySource)));
  }

  #onTurnSucceeded(): void {
    if (!this.#authFailed) return;
    this.#authFailed = false;
    this.#notSignedInShown = false;
    this.#deps.log('chat.auth_recovered', { sessionId: this.#request.sessionId });
    if (this.#auth !== null) this.#setAuth(this.#auth);
  }

  #setAuth(auth: ChatAuth): void {
    this.#auth = auth;
    const shown: ChatAuth = this.#authFailed ? { ...auth, kind: 'none' } : auth;
    this.#deps.log('chat.auth', { sessionId: this.#request.sessionId, ...authLogFields(shown) });
    this.#events.auth(shown);
  }

  #showNotSignedIn(text: string): void {
    if (this.#notSignedInShown) return;
    this.#notSignedInShown = true;
    this.#notice(text);
  }

  #onAssistant(content: unknown): void {
    for (const part of shownParts(content)) {
      if (part.kind === 'text') this.#upsert({ kind: 'message', id: this.#newId('a'), author: 'Claude', text: part.text });
      else {
        this.#toolStartedAt.set(part.toolUseId, this.#deps.now());
        this.#upsert(toolCallItem(part));
      }
    }
  }

  #onToolResults(content: unknown): void {
    for (const result of toolResults(content)) {
      const item = this.#items.get(result.toolUseId);
      if (item?.kind !== 'tool_call') continue;
      const startedAt = this.#toolStartedAt.get(result.toolUseId);
      this.#upsert({
        ...item,
        status: result.isError ? 'error' : 'ok',
        durationMs: startedAt === undefined ? null : Math.round(this.#deps.now() - startedAt),
        output: result.text,
      });
    }
  }

  #onResult(subtype: string, errors: readonly string[], isError: boolean): void {
    this.#turnRunning = false;
    if (subtype === 'success' && !isError && !this.#turnAuthFailed) this.#onTurnSucceeded();
    this.#turnAuthFailed = false;
    const stoppedByOwner = this.#stopPending();
    this.#interruptAccepted = false;
    this.#interruptsBeingDelivered = 0;
    this.#turnsEnded += 1;
    this.#endOwnerConfirmations();
    if (subtype !== 'success') this.#notice(stoppedByOwner ? STOPPED_TEXT : `Turn ended: ${subtype}${errors.length > 0 ? ` (${errors.join('; ')})` : ''}`);
    if (stoppedByOwner) this.#holdQueuedBeforeStop();
    this.#handNextQueued();
    this.#refreshState();
  }

  #onUsage(totalCostUsd: unknown, modelUsage: unknown): void {
    const spent = usageFrom(totalCostUsd, modelUsage);
    if (spent === null) return;
    this.#reportUsage({ ...spent, ...(this.#usage?.context ? { context: this.#usage.context } : {}) });
    this.#turnsWithUsage += 1;
    this.#deps.log('chat.usage', { sessionId: this.#request.sessionId, turn: this.#turnsWithUsage, costUsdSoFar: spent.costUsd, tokensSoFar: tokensByBillingClass(modelUsage) });
    void this.#readContextUse(this.#turnsWithUsage);
  }

  async #readContextUse(turn: number): Promise<void> {
    let reported: unknown;
    try {
      reported = await this.#query.getContextUsage({ detail: 'summary' });
    } catch (error) {
      if (!this.#closed) this.#deps.log('chat.context_unread', { sessionId: this.#request.sessionId, message: loggedErrorText(error) });
      return;
    }
    const context = contextUseFrom(reported);
    if (this.#closed || context === null || this.#usage === null || turn !== this.#turnsWithUsage) return;
    this.#reportUsage({ ...this.#usage, context });
  }

  #reportUsage(usage: ChatUsage): void {
    this.#usage = usage;
    this.#events.usage?.(usage);
  }

  #askOwner(tool: string, input: Record<string, unknown>, ask: OwnerAsk): Promise<PermissionResult> {
    if (this.#closed) return Promise.resolve({ behavior: 'deny', message: CANCELLED_BY_STOP });
    if (ask.signal.aborted) return Promise.resolve(CANCELLED);
    const call = this.#callKeyedByToolUse(tool, input, ask.toolUseId);
    const answered = call === null ? undefined : this.#answeredCalls.get(call.toolUseId);
    if (answered !== undefined) {
      this.#deps.log('chat.permission_already_answered', { sessionId: this.#request.sessionId, tool });
      return Promise.resolve(answered.result);
    }
    const openCard = call === null ? undefined : this.#pending.get(this.#openCardByToolUse.get(call.toolUseId) ?? '');
    if (openCard !== undefined) return this.#waitOnOpenCard(openCard, ask);
    if (tool === QUESTION_TOOL) return this.#askQuestions(input, call, ask.signal);
    const target = toolTarget(input);
    const ownerConfirmed = OWNER_CONFIRMED_TOOLS.includes(tool);
    const sessionKey = ownerConfirmed ? null : sessionAllowKey(tool, input);
    if (sessionKey !== null && this.#allowedThisSession.has(sessionKey)) {
      this.#deps.log('chat.permission_session_allowed', { sessionId: this.#request.sessionId, tool, targetKind: targetKind(target), targetLength: target.length });
      return Promise.resolve({ behavior: 'allow' });
    }
    const itemId = this.#newId('p');
    const edit = fileEditFrom(tool, input);
    this.#upsert({ kind: 'permission', id: itemId, tool, target, detail: ask.title, input: permissionInputPreview(input), ...(edit !== null && { edit }), allowSession: sessionKey !== null, resolution: null });
    return this.#openCard({ kind: 'permission', itemId, sessionKey, ownerConfirmed: ownerConfirmed ? { raisedBy: 'sdk', approvalKey: identicalCallKey(tool, input) } : null, call, waiters: new Set() }, ask.signal);
  }

  #coordinationAccess(sessions: SessionCoordination | undefined): CoordinationAccess | undefined {
    if (sessions === undefined) return undefined;
    return { sessions, owner: { takeApproval: (tool, input) => this.#takeOwnerApproval(tool, input), ask: (tool, input, detail) => this.#confirmWithOwner(tool, input, detail) } };
  }

  #recordOwnerApproval(approvalKey: string): void {
    this.#ownerApprovals.set(approvalKey, (this.#ownerApprovals.get(approvalKey) ?? 0) + 1);
  }

  #takeOwnerApproval(tool: string, input: Record<string, unknown>): boolean {
    const approvalKey = identicalCallKey(tool, input);
    const approvals = this.#ownerApprovals.get(approvalKey) ?? 0;
    if (approvals === 0) return false;
    if (approvals === 1) this.#ownerApprovals.delete(approvalKey);
    else this.#ownerApprovals.set(approvalKey, approvals - 1);
    this.#deps.log('chat.owner_approval_used', { sessionId: this.#request.sessionId, tool });
    return true;
  }

  async #confirmWithOwner(tool: string, input: Record<string, unknown>, detail: string): Promise<boolean> {
    if (this.#closed || this.#isOver()) return false;
    const itemId = this.#newId('p');
    this.#upsert({ kind: 'permission', id: itemId, tool, target: toolTarget(input), detail, input: permissionInputPreview(input), allowSession: false, resolution: null });
    this.#deps.log('chat.owner_confirm_card', { sessionId: this.#request.sessionId, tool, itemId });
    const answer = await this.#openCard({ kind: 'permission', itemId, sessionKey: null, ownerConfirmed: { raisedBy: 'binnacle' }, call: null, waiters: new Set() }, new AbortController().signal);
    return answer.behavior === 'allow';
  }

  #endOwnerConfirmations(): void {
    this.#ownerApprovals.clear();
    for (const pending of [...this.#pending.values()]) {
      if (pending.kind === 'permission' && pending.ownerConfirmed?.raisedBy === 'binnacle') this.#cancel(pending.itemId);
    }
  }

  #callKeyedByToolUse(tool: string, input: Record<string, unknown>, toolUseId: string | null): AskedCall | null {
    if (toolUseId === null) return null;
    const toolAndInput = createHash('sha256').update(identicalCallKey(tool, input), CALL_KEY_ENCODING).digest('hex');
    const askedBefore = this.#answeredCalls.get(toolUseId)?.toolAndInput ?? this.#pending.get(this.#openCardByToolUse.get(toolUseId) ?? '')?.call?.toolAndInput;
    return askedBefore === undefined || askedBefore === toolAndInput ? { toolUseId, toolAndInput } : null;
  }

  #askQuestions(input: Record<string, unknown>, call: AskedCall | null, signal: AbortSignal): Promise<PermissionResult> {
    const questions = questionsFrom(input);
    if (questions.length === 0 || questions.length > MAX_QUESTIONS) {
      const denied: PermissionResult = { behavior: 'deny', message: QUESTIONS_OUT_OF_RANGE };
      this.#notice(`Question denied: Claude sent ${questions.length} readable questions; binnacle shows 1 to ${MAX_QUESTIONS}.`);
      if (call !== null) this.#answeredCalls.set(call.toolUseId, { toolAndInput: call.toolAndInput, result: denied });
      return Promise.resolve(denied);
    }
    const itemId = this.#newId('q');
    this.#upsert({ kind: 'question', id: itemId, questions, resolution: null });
    return this.#openCard({ kind: 'question', itemId, input, call, waiters: new Set() }, signal);
  }

  #openCard(pending: Pending, signal: AbortSignal): Promise<PermissionResult> {
    this.#pending.set(pending.itemId, pending);
    if (pending.call !== null) this.#openCardByToolUse.set(pending.call.toolUseId, pending.itemId);
    const answer = this.#waitForAnswer(pending, signal);
    this.#refreshState();
    return answer;
  }

  #waitOnOpenCard(pending: Pending, ask: OwnerAsk): Promise<PermissionResult> {
    this.#deps.log('chat.permission_same_card', { sessionId: this.#request.sessionId, itemId: pending.itemId });
    const item = this.#items.get(pending.itemId);
    if (item?.kind === 'permission' && item.detail === null && ask.title !== null) this.#upsert({ ...item, detail: ask.title });
    return this.#waitForAnswer(pending, ask.signal);
  }

  #waitForAnswer(pending: Pending, signal: AbortSignal): Promise<PermissionResult> {
    return new Promise((resolve) => {
      pending.waiters.add(resolve);
      signal.addEventListener('abort', () => this.#withdraw(pending, resolve), { once: true });
    });
  }

  #withdraw(pending: Pending, waiter: AnswerWaiter): void {
    if (!pending.waiters.delete(waiter)) return;
    waiter(CANCELLED);
    if (pending.waiters.size === 0) this.#cancel(pending.itemId);
  }

  #sessionsAccess(sessions: SessionsAccess): ChatSessionsAccess {
    return { ...sessions, wait: (tab, items, seconds) => sessions.wait(tab, items, seconds, this.#waits.signal) };
  }

  #endWaits(): void {
    this.#waits.abort();
    this.#waits = new AbortController();
  }

  #cancelPending(): void {
    this.#endWaits();
    for (const itemId of [...this.#pending.keys()]) this.#cancel(itemId);
  }

  #cancel(itemId: string): void {
    if (this.#pending.has(itemId)) this.#settle(itemId, 'cancelled', CANCELLED);
  }

  #settle(itemId: string, resolution: PermissionResolution, result: PermissionResult): void {
    const pending = this.#pending.get(itemId);
    if (!pending) return;
    const item = this.#items.get(itemId);
    if (item?.kind === 'permission') this.#upsert({ ...item, resolution });
    if (item?.kind === 'question' && resolution === 'cancelled') this.#upsert({ ...item, resolution: { kind: 'cancelled' } });
    this.#deps.log('chat.permission_answer', { sessionId: this.#request.sessionId, itemId, resolution });
    this.#answer(pending, result);
    this.#refreshState();
  }

  #answer(pending: Pending, result: PermissionResult): void {
    this.#pending.delete(pending.itemId);
    if (pending.call !== null) {
      this.#openCardByToolUse.delete(pending.call.toolUseId);
      this.#answeredCalls.set(pending.call.toolUseId, { toolAndInput: pending.call.toolAndInput, result });
    }
    const waiters = [...pending.waiters];
    pending.waiters.clear();
    for (const waiter of waiters) waiter(result);
  }

  #onStarted(pid: number, envNames: string[]): void {
    this.#pid = pid;
    this.#deps.log('chat.spawned', { sessionId: this.#request.sessionId, pid, cwd: this.#request.cwd, envNames });
    this.#events.started(pid);
    this.#refreshState();
  }

  #finish(error: unknown): void {
    this.#turnRunning = false;
    this.#markQueuedUnsent();
    this.#ownerApprovals.clear();
    this.#cancelPending();
    for (const call of toolCallsCutOff(this.items())) this.#upsert(call);
    if (this.#delivery.stopLiveAgents()) this.#events.delivery(this.#delivery.view());
    if (error !== null && !this.#closed) {
      this.#deps.log('chat.failed', { sessionId: this.#request.sessionId, message: loggedErrorText(error), ...this.#stderrLogFields() });
      this.#setState({ phase: 'error', message: errorText(error) });
      return;
    }
    this.#setState({ phase: 'ended', exitCode: this.#exitCode ?? 0 });
  }

  #stderrLogFields(): { stderrLength: number; stderrFirstLine: string } {
    const tailWasCut = this.#stderrLength > this.#stderrTail.length;
    const lines = this.#stderrTail.split('\n').slice(tailWasCut ? 1 : 0);
    const firstLine = lines.find((line) => line.trim() !== '')?.trim() ?? '';
    return { stderrLength: this.#stderrLength, stderrFirstLine: hideSecrets(firstLine).slice(0, LOGGED_STDERR_LINE_CHARS) };
  }

  #refreshState(): void {
    if (this.#isOver() || this.#pid === null) return;
    if (this.#pending.size > 0) this.#setState({ phase: 'waiting', estimated: false });
    else if (this.#turnRunning) this.#setState({ phase: 'working' });
    else this.#setState({ phase: 'waiting', estimated: false });
  }

  #isOver(): boolean {
    return this.#state.phase === 'ended' || this.#state.phase === 'error';
  }

  #setState(state: SessionState): void {
    if (JSON.stringify(state) === JSON.stringify(this.#state)) return;
    this.#state = state;
    this.#events.state(state);
  }

  #notice(text: string): void {
    this.#upsert({ kind: 'notice', id: this.#newId('n'), text });
  }

  #upsert(item: ChatItem): void {
    this.#items.set(item.id, item);
    this.#events.item(item);
  }

  #newId(prefix: string): string {
    this.#nextId += 1;
    return `${prefix}${this.#nextId}`;
  }
}

type UserContent = SDKUserMessage['message']['content'];

function promptsDeniedNotice(settingsFile: string): string {
  return `${settingsFile} sets permissions.denyInsteadOfPrompting: claude asks for approval only through binnacle's permission card, and offers no questions and no plan mode.`;
}

function userContent(text: string, images: readonly ChatImage[]): UserContent {
  if (images.length === 0) return text;
  const imageBlocks = images.map((image) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: image.mediaType, data: image.data } }));
  return text.trim() === '' ? imageBlocks : [...imageBlocks, { type: 'text' as const, text }];
}

function modelOption(model: ModelInfo): ChatModelOption {
  return {
    value: model.value,
    label: model.displayName,
    resolvedModel: model.resolvedModel ?? null,
    effortLevels: model.supportsEffort === false ? [] : (model.supportedEffortLevels ?? []).filter(isEffortLevel),
  };
}

function mayFollowKeelDeny(message: SDKMessage): boolean {
  if (message.type === 'user' || message.type === 'result') return true;
  return message.type === 'system' && (message.subtype === 'hook_response' || message.subtype === 'permission_denied');
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function loggedErrorText(error: unknown): string {
  const text = errorText(error);
  const stderrAt = text.indexOf(SDK_STDERR_MARK);
  const withoutStderr = stderrAt === -1 ? text : text.slice(0, stderrAt);
  return hideSecrets(withoutStderr).slice(0, LOGGED_ERROR_CHARS);
}

const NUMBERED_ITEM_ID = /^[a-z](\d{1,15})$/;

function denyKey(deny: SessionDeny): string {
  return JSON.stringify([deny.at, deny.hook, deny.ruleId, deny.detail]);
}

function highestItemNumber(ids: Iterable<string>): number {
  let highest = 0;
  for (const id of ids) highest = Math.max(highest, Number(NUMBERED_ITEM_ID.exec(id)?.[1] ?? 0));
  return highest;
}

function targetKind(target: string): 'url' | 'path' | 'text' {
  if (URL_TARGET.test(target)) return 'url';
  if (PATH_TARGET.test(target)) return 'path';
  return 'text';
}
