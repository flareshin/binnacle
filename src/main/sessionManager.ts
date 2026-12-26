import { setTimeout as sleepFor } from 'node:timers/promises';
import type { ChatItem } from '../shared/chat.ts';
import type { SessionDelivery } from '../shared/delivery.ts';
import type { CloseHold, CreateSessionResult, OpenTabKind, SessionKind, SessionState, SessionView, SettingsFinding, StartRefusal } from '../shared/ipc.ts';
import { isAwaitingOwner } from '../shared/ownerAttention.ts';
import type { Agent, AgentAdapters, AgentDeps, AgentRequests, AgentTab, OpenPlace } from './agents/agentAdapter.ts';
import { agentAdapters } from './agents/agentAdapters.ts';
import { readableItems, readTarget, type ReadTarget, type SessionRead, type SessionsAccess, type SessionSummary, type SessionWait } from './chat/sessionReport.ts';
import { codexAnsweringRefusal, startOutcome, unreachableTarget, type SendOutcome, type SendTarget, type SessionCoordination, type StartableKind, type StartOutcome, type TargetNow } from './chat/sessionSend.ts';
import { waitForTurnEnd } from './chat/sessionWait.ts';
import type { Transcript } from './chat/transcript.ts';
import type { KillOptions, KillReport } from './processTree.ts';
import type { ShellTabReading } from './shellOutput.ts';

export const SESSION_CAP = 8;
const QUITTING_ERROR = 'binnacle is quitting';
export const NOT_RESUMABLE_ERROR = 'This session cannot be resumed';
const RESTORED_STATE: SessionState = { phase: 'ended', exitCode: 0 };
const LABEL_NUMBER = /(\d{1,6})$/;

export interface SessionManagerDeps extends AgentDeps {
  killTree: (pid: number, options: KillOptions) => Promise<KillReport>;
  sleep?: (ms: number) => Promise<void>;
  newSessionId: () => string;
  records?: SpawnRecords;
  openTabs?: OpenTabs;
  startTabForChat?: TabStarter;
}

export interface OpenTab extends OpenPlace {
  sessionId: string;
  label: string;
}

export interface OpenTabs {
  opened(tab: OpenTab): void;
  closed(sessionId: string): void;
}

export type TabStarter = (worktreeId: string, kind: StartableKind) => Promise<CreateSessionResult>;

export interface SpawnRecords {
  spawned(pid: number, sessionId: string): void;
  released(pid: number): void;
}

export interface SessionEvents {
  data(sessionId: string, data: string): void;
  state(sessionId: string, state: SessionState): void;
  chatItem?(sessionId: string, item: ChatItem): void;
  chatAuth?(sessionId: string): void;
  chatControls?(sessionId: string): void;
  chatUsage?(sessionId: string): void;
  chatDelivery?(sessionId: string, delivery: SessionDelivery): void;
  permissionsOrHooksChanged?(sessionId: string, file: string): void;
}

export interface RestoreSessionRequest {
  sessionId: string;
  worktreeId: string;
  kind: OpenTabKind;
  label?: string;
  history: readonly ChatItem[];
  codexThreadId?: string;
  byTool?: true;
}

interface Session {
  view: SessionView;
  agent: Agent<AgentRequests[SessionKind]>;
  restoredHistory: readonly ChatItem[];
}

export class SessionManager {
  readonly #deps: SessionManagerDeps;
  readonly #events: SessionEvents;
  readonly #agents: AgentAdapters;
  readonly #sessions = new Map<string, Session>();
  readonly #labelCounters = new Map<string, number>();
  readonly #pendingKills = new Set<Promise<void>>();
  readonly #worktreeOfSession = new Map<string, string>();
  readonly #promptedChatIds = new Set<string>();
  #closing = false;

  constructor(deps: SessionManagerDeps, events: SessionEvents) {
    this.#deps = deps;
    this.#events = events;
    this.#agents = agentAdapters(deps);
  }

