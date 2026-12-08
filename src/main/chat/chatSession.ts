import type { AccountInfo, CanUseTool, PermissionResult, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { authFailedText, NOT_SIGNED_IN_TEXT, warnedKeySource, type ChatAuth } from '../../shared/auth.ts';
import { CHAT_PERMISSION_MODE, MAX_QUESTIONS, type ChatItem, type PermissionChoice, type PermissionResolution } from '../../shared/chat.ts';
import type { SessionDelivery } from '../../shared/delivery.ts';
import type { SessionState } from '../../shared/ipc.ts';
import type { SessionDeny } from '../keelLogs.ts';
import type { SpawnEnv } from '../spawnEnv.ts';
import { authLogFields, chatAuth, isAuthError, unreadAuth } from './chatAuth.ts';
import { assistantParts, permissionInputPreview, questionsFrom, sessionAllowKey, toolCallItem, toolResults, toolTarget } from './chatItems.ts';
import { pinnedClaudeSpawner, type SpawnChild } from './chatProcess.ts';
import type { ChatQuery, ChatQueryStarter } from './chatQuery.ts';
import { DeliveryTracker } from './deliveryTracker.ts';
import { InputQueue } from './inputQueue.ts';

export const QUESTION_TOOL = 'AskUserQuestion';
export const DENIED_BY_OWNER = 'The owner denied this in binnacle.';
export const CANCELLED_BY_STOP = 'The owner stopped the turn in binnacle.';
export const QUESTIONS_OUT_OF_RANGE = `binnacle shows 1 to ${MAX_QUESTIONS} questions per card; this question request was denied.`;
const STDERR_TAIL_CHARS = 4096;

export interface ChatSessionRequest {
  sessionId: string;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
}

export interface ChatSessionEvents {
  item(item: ChatItem): void;
  state(state: SessionState): void;
  started(pid: number): void;
  auth(auth: ChatAuth): void;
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

type Pending =
  | { kind: 'permission'; itemId: string; sessionKey: string | null; resolve: (result: PermissionResult) => void }
  | { kind: 'question'; itemId: string; input: Record<string, unknown>; resolve: (result: PermissionResult) => void };

export class ChatSession {
  readonly #deps: ChatSessionDeps;
  readonly #events: ChatSessionEvents;
  readonly #request: ChatSessionRequest;
  readonly #inputs = new InputQueue<SDKUserMessage>();
  readonly #items = new Map<string, ChatItem>();
  readonly #pending = new Map<string, Pending>();
  readonly #toolStartedAt = new Map<string, number>();
  readonly #allowedThisSession = new Set<string>();
  readonly #shownDenies = new Set<string>();
  readonly #delivery = new DeliveryTracker();
  readonly #query: ChatQuery;
  #state: SessionState = { phase: 'starting' };
  #turnRunning = false;
  #closed = false;
  #pid: number | null = null;
  #exitCode: number | null = null;
  #stderrTail = '';
  #nextId = 0;
  #auth: ChatAuth | null = null;
  #initKeySource: string | null = null;
  #initHandled = false;
  #authFailed = false;
  #turnAuthFailed = false;
  #notSignedInShown = false;

  constructor(deps: ChatSessionDeps, events: ChatSessionEvents, request: ChatSessionRequest) {
    this.#deps = deps;
    this.#events = events;
    this.#request = request;
    const spawn = pinnedClaudeSpawner(
      request.claudePath,
      {
        mayStart: () => !this.#closed,
        started: (pid, envNames) => this.#onStarted(pid, envNames),
        stderr: (text) => {
          this.#stderrTail = (this.#stderrTail + text).slice(-STDERR_TAIL_CHARS);
        },
        exited: (code, signal) => {
          this.#exitCode = code;
          deps.log('chat.process_exited', { sessionId: request.sessionId, code, signal, stderrTail: this.#stderrTail.slice(-400) });
        },
      },
      deps.spawnChild,
    );
    const canUseTool: CanUseTool = (tool, input, options) => this.#canUseTool(tool, input, options.signal, options.title ?? null);
    this.#query = deps.startQuery(this.#inputs, { ...request, canUseTool, spawn });
    void this.#consume();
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

  send(text: string): boolean {
    if (this.#closed || this.#isOver()) return false;
    this.#upsert({ kind: 'message', id: this.#newId('u'), author: 'You', text });
    this.#inputs.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
    this.#turnRunning = true;
    this.#refreshState();
    return true;
  }

  async stop(): Promise<void> {
    if (this.#closed || !this.#turnRunning) return;
    this.#cancelPending();
    this.#deps.log('chat.stop', { sessionId: this.#request.sessionId });
    try {
      await this.#query.interrupt();
    } catch (error) {
      this.#deps.log('chat.interrupt_failed', { sessionId: this.#request.sessionId, message: errorText(error) });
    }
  }

  answerPermission(itemId: string, choice: PermissionChoice): boolean {
    const pending = this.#pending.get(itemId);
    if (pending?.kind !== 'permission') return false;
    if (choice === 'allow_session') {
      if (pending.sessionKey === null) return false;
      this.#allowedThisSession.add(pending.sessionKey);
    }
    this.#settle(itemId, choice, choice === 'deny' ? { behavior: 'deny', message: DENIED_BY_OWNER } : { behavior: 'allow' });
    return true;
  }

  answerQuestion(itemId: string, answers: readonly string[]): boolean {
    const pending = this.#pending.get(itemId);
    const item = this.#items.get(itemId);
    if (pending?.kind !== 'question' || item?.kind !== 'question' || answers.length !== item.questions.length) return false;
    const byQuestion = Object.fromEntries(item.questions.map((question, index) => [question.question, answers[index]!]));
    this.#pending.delete(itemId);
    this.#upsert({ ...item, answer: answers.join('; ') });
    pending.resolve({ behavior: 'allow', updatedInput: { ...pending.input, answers: byQuestion } });
    this.#refreshState();
    return true;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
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
    if (message.type === 'assistant' && message.parent_tool_use_id === null) this.#onAssistant(message.message.content);
    else if (message.type === 'user') this.#onToolResults(message.message.content);
    else if (message.type === 'result') this.#onResult(message.subtype, 'errors' in message ? message.errors : [], message.is_error);
    else if (message.type === 'system' && message.subtype === 'init') this.#onInit(message.permissionMode, message.apiKeySource ?? null);
    if (this.#delivery.noteMessage(message)) this.#events.delivery(this.#delivery.view());
    if (mayFollowKeelDeny(message)) void this.#showNewDenies();
  }

  async #showNewDenies(): Promise<void> {
    let denies: SessionDeny[];
    try {
      denies = await this.#deps.readDenies(this.#request.sessionId);
    } catch (error) {
      this.#deps.log('chat.denies_unread', { sessionId: this.#request.sessionId, message: errorText(error) });
      return;
    }
    for (const deny of denies) {
      const key = JSON.stringify([deny.at, deny.hook, deny.ruleId, deny.detail]);
      if (this.#shownDenies.has(key)) continue;
      this.#shownDenies.add(key);
      this.#upsert({ kind: 'blocked', id: this.#newId('b'), hook: deny.hook, ruleId: deny.ruleId, command: deny.detail });
    }
  }

  #onInit(permissionMode: string, apiKeySource: string | null): void {
    this.#deps.log('chat.init', { sessionId: this.#request.sessionId, permissionMode });
    if (permissionMode !== CHAT_PERMISSION_MODE) {
      this.#notice(`Chat closed: claude started in permission mode "${permissionMode}", not "${CHAT_PERMISSION_MODE}".`);
      this.close();
      return;
    }
    if (this.#initHandled) return;
    this.#initHandled = true;
    const promptsDeniedIn = this.#deps.permissionPromptsDeniedIn();
    if (promptsDeniedIn !== null) {
      this.#notice(`Permission prompts are off: ${promptsDeniedIn} sets permissions.denyInsteadOfPrompting, so claude denies a tool call that needs approval without asking and no permission card appears.`);
    }
    this.#initKeySource = apiKeySource;
    void this.#readAccount(apiKeySource);
  }

  async #readAccount(apiKeySource: string | null): Promise<void> {
    let account: AccountInfo;
    try {
      account = await this.#query.accountInfo();
    } catch (error) {
      if (this.#closed) return;
      this.#deps.log('chat.auth_unread', { sessionId: this.#request.sessionId, message: errorText(error) });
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
    for (const part of assistantParts(content)) {
      if (part.kind === 'text') this.#upsert({ kind: 'message', id: this.#newId('a'), author: 'Claude', text: part.text });
      else if (part.tool !== QUESTION_TOOL) {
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
    if (subtype !== 'success') this.#notice(`Turn ended: ${subtype}${errors.length > 0 ? ` (${errors.join('; ')})` : ''}`);
    this.#refreshState();
  }

  #canUseTool(tool: string, input: Record<string, unknown>, signal: AbortSignal, title: string | null): Promise<PermissionResult> {
    if (this.#closed) return Promise.resolve({ behavior: 'deny', message: CANCELLED_BY_STOP });
    if (tool === QUESTION_TOOL) return this.#ask(input, signal);
    const target = toolTarget(input);
    const sessionKey = sessionAllowKey(tool, input);
    if (sessionKey !== null && this.#allowedThisSession.has(sessionKey)) {
      this.#deps.log('chat.permission_session_allowed', { sessionId: this.#request.sessionId, tool, target });
      return Promise.resolve({ behavior: 'allow' });
    }
    const itemId = this.#newId('p');
    this.#upsert({ kind: 'permission', id: itemId, tool, target, detail: title, input: permissionInputPreview(input), allowSession: sessionKey !== null, resolution: null });
    return this.#awaitAnswer(signal, itemId, (resolve) => ({ kind: 'permission', itemId, sessionKey, resolve }));
  }

  #ask(input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> {
    const questions = questionsFrom(input);
    if (questions.length === 0 || questions.length > MAX_QUESTIONS) {
      this.#notice(`Question denied: Claude sent ${questions.length} readable questions; binnacle shows 1 to ${MAX_QUESTIONS}.`);
      return Promise.resolve({ behavior: 'deny', message: QUESTIONS_OUT_OF_RANGE });
    }
    const itemId = this.#newId('q');
    this.#upsert({ kind: 'question', id: itemId, questions, answer: null });
    return this.#awaitAnswer(signal, itemId, (resolve) => ({ kind: 'question', itemId, input, resolve }));
  }

  #awaitAnswer(signal: AbortSignal, itemId: string, pending: (resolve: (result: PermissionResult) => void) => Pending): Promise<PermissionResult> {
    return new Promise((resolve) => {
      this.#pending.set(itemId, pending(resolve));
      signal.addEventListener('abort', () => this.#cancel(itemId), { once: true });
      this.#refreshState();
    });
  }

  #cancelPending(): void {
    for (const itemId of [...this.#pending.keys()]) this.#cancel(itemId);
  }

  #cancel(itemId: string): void {
    if (this.#pending.has(itemId)) this.#settle(itemId, 'cancelled', { behavior: 'deny', message: CANCELLED_BY_STOP, interrupt: true });
  }

  #settle(itemId: string, resolution: PermissionResolution, result: PermissionResult): void {
    const pending = this.#pending.get(itemId);
    if (!pending) return;
    this.#pending.delete(itemId);
    const item = this.#items.get(itemId);
    if (item?.kind === 'permission') this.#upsert({ ...item, resolution });
    if (item?.kind === 'question') this.#upsert({ ...item, answer: resolution === 'cancelled' ? null : item.answer });
    this.#deps.log('chat.permission_answer', { sessionId: this.#request.sessionId, itemId, resolution });
    pending.resolve(result);
    this.#refreshState();
  }

  #onStarted(pid: number, envNames: string[]): void {
    this.#pid = pid;
    this.#deps.log('chat.spawned', { sessionId: this.#request.sessionId, pid, cwd: this.#request.cwd, envNames });
    this.#events.started(pid);
    this.#refreshState();
  }

  #finish(error: unknown): void {
    this.#turnRunning = false;
    this.#cancelPending();
    if (this.#delivery.stopLiveAgents()) this.#events.delivery(this.#delivery.view());
    if (error !== null && !this.#closed) {
      const message = errorText(error);
      this.#deps.log('chat.failed', { sessionId: this.#request.sessionId, message, stderrTail: this.#stderrTail.slice(-400) });
      this.#setState({ phase: 'error', message });
      return;
    }
    this.#setState({ phase: 'ended', exitCode: this.#exitCode ?? 0 });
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

function mayFollowKeelDeny(message: SDKMessage): boolean {
  if (message.type === 'user' || message.type === 'result') return true;
  return message.type === 'system' && (message.subtype === 'hook_response' || message.subtype === 'permission_denied');
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
