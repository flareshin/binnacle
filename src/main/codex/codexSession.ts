import type { ChatImage, ChatItem, PermissionChoice, PermissionResolution } from '../../shared/chat.ts';
import { EMPTY_DELIVERY, type SessionDelivery } from '../../shared/delivery.ts';
import type { ChatSessionEvents } from '../chat/chatSession.ts';
import { permissionInputPreview, toolCallsCutOff } from '../chat/chatItems.ts';
import { sentMessageText } from '../chat/sessionSend.ts';
import type { Transcript } from '../chat/transcript.ts';
import type { SpawnEnv } from '../spawnEnv.ts';
import { chatItemFor, failureItemId, failureNotice, isCodexThreadId, retryNotice, type CodexAsk, type CodexEvent } from './codexEvents.ts';
import type { CodexTurn, CodexTurnEnd, CodexTurnStarter } from './codexTurn.ts';

export const CODEX_STOPPED_TEXT = 'Stopped.';
export const CODEX_NO_REPLY_TEXT = 'Codex ended the turn without a reply.';
const ASK_TOOLS: Record<CodexAsk['wants'], string> = { command: 'Shell', edit: 'Edit', permissions: 'More permissions' };

export interface CodexSessionRequest {
  sessionId: string;
  cwd: string;
  codexPath: string;
  env: SpawnEnv;
  progressFile?: string;
  threadId?: string;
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
  readonly #openAsks = new Map<string, string>();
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
    const turnKey = this.#turnKey();
    this.#show({ kind: 'message', id: `${turnKey}:you`, author: 'You', text, ...(sentBy !== null && { sentBy }) });
    this.#events.state({ phase: 'working' });
    const turn = this.#deps.startTurn(
      { codexPath: this.#request.codexPath, cwd: this.#request.cwd, env: this.#request.env, threadId: this.#threadId, prompt: text, ...progressFileOf(this.#request) },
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
    const askId = [...this.#openAsks].find(([, openItemId]) => openItemId === itemId)?.[0];
    if (askId === undefined || choice !== 'deny' || !this.#turn?.deny(askId)) return false;
    this.#settle(askId, 'deny');
    return true;
  }

  answerQuestion(): boolean {
    return false;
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
        const item = chatItemFor(event.item, event.completed, turnKey);
        if (item !== null) this.#showReply(item);
        return;
      }
      case 'retrying':
        this.#show(retryNotice(turnKey, event.text));
        return;
      case 'failure':
        if (!this.#items.has(failureItemId(turnKey))) this.#showReply(failureNotice(turnKey, event.text));
        return;
      case 'asks':
        this.#showAsk(turnKey, event.ask);
        return;
      case 'settled':
        this.#settle(event.askId, 'cancelled');
    }
  }

  #showAsk(turnKey: string, ask: CodexAsk): void {
    const call = this.#items.get(`${turnKey}:${ask.itemId}`);
    const target = ask.command ?? (call?.kind === 'tool_call' ? call.summary : '');
    const id = `${turnKey}:ask-${ask.id}`;
    this.#openAsks.set(ask.id, id);
    this.#showReply({ kind: 'permission', id, tool: ASK_TOOLS[ask.wants], target, detail: ask.reason, input: permissionInputPreview(ask.input), allowSession: false, denyOnly: true, resolution: null });
    this.#events.state({ phase: 'waiting', estimated: false });
  }

  #settle(askId: string, resolution: PermissionResolution): void {
    const itemId = this.#openAsks.get(askId);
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