  start<Kind extends SessionKind>(kind: Kind, request: AgentRequests[Kind]): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const refusal = this.#agents[kind].unavailable() ?? this.#capRefusal();
    if (refusal !== null) return { ok: false, error: refusal };

    const session = this.#addSession(request.worktreeId, kind, this.#agents[kind].startState);
    session.agent.start(request);
    return { ok: true, session: { ...session.view } };
  }

  resume<Kind extends SessionKind>(kind: Kind, sessionId: string, request: AgentRequests[Kind]): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const unavailable = this.#agents[kind].unavailable();
    if (unavailable !== null) return { ok: false, error: unavailable };
    const session = this.#sessions.get(sessionId);
    if (!session || session.view.kind !== kind || session.view.worktreeId !== request.worktreeId || !session.agent.canResume()) return { ok: false, error: NOT_RESUMABLE_ERROR };
    const atCap = this.#capRefusal();
    if (atCap !== null) return { ok: false, error: atCap };

    const history = this.chatItems(sessionId);
    this.#setState(session, this.#agents[kind].startState);
    session.agent.resume(request, history);
    if (!session.agent.isLive()) this.#events.state(sessionId, session.view.state);
    return { ok: true, session: { ...session.view } };
  }

  restore(request: RestoreSessionRequest): SessionView | null {
    if (this.#closing || this.#sessions.has(request.sessionId)) return null;
    const session = this.#addSession(request.worktreeId, request.kind, RESTORED_STATE, { id: request.sessionId, label: request.label });
    session.restoredHistory = request.history;
    session.agent.restore?.({ codexThreadId: request.codexThreadId ?? null, byTool: request.byTool === true });
    this.#deps.log('session.restored', { sessionId: request.sessionId, worktreeId: request.worktreeId, kind: request.kind, historyItems: request.history.length });
    return this.#shownView(session);
  }

  #capRefusal(): string | null {
    const running = this.runningCount();
    return running >= SESSION_CAP ? `Session cap reached (${running}/${SESSION_CAP} running)` : null;
  }

  #sessionsAccessOf(caller: SessionView): SessionsAccess {
    const { id: callerId, worktreeId } = caller;
    return {
      list: () => this.#sessionSummaries(worktreeId, callerId),
      read: (tab, items) => this.#readSession(worktreeId, callerId, tab, items),
      wait: (tab, items, seconds, signal) => this.#waitForSession(worktreeId, callerId, { tab, items, seconds, signal }),
    };
  }

  #sessionSummaries(worktreeId: string, callerId: string): SessionSummary[] {
    return this.#viewsIn(worktreeId).map((view) => ({ label: view.label, kind: view.kind, phase: view.state.phase, self: view.id === callerId }));
  }

  #readSession(worktreeId: string, callerId: string, tab: string, items: number): SessionRead {
    const chosen = this.#readTargetIn(worktreeId, callerId, tab);
    if (!chosen.ok) return chosen;
    return { ok: true, tab, ...readableItems(this.chatItems(chosen.target.id), items) };
  }

  #readTargetIn(worktreeId: string, callerId: string, tab: string) {
    const tabs = this.#viewsIn(worktreeId).map((view) => ({ id: view.id, label: view.label, kind: view.kind, self: view.id === callerId }));
    return readTarget(tabs, tab);
  }

  async #waitForSession(worktreeId: string, callerId: string, { tab, items, seconds, signal }: { tab: string; items: number; seconds: number; signal: AbortSignal }): Promise<SessionWait> {
    const chosen = this.#readTargetIn(worktreeId, callerId, tab);
    if (!chosen.ok) return chosen;
    const targetId = chosen.target.id;
    const end = await waitForTurnEnd({
      phaseOf: () => this.#sessions.get(targetId)?.view.state.phase ?? null,
      seconds,
      now: this.#deps.now,
      sleep: this.#deps.sleep ?? ((ms) => sleepFor(ms)),
      signal,
    });
    return { ok: true, tab, end, ...readableItems(this.chatItems(targetId), items) };
  }

  #coordinationOf({ id: callerId, worktreeId, label }: SessionView): SessionCoordination | null {
    const startTab = this.#deps.startTabForChat;
    if (startTab === undefined) return null;
    return {
      start: (kind) => this.#startTabFor(callerId, worktreeId, kind, startTab),
      target: (tab) => this.#sendTarget(worktreeId, callerId, tab),
      send: (target, message) => this.#sendFrom(callerId, worktreeId, label, target, message),
    };
  }

  async #startTabFor(callerId: string, worktreeId: string, kind: StartableKind, startTab: TabStarter): Promise<StartOutcome> {
    const result = await startTab(worktreeId, kind);
    const outcome = startOutcome(result);
    this.#deps.log('session.started_by_chat', { callerId, kind, sessionId: result.ok ? result.session.id : null, started: outcome.ok });
    return outcome;
  }

  #sendTarget(worktreeId: string, callerId: string, tab: string): ReadTarget<SendTarget> {
    const tabs = this.#viewsIn(worktreeId).map((view) => ({ id: view.id, label: view.label, kind: view.kind, self: view.id === callerId }));
    const chosen = readTarget(tabs, tab, 'send');
    if (!chosen.ok) return chosen;
    const target: SendTarget = { id: chosen.target.id, label: chosen.target.label, kind: chosen.target.kind };
    const refusal = unreachableTarget(target, this.#targetNow(target.id), worktreeId);
    return refusal === null ? { ok: true, target } : { ok: false, error: refusal };
  }

  #sendFrom(callerId: string, worktreeId: string, sender: string, target: SendTarget, message: string): SendOutcome {
    const refusal = unreachableTarget(target, this.#targetNow(target.id), worktreeId);
    const taken = refusal === null && this.#handOver(target.id, sender, message);
    this.#deps.log('session.sent_by_chat', { callerId, targetId: target.id, messageLength: message.length, sent: taken });
    if (refusal !== null) return { ok: false, error: refusal };
    if (!taken) return { ok: false, error: this.#agents[target.kind].takesOneTurnAtATime ? codexAnsweringRefusal(target.label) : `Not sent: "${target.label}" did not take the message.` };
    return { ok: true };
  }

  #handOver(sessionId: string, sender: string, message: string): boolean {
    const agent = this.#sessions.get(sessionId)?.agent;
    return agent !== undefined && agent.isLive() && (agent.transcript?.()?.sendFromSession(sender, message) ?? false);
  }

  #targetNow(sessionId: string): TargetNow | null {
    const session = this.#sessions.get(sessionId);
    if (!session) return null;
    const { worktreeId, label, kind, state } = session.view;
    const inTurn = state.phase === 'working' || this.chatItems(sessionId).some(isAwaitingOwner);
    return { worktreeId, label, running: session.agent.isLive(), answering: this.#agents[kind].takesOneTurnAtATime && inTurn };
  }

  #viewsIn(worktreeId: string): SessionView[] {
    return [...this.#sessions.values()].map(({ view }) => view).filter((view) => view.worktreeId === worktreeId);
  }

  chatItems(sessionId: string): ChatItem[] {
    const session = this.#sessions.get(sessionId);
    if (!session) return [];
    return session.agent.transcript?.()?.items() ?? [...session.restoredHistory];
  }

  chat(sessionId: string): Transcript | null {
    return this.#sessions.get(sessionId)?.agent.transcript?.() ?? null;
  }

  createRefused(worktreeId: string, kind: SessionKind, refusal: StartRefusal): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const session = this.#addSession(worktreeId, kind, { phase: 'refused', refusal });
    this.#deps.log('session.refused', { sessionId: session.view.id, worktreeId, refusal });
    return { ok: true, session: { ...session.view } };
  }

  async stopBySettings(sessionId: string, finding: SettingsFinding): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (!session?.agent.isLive()) return;
    this.#deps.log('session.stopped_by_settings', { sessionId, finding });
    this.#setState(session, { phase: 'stopped', finding });
    this.#deps.openTabs?.closed(sessionId);
    await this.#endProcess(session);
  }

  sessionsIn(worktreeIds: readonly string[]): SessionView[] {
    return this.views().filter((view) => worktreeIds.includes(view.worktreeId));
  }

  isRunning(sessionId: string): boolean {
    return this.#sessions.get(sessionId)?.agent.isLive() ?? false;
  }

  ownerTypedInto(sessionId: string): boolean {
    return this.#sessions.get(sessionId)?.agent.ownerTyped?.() ?? false;
  }

  write(sessionId: string, data: string): void {
    this.#sessions.get(sessionId)?.agent.write?.(data);
  }

  resize(sessionId: string, cols: number, rows: number): void {
    this.#sessions.get(sessionId)?.agent.resize?.(cols, rows);
  }

  refreshEstimates(): void {
    for (const { agent } of this.#sessions.values()) agent.refresh?.();
  }

  async closeHold(sessionId: string): Promise<CloseHold | null> {
    return (await this.#sessions.get(sessionId)?.agent.closeHold?.()) ?? null;
  }

  async close(sessionId: string): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    this.#sessions.delete(sessionId);
    this.#deps.openTabs?.closed(sessionId);
    await this.#endProcess(session);
  }

  async closeAll(): Promise<void> {
    this.#closing = true;
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    for (const session of sessions) void this.#endProcess(session);
    await Promise.allSettled([...this.#pendingKills]);
  }

  isQuitting(): boolean {
    return this.#closing;
  }

  runningCount(): number {
    return this.liveCount() + this.#pendingKills.size;
  }

  liveCount(kind?: SessionKind): number {
    return [...this.#sessions.values()].filter(({ agent, view }) => agent.isLive() && (kind === undefined || view.kind === kind)).length;
  }

  shellTabs(worktreeId: string, lines: number): ShellTabReading[] {
    return [...this.#sessions.values()].flatMap(({ agent, view }) => (view.worktreeId === worktreeId ? (agent.shellReading?.(lines) ?? []) : []));
  }

  views(): SessionView[] {
    return [...this.#sessions.values()].map((session) => this.#shownView(session));
  }

  #shownView({ agent, view }: Session): SessionView {
    return this.#agents[view.kind].offersResume && agent.canResume() ? { ...view, resumable: true } : { ...view };
  }

  liveRoots(): Array<{ sessionId: string; label: string; pid: number }> {
    return [...this.#sessions.values()].flatMap(({ agent, view }) => (agent.pid === null ? [] : [{ sessionId: view.id, label: view.label, pid: agent.pid }]));
  }

  worktreeOf(sessionId: string): string | undefined {
    return this.#worktreeOfSession.get(sessionId);
  }

  sessionIdsEverIn(worktreeId: string): string[] {
    return [...this.#worktreeOfSession].filter(([, owner]) => owner === worktreeId).map(([sessionId]) => sessionId);
  }

  promptedChatIdsEverIn(worktreeId: string): string[] {
    return this.sessionIdsEverIn(worktreeId).filter((sessionId) => this.#promptedChatIds.has(sessionId));
  }

  #addSession(worktreeId: string, kind: SessionKind, state: SessionState, restored?: { id: string; label?: string }): Session {
    const id = restored?.id ?? this.#deps.newSessionId();
    const label = restored?.label === undefined ? this.#nextLabel(worktreeId, kind) : this.#keepLabel(worktreeId, kind, restored.label);
    const view: SessionView = { id, worktreeId, kind, label, state };
    const session: Session = { view, agent: this.#agents[kind].open(this.#tabOf(view)), restoredHistory: [] };
    this.#sessions.set(id, session);
    this.#worktreeOfSession.set(id, worktreeId);
    return session;
  }

  #tabOf(view: SessionView): AgentTab {
    const { id, worktreeId, label } = view;
    const events = this.#events;
    const session = () => this.#sessions.get(id);
    const ifOpen = (change: (session: Session) => void): void => {
      const open = session();
      if (open) change(open);
    };
    return {
      id,
      worktreeId,
      label,
      sessions: this.#sessionsAccessOf(view),
      coordination: this.#coordinationOf(view),
      isOpen: () => session() !== undefined,
      state: () => view.state,
      setState: (state) => ifOpen((open) => this.#setState(open, state)),
      failToStart: (message) => void (view.state = { phase: 'error', message }),
      processStarted: (pid) => this.#deps.records?.spawned(pid, id),
      processEnded: (pid) => this.#deps.records?.released(pid),
      endProcess: () => ifOpen((open) => void this.#endProcess(open)),
      stopBySettings: (finding) => void this.stopBySettings(id, finding),
      permissionsOrHooksChanged: (file) => {
        this.#deps.log('session.permissions_or_hooks_changed', { sessionId: id, file });
        events.permissionsOrHooksChanged?.(id, file);
      },
      recordOpen: (place) => this.#deps.openTabs?.opened({ sessionId: id, label, ...place }),
      notePrompted: () => void this.#promptedChatIds.add(id),
      shellTabs: (lines) => this.shellTabs(worktreeId, lines),
      data: (data) => events.data(id, data),
      item: (item) => events.chatItem?.(id, item),
      auth: (auth) => ifOpen(() => {
        view.auth = auth;
        events.chatAuth?.(id);
      }),
      controls: (controls) => ifOpen(() => {
        view.controls = controls;
        events.chatControls?.(id);
      }),
      usage: (usage) => ifOpen(() => {
        view.usage = usage;
        events.chatUsage?.(id);
      }),
      delivery: (delivery) => events.chatDelivery?.(id, delivery),
    };
  }

  #endProcess({ agent, view }: Session): Promise<void> {
    const sessionId = view.id;
    const pid = agent.pid;
    agent.release();
    if (pid === null) return Promise.resolve();
    const kill: Promise<void> = this.#deps
      .killTree(pid, { hangUpFirst: this.#agents[view.kind].hangUpFirst })
      .then(
        (report) => this.#deps.log('session.killed', { sessionId, pid, ...report }),
        (error: unknown) => this.#deps.log('session.kill_failed', { sessionId, pid, message: error instanceof Error ? error.message : String(error) }),
      )
      .finally(() => {
        this.#deps.records?.released(pid);
        this.#pendingKills.delete(kill);
      });
    this.#pendingKills.add(kill);
    return kill;
  }

  #setState({ view }: Session, state: SessionState): void {
    view.state = state;
    this.#events.state(view.id, state);
  }

  #nextLabel(worktreeId: string, kind: SessionKind): string {
    const { name, numbering } = this.#agents[kind];
    if (numbering === 'lowest_free') return `${name} ${lowestFreeNumber(this.#numbersIn(worktreeId, kind))}`;
    const key = `${kind}\u0000${worktreeId}`;
    const next = (this.#labelCounters.get(key) ?? 0) + 1;
    this.#labelCounters.set(key, next);
    return `${name} ${next}`;
  }

  #numbersIn(worktreeId: string, kind: SessionKind): number[] {
    return this.#viewsIn(worktreeId).filter((view) => view.kind === kind).map((view) => Number(LABEL_NUMBER.exec(view.label)?.[1] ?? 0));
  }

  #keepLabel(worktreeId: string, kind: SessionKind, label: string): string {
    const key = `${kind}\u0000${worktreeId}`;
    const number = Number(LABEL_NUMBER.exec(label)?.[1] ?? 0);
    this.#labelCounters.set(key, Math.max(this.#labelCounters.get(key) ?? 0, number));
    return label;
  }
}

export function lowestFreeNumber(used: readonly number[]): number {
  let candidate = 1;
  while (used.includes(candidate)) candidate++;
  return candidate;
}
