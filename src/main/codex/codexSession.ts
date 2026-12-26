import { PERMISSION_INPUT_PREVIEW_CHARS, type ChatImage, type ChatItem, type PermissionChoice, type PermissionResolution } from '../../shared/chat.ts';
import { EMPTY_DELIVERY, type SessionDelivery } from '../../shared/delivery.ts';
import type { FileEdit } from '../../shared/fileEdit.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import type { ChatSessionEvents } from '../chat/chatSession.ts';
import { permissionInputPreview, toolCallsCutOff } from '../chat/chatItems.ts';
import { sentMessageText } from '../chat/sessionSend.ts';
import type { Transcript } from '../chat/transcript.ts';
import type { SpawnEnv } from '../spawnEnv.ts';
import type { Params } from './appServerClient.ts';
import { changesIn, wholeEditFrom, type CodexChange } from './codexChanges.ts';
import { chatItemFor, failureItemId, failureNotice, isCodexThreadId, retryNotice, type CodexAsk, type CodexEvent } from './codexEvents.ts';
import { editTargets, realPathOf, sameTargets, type EditTarget } from './editTargets.ts';
import type { CodexWrites } from './codexWrites.ts';
import type { CodexTurn, CodexTurnEnd, CodexTurnStarter } from './codexTurn.ts';

export const CODEX_STOPPED_TEXT = 'Stopped.';
export const CODEX_NO_REPLY_TEXT = 'Codex ended the turn without a reply.';
export const NOT_GRANTABLE_TEXT = 'binnacle keeps Codex read-only and has no check for this kind of request, so it can only be denied.';
export const COMMAND_NOT_WHOLE_TEXT = 'binnacle cannot show this whole command on the card, so it can only be denied.';
export const COMMAND_ELSEWHERE_TEXT = 'This command would not start in the worktree folder, so it can only be denied.';
export const EDIT_NOT_WHOLE_TEXT = 'binnacle cannot show this whole change on the card, so it can only be denied.';
export const EDIT_MOVED_TEXT = 'Denied: the change, or the files it reaches, is no longer what the card showed.';
const ASK_TOOLS: Record<CodexAsk['wants'], string> = { command: 'Shell', edit: 'Edit', permissions: 'More permissions' };

export interface CodexSessionRequest {
  sessionId: string;
  cwd: string;
  codexPath: string;
  env: SpawnEnv;
  progressFile?: string;
  threadId?: string;
  writes: CodexWrites;
}

interface OpenAsk {
  cardId: string;
  offer: 'command' | EditOffer | null;
}

interface EditOffer {
  itemId: string;
  changes: readonly CodexChange[];
  targets: readonly EditTarget[];
}

export type CodexSessionEvents = ChatSessionEvents & { thread(threadId: string): void };

export interface CodexSessionDeps {
  startTurn: CodexTurnStarter;
  log: (event: string, fields: Record<string, unknown>) => void;
}

export class CodexSession implements Transcript {
  readonly #deps: CodexSessionDeps;
  readonly #events: CodexSessionEvents;
  readonly #request: CodexSessionRequest;
  readonly #items = new Map<string, ChatItem>();
  readonly #openAsks = new Map<string, OpenAsk>();
  readonly #changes = new Map<string, readonly CodexChange[]>();
  #threadId: string | null;
  #turn: CodexTurn | null = null;
  #turnCount = 0;
  #turnShowedSomething = false;
  #closed = false;

  constructor(deps: CodexSessionDeps, events: CodexSessionEvents, request: CodexSessionRequest) {
    this.#deps = deps;
    this.#events = events;
    this.#request = request;
    this.#threadId = isCodexThreadId(request.threadId) ? request.threadId : null;
    this.#events.state({ phase: 'waiting', estimated: false });
  }

  get pid(): number | null {
    return this.#turn?.pid ?? null;
  }

