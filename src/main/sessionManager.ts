import type { ChatAuth } from '../shared/auth.ts';
import type { ChatControls, ChatItem } from '../shared/chat.ts';
import type { CreateSessionResult, SessionKind, SessionState, SessionView, SettingsFinding, StartRefusal } from '../shared/ipc.ts';
import { ActivityEstimate } from './activity.ts';
import type { ChatSession, ChatSessionEvents, ChatSessionRequest } from './chat/chatSession.ts';
import type { KillReport } from './processTree.ts';
import type { PtyProcess, PtySpawner } from './pty.ts';
import type { SettingsWatchHandlers } from './settingsEnv.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const SESSION_CAP = 8;
const QUITTING_ERROR = 'binnacle is quitting';
const KIND_LABELS: Record<SessionKind, string> = { terminal: 'Agent terminal', chat: 'Chat' };

export interface SessionManagerDeps {
  spawnPty: PtySpawner;
  killTree: (pid: number) => Promise<KillReport>;
  now: () => number;
  newSessionId: () => string;
  log: (event: string, fields: Record<string, unknown>) => void;
  watchSettings?: SettingsWatchStarter;
  records?: SpawnRecords;
  startChat?: ChatStarter;
}

export type ChatStarter = (request: ChatSessionRequest, events: ChatSessionEvents) => ChatSession;

export interface SettingsWatchScope {
  keelPluginFiles: readonly string[];
  keelUserSettingsFile: string | null;
}

export type SettingsWatchStarter = (files: readonly string[], handlers: SettingsWatchHandlers, scope: SettingsWatchScope) => () => void;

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
  permissionsOrHooksChanged?(sessionId: string, file: string): void;
}

export interface CreateSessionRequest {
  worktreeId: string;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
  cols: number;
  rows: number;
  settingsFiles?: readonly string[];
  keelPluginFiles?: readonly string[];
  keelUserSettingsFile?: string | null;
}

export type CreateChatRequest = Omit<CreateSessionRequest, 'cols' | 'rows'>;

interface Session {
  view: SessionView;
  pty: PtyProcess | null;
  chat: ChatSession | null;
  transcript: ChatSession | null;
  size: [number, number] | null;
  activity: ActivityEstimate;
  stopWatching: (() => void) | null;
}

const TERMINAL_PHASES: ReadonlySet<SessionState['phase']> = new Set(['ended', 'error', 'refused', 'stopped']);

export class SessionManager {
  readonly #deps: SessionManagerDeps;
  readonly #events: SessionEvents;
  readonly #sessions = new Map<string, Session>();
  readonly #labelCounters = new Map<string, number>();
  readonly #pendingKills = new Set<Promise<void>>();
  readonly #worktreeOfSession = new Map<string, string>();
  readonly #promptedChatIds = new Set<string>();
  #closing = false;

  constructor(deps: SessionManagerDeps, events: SessionEvents) {
    this.#deps = deps;
    this.#events = events;
  }

  create(request: CreateSessionRequest): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const running = this.runningCount();
    if (running >= SESSION_CAP) return { ok: false, error: `Session cap reached (${running}/${SESSION_CAP} running)` };

    const session = this.#addSession(request.worktreeId, 'terminal', { phase: 'starting' });
    const id = session.view.id;

    try {
      session.pty = this.#deps.spawnPty(request.claudePath, ['--session-id', id], {
        cwd: request.cwd,
        env: request.env,
        cols: request.cols,
        rows: request.rows,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      session.view.state = { phase: 'error', message };
      this.#deps.log('session.spawn_failed', { sessionId: id, message });
      return { ok: true, session: { ...session.view } };
    }