  items(): ChatItem[] {
    return [...this.#items.values()];
  }

  delivery(): SessionDelivery {
    return EMPTY_DELIVERY;
  }

  send(text: string, images: readonly ChatImage[] = []): boolean {
    if (this.#closed || this.#turn !== null || images.length > 0 || text.trim() === '') return false;
    this.#startTurn(text, null);
    return true;
  }

  sendFromSession(sender: string, message: string): boolean {
    if (this.#closed || this.#turn !== null) return false;
    this.#startTurn(sentMessageText(sender, message), sender);
    return true;
  }

  #startTurn(text: string, sentBy: string | null): void {
    this.#turnCount += 1;
    this.#turnShowedSomething = false;
    this.#changes.clear();
    const turnKey = this.#turnKey();
    this.#show({ kind: 'message', id: `${turnKey}:you`, author: 'You', text, ...(sentBy !== null && { sentBy }) });
    this.#events.state({ phase: 'working' });
    const turn = this.#deps.startTurn(
      { codexPath: this.#request.codexPath, cwd: this.#request.cwd, env: this.#request.env, threadId: this.#threadId, prompt: text, guard: this.#request.writes.guard, ...progressFileOf(this.#request) },
      { event: (event) => this.#read(turnKey, event), done: (end) => this.#endTurn(turnKey, turn, end) },
    );
    this.#turn = turn;
    this.#deps.log('codex.turn_started', { sessionId: this.#request.sessionId, turn: this.#turnCount, pid: turn.pid, resumed: this.#threadId !== null });
    if (turn.pid !== null) this.#events.started(turn.pid);
  }

  async stop(): Promise<void> {
    if (this.#turn === null) return;
    this.#showReply(failureNotice(this.#turnKey(), CODEX_STOPPED_TEXT));
    this.#turn.interrupt();
  }

  close(): void {
    this.#closed = true;
    this.#turn?.kill();
  }

  withdrawQueued(): boolean {
    return false;
  }

  sendQueuedNow(): boolean {
    return false;
  }

  setModel(): Promise<boolean> {
    return Promise.resolve(false);
  }

  setEffort(): Promise<boolean> {
    return Promise.resolve(false);
  }

  answerPermission(itemId: string, choice: PermissionChoice): boolean {
    const [askId, open] = [...this.#openAsks].find(([, { cardId }]) => cardId === itemId) ?? [];
    if (askId === undefined || open === undefined) return false;
    if (choice === 'deny') return this.#deny(askId);
    if (choice !== 'allow_once' || open.offer === null) return false;
    if (open.offer !== 'command' && !this.#stillReaches(open.offer)) {
      if (!this.#deny(askId)) return false;
      this.#show({ kind: 'notice', id: `${open.cardId}:moved`, text: EDIT_MOVED_TEXT });
      return true;
    }
    if (!this.#turn?.allow(askId)) return false;
    this.#deps.log('codex.allowed', { sessionId: this.#request.sessionId, turn: this.#turnCount, ...(open.offer === 'command' ? { command: true } : { files: open.offer.targets.length }) });
    this.#settle(askId, 'allow_once');
    return true;
  }

  answerQuestion(): boolean {
    return false;
  }

  #deny(askId: string): boolean {
    if (!this.#turn?.deny(askId)) return false;
    this.#settle(askId, 'deny');
    return true;
  }

  #stillReaches({ itemId, changes, targets }: EditOffer): boolean {
    const now = editTargets(this.#request.cwd, changes);
    return this.#changes.get(itemId) === changes && now.ok && sameTargets(targets, now.targets);
  }

  #turnKey(): string {
    return `codex-${this.#turnCount}`;
  }

  #read(turnKey: string, event: CodexEvent): void {
    if (this.#closed) return;
    switch (event.type) {
      case 'thread':
        this.#keepThread(event.threadId);
        return;
      case 'item': {
        if (!event.completed) this.#keepChanges(event.item);
        const item = chatItemFor(event.item, event.completed, turnKey);
        if (item !== null) this.#showReply(item);
        return;
      }
      case 'rewritten':
        this.#changes.delete(event.itemId);
        return;
      case 'retrying':
        this.#show(retryNotice(turnKey, event.text));
        return;
      case 'failure':
        if (!this.#items.has(failureItemId(turnKey))) this.#showReply(failureNotice(turnKey, event.text));
        return;
      case 'asks':
        this.#showAsk(turnKey, event.ask);
        return;
      case 'blocked':
        this.#showReply({ kind: 'blocked', id: `${turnKey}:${event.id}`, hook: event.hook, ruleId: event.ruleId, command: withUnseenLinesEscaped(event.reason) });
        return;
      case 'settled':
        this.#settle(event.askId, 'cancelled');
    }
  }

  #showAsk(turnKey: string, ask: CodexAsk): void {
    const call = this.#items.get(`${turnKey}:${ask.itemId}`);
    const target = ask.command ?? (call?.kind === 'tool_call' ? call.summary : '');
    const id = `${turnKey}:ask-${ask.id}`;
    const { offer, edit, denyOnly } = this.#answersTo(ask);
    this.#openAsks.set(ask.id, { cardId: id, offer });
    this.#showReply({ kind: 'permission', id, tool: ASK_TOOLS[ask.wants], target, detail: ask.reason, input: permissionInputPreview(ask.input), ...(edit !== null && { edit }), allowSession: false, ...(denyOnly !== null && { denyOnly }), resolution: null });
    this.#events.state({ phase: 'waiting', estimated: false });
  }

  #answersTo(ask: CodexAsk): { offer: OpenAsk['offer']; edit: FileEdit | null; denyOnly: string | null } {
    if (ask.wants === 'edit') return this.#answersToEdit(ask);
    const denyOnly = this.#request.writes.commandsRefused ?? (ask.wants === 'command' && ask.grantable ? null : NOT_GRANTABLE_TEXT) ?? commandProblem(ask, this.#request.cwd);
    return { offer: denyOnly === null ? 'command' : null, edit: null, denyOnly };
  }

  #answersToEdit(ask: CodexAsk): { offer: EditOffer | null; edit: FileEdit | null; denyOnly: string | null } {
    const changes = ask.itemId === null ? undefined : this.#changes.get(ask.itemId);
    if (ask.itemId === null || changes === undefined) return { offer: null, edit: null, denyOnly: EDIT_NOT_WHOLE_TEXT };
    const reached = editTargets(this.#request.cwd, changes);
    const existing = new Set(reached.ok ? reached.targets.filter((target) => target.exists).map((target) => target.file) : []);
    const edit = wholeEditFrom(changes, this.#request.cwd, existing);
    const denyOnly = this.#request.writes.editsRefused ?? (ask.grantable ? null : NOT_GRANTABLE_TEXT) ?? (reached.ok ? null : `It can only be denied: ${withUnseenEscaped(reached.reason)}.`) ?? (edit === null ? EDIT_NOT_WHOLE_TEXT : null);
    return { offer: denyOnly === null && reached.ok ? { itemId: ask.itemId, changes, targets: reached.targets } : null, edit, denyOnly };
  }

  #keepChanges(item: Params): void {
    if (item.type !== 'fileChange' || typeof item.id !== 'string') return;
    const changes = changesIn(item.changes);
    if (changes === null) this.#changes.delete(item.id);
    else this.#changes.set(item.id, changes);
  }

  #settle(askId: string, resolution: PermissionResolution): void {
    const itemId = this.#openAsks.get(askId)?.cardId;
    const card = itemId === undefined ? undefined : this.#items.get(itemId);
    if (card?.kind !== 'permission') return;
    this.#openAsks.delete(askId);
    this.#show({ ...card, resolution });
    if (this.#openAsks.size === 0) this.#events.state({ phase: 'working' });
  }

  #keepThread(threadId: string): void {
    if (threadId === this.#threadId) return;
    this.#threadId = threadId;
    this.#events.thread(threadId);
  }

  #endTurn(turnKey: string, turn: CodexTurn, end: CodexTurnEnd): void {
    if (this.#turn !== turn) return;
    this.#turn = null;
    if (turn.pid !== null) this.#events.exited?.(turn.pid);
    this.#deps.log('codex.turn_ended', { sessionId: this.#request.sessionId, turn: this.#turnCount, exitCode: end.exitCode, threadId: this.#threadId !== null });
    if (this.#closed) return;
    for (const askId of [...this.#openAsks.keys()]) this.#settle(askId, 'cancelled');
    for (const call of toolCallsCutOff(this.items())) this.#show(call);
    if (!this.#turnShowedSomething) this.#show(failureNotice(turnKey, silentEndText(end)));
    this.#events.state({ phase: 'waiting', estimated: false });
  }

  #showReply(item: ChatItem): void {
    this.#turnShowedSomething = true;
    this.#show(item);
  }

  #show(item: ChatItem): void {
    this.#items.set(item.id, item);
    this.#events.item(item);
  }
}

function commandProblem({ command, cwd: startsIn, input }: CodexAsk, cwd: string): string | null {
  if (command === null || JSON.stringify(input, null, 2).length > PERMISSION_INPUT_PREVIEW_CHARS || withUnseenLinesEscaped(command) !== command) return COMMAND_NOT_WHOLE_TEXT;
  const [started, worktree] = [startsIn, cwd].map((folder) => (folder === null ? null : realPathOf(folder)));
  return started !== null && started === worktree ? null : COMMAND_ELSEWHERE_TEXT;
}

function withUnseenLinesEscaped(text: string): string {
  return text.split('\n').map(withUnseenEscaped).join('\n');
}

function progressFileOf(request: CodexSessionRequest): { progressFile?: string } {
  return request.progressFile === undefined ? {} : { progressFile: request.progressFile };
}

function silentEndText(end: CodexTurnEnd): string {
  if (end.exitCode === 0) return CODEX_NO_REPLY_TEXT;
  const detail = lastLine(end.stderrTail);
  const how = end.exitCode === null ? 'Codex could not be run' : `Codex stopped with exit code ${end.exitCode}`;
  return detail === null ? `${how}.` : `${how}: ${detail}`;
}

function lastLine(text: string): string | null {
  return text.split('\n').map((line) => line.trim()).findLast((line) => line.length > 0) ?? null;
}