    const pid = session.pty.pid;
    session.size = [request.cols, request.rows];
    this.#deps.log('session.spawned', { sessionId: id, pid, cwd: request.cwd, cols: request.cols, rows: request.rows });
    this.#deps.records?.spawned(pid, id);
    session.pty.onData((data) => this.#handleOutput(id, data));
    session.pty.onExit(({ exitCode, signal }) => this.#handleExit(id, pid, exitCode, signal));
    this.#watchSettings(id, session, request.settingsFiles, { keelPluginFiles: request.keelPluginFiles ?? [], keelUserSettingsFile: request.keelUserSettingsFile ?? null });
    return { ok: true, session: { ...session.view } };
  }

  createChat(request: CreateChatRequest): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    if (!this.#deps.startChat) return { ok: false, error: 'Chat is not available' };
    const running = this.runningCount();
    if (running >= SESSION_CAP) return { ok: false, error: `Session cap reached (${running}/${SESSION_CAP} running)` };

    const session = this.#addSession(request.worktreeId, 'chat', { phase: 'starting' });
    const id = session.view.id;
    session.chat = session.transcript = this.#deps.startChat(
      { sessionId: id, cwd: request.cwd, claudePath: request.claudePath, env: request.env },
      {
        item: (item) => this.#events.chatItem?.(id, item),
        state: (state) => this.#handleChatState(id, state),
        started: (pid) => this.#handleChatStarted(id, pid),
        auth: (auth) => this.#handleChatAuth(id, auth),
        controls: (controls) => this.#handleChatControls(id, controls),
      },
    );
    this.#watchSettings(id, session, request.settingsFiles, { keelPluginFiles: request.keelPluginFiles ?? [], keelUserSettingsFile: request.keelUserSettingsFile ?? null });
    this.#deps.log('chat.created', { sessionId: id, cwd: request.cwd });
    return { ok: true, session: { ...session.view } };
  }

  chat(sessionId: string): ChatSession | null {
    return this.#sessions.get(sessionId)?.transcript ?? null;
  }

  createRefused(worktreeId: string, kind: SessionKind, refusal: StartRefusal): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const session = this.#addSession(worktreeId, kind, { phase: 'refused', refusal });
    this.#deps.log('session.refused', { sessionId: session.view.id, worktreeId, refusal });
    return { ok: true, session: { ...session.view } };
  }

  async stopBySettings(sessionId: string, finding: SettingsFinding): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (!session || !isLive(session)) return;
    this.#deps.log('session.stopped_by_settings', { sessionId, finding });
    this.#setState(sessionId, session, { phase: 'stopped', finding });
    await this.#killPty(sessionId, session);
  }

  sessionsIn(worktreeIds: readonly string[]): SessionView[] {
    return this.views().filter((view) => worktreeIds.includes(view.worktreeId));
  }

  isRunning(sessionId: string): boolean {
    const session = this.#sessions.get(sessionId);
    return session !== undefined && isLive(session);
  }

  write(sessionId: string, data: string): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.pty) return;
    session.activity.noteKeystroke(this.#deps.now());
    session.pty.write(data);
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.pty) return;
    session.pty.resize(cols, rows);
    const from = session.size;
    if (from && from[0] === cols && from[1] === rows) return;
    session.size = [cols, rows];
    this.#deps.log('session.resized', { sessionId, from, to: [cols, rows] });
  }

  refreshEstimates(): void {
    for (const id of this.#sessions.keys()) this.#refreshLivePhase(id);
  }

  async close(sessionId: string): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    this.#sessions.delete(sessionId);
    await this.#killPty(sessionId, session);
  }

  async closeAll(): Promise<void> {
    this.#closing = true;
    const sessions = [...this.#sessions.entries()];
    this.#sessions.clear();
    for (const [id, session] of sessions) void this.#killPty(id, session);
    await Promise.allSettled([...this.#pendingKills]);
  }

  runningCount(): number {
    const live = [...this.#sessions.values()].filter(isLive).length;
    return live + this.#pendingKills.size;
  }

  views(): SessionView[] {
    return [...this.#sessions.values()].map((session) => ({ ...session.view }));
  }

  liveRoots(): Array<{ sessionId: string; label: string; pid: number }> {
    return [...this.#sessions.values()].flatMap((session) => {
      const pid = session.pty?.pid ?? session.chat?.pid ?? null;
      return pid === null ? [] : [{ sessionId: session.view.id, label: session.view.label, pid }];
    });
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

  #addSession(worktreeId: string, kind: SessionKind, state: SessionState): Session {
    const id = this.#deps.newSessionId();
    const session: Session = {
      view: { id, worktreeId, kind, label: this.#nextLabel(worktreeId, kind), state },
      pty: null,
      chat: null,
      transcript: null,
      size: null,
      activity: new ActivityEstimate(),
      stopWatching: null,
    };
    this.#sessions.set(id, session);
    this.#worktreeOfSession.set(id, worktreeId);
    return session;
  }

  #watchSettings(sessionId: string, session: Session, files: readonly string[] | undefined, scope: SettingsWatchScope): void {
    if (!files || !this.#deps.watchSettings) return;
    const handlers: SettingsWatchHandlers = {
      finding: (finding) => void this.stopBySettings(sessionId, finding),
      permissionsOrHooksChanged: (file) => {
        this.#deps.log('session.permissions_or_hooks_changed', { sessionId, file });
        this.#events.permissionsOrHooksChanged?.(sessionId, file);
      },
    };
    session.stopWatching = this.#deps.watchSettings(files, handlers, scope);
  }

  #killPty(sessionId: string, session: Session): Promise<void> {
    const pid = this.#releasePty(session);
    if (pid === null) return Promise.resolve();
    const kill: Promise<void> = this.#deps
      .killTree(pid)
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

  #releasePty(session: Session): number | null {
    session.stopWatching?.();
    session.stopWatching = null;
    const pid = session.pty?.pid ?? session.chat?.pid ?? null;
    session.chat?.close();
    session.pty = null;
    session.chat = null;
    return pid;
  }

  #handleChatStarted(sessionId: string, pid: number): void {
    this.#deps.log('session.spawned', { sessionId, pid, kind: 'chat' });
    this.#deps.records?.spawned(pid, sessionId);
  }

  #handleChatAuth(sessionId: string, auth: ChatAuth): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.view.auth = auth;
    this.#events.chatAuth?.(sessionId);
  }

  #handleChatControls(sessionId: string, controls: ChatControls): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.view.controls = controls;
    this.#events.chatControls?.(sessionId);
  }

  #handleChatState(sessionId: string, state: SessionState): void {
    const session = this.#sessions.get(sessionId);
    if (!session || TERMINAL_PHASES.has(session.view.state.phase)) return;
    if (state.phase === 'working') this.#promptedChatIds.add(sessionId);
    this.#setState(sessionId, session, state);
    if (TERMINAL_PHASES.has(state.phase)) void this.#killPty(sessionId, session);
  }

  #handleOutput(sessionId: string, data: string): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.activity.noteOutput(this.#deps.now());
    this.#events.data(sessionId, data);
    this.#refreshLivePhase(sessionId);
  }

  #handleExit(sessionId: string, pid: number, exitCode: number, signal: number | undefined): void {
    const session = this.#sessions.get(sessionId);
    this.#deps.log('session.exited', { sessionId, exitCode, signal: signal ?? null, open: session !== undefined });
    if (!session) return;
    if (session.pty?.pid === pid) void this.#killPty(sessionId, session);
    if (!TERMINAL_PHASES.has(session.view.state.phase)) this.#setState(sessionId, session, { phase: 'ended', exitCode });
  }

  #refreshLivePhase(sessionId: string): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.pty) return;
    const phase = session.activity.phaseAt(this.#deps.now());
    if (phase === session.view.state.phase) return;
    this.#setState(sessionId, session, phase === 'waiting' ? { phase, estimated: true } : { phase });
  }

  #setState(sessionId: string, session: Session, state: SessionState): void {
    session.view.state = state;
    this.#events.state(sessionId, state);
  }

  #nextLabel(worktreeId: string, kind: SessionKind): string {
    const key = `${kind}\u0000${worktreeId}`;
    const next = (this.#labelCounters.get(key) ?? 0) + 1;
    this.#labelCounters.set(key, next);
    return `${KIND_LABELS[kind]} ${next}`;
  }
}

function isLive(session: Session): boolean {
  return session.pty !== null || session.chat !== null;
}
