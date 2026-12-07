import type { CreateSessionResult, SessionState, SessionView } from '../shared/ipc.ts';
import { ActivityEstimate } from './activity.ts';
import type { KillReport } from './processTree.ts';
import type { PtyProcess, PtySpawner } from './pty.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const SESSION_CAP = 8;

export interface SessionManagerDeps {
  spawnPty: PtySpawner;
  killTree: (pid: number) => Promise<KillReport>;
  now: () => number;
  newSessionId: () => string;
  log: (event: string, fields: Record<string, unknown>) => void;
}

export interface SessionEvents {
  data(sessionId: string, data: string): void;
  state(sessionId: string, state: SessionState): void;
}

export interface CreateSessionRequest {
  worktreeId: string;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
  cols: number;
  rows: number;
}

interface Session {
  view: SessionView;
  pty: PtyProcess | null;
  activity: ActivityEstimate;
}

export class SessionManager {
  readonly #deps: SessionManagerDeps;
  readonly #events: SessionEvents;
  readonly #sessions = new Map<string, Session>();
  readonly #labelCounters = new Map<string, number>();

  constructor(deps: SessionManagerDeps, events: SessionEvents) {
    this.#deps = deps;
    this.#events = events;
  }

  create(request: CreateSessionRequest): CreateSessionResult {
    const running = this.runningCount();
    if (running >= SESSION_CAP) return { ok: false, error: `Session cap reached (${running}/${SESSION_CAP} running)` };

    const id = this.#deps.newSessionId();
    const session: Session = {
      view: { id, worktreeId: request.worktreeId, label: this.#nextLabel(request.worktreeId), state: { phase: 'starting' } },
      pty: null,
      activity: new ActivityEstimate(),
    };
    this.#sessions.set(id, session);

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

    this.#deps.log('session.spawned', { sessionId: id, pid: session.pty.pid, cwd: request.cwd });
    session.pty.onData((data) => this.#handleOutput(id, data));
    session.pty.onExit(({ exitCode, signal }) => this.#handleExit(id, exitCode, signal));
    return { ok: true, session: { ...session.view } };
  }

  write(sessionId: string, data: string): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.pty) return;
    session.activity.noteKeystroke(this.#deps.now());
    session.pty.write(data);
  }

  resize(sessionId: string, cols: number, rows: number): void {
    this.#sessions.get(sessionId)?.pty?.resize(cols, rows);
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
    const sessions = [...this.#sessions.entries()];
    this.#sessions.clear();
    await Promise.all(sessions.map(([id, session]) => this.#killPty(id, session)));
  }

  runningCount(): number {
    return [...this.#sessions.values()].filter((session) => session.pty !== null).length;
  }

  views(): SessionView[] {
    return [...this.#sessions.values()].map((session) => ({ ...session.view }));
  }

  async #killPty(sessionId: string, session: Session): Promise<void> {
    if (!session.pty) return;
    const pid = session.pty.pid;
    session.pty = null;
    const report = await this.#deps.killTree(pid);
    this.#deps.log('session.killed', { sessionId, pid, ...report });
  }

  #handleOutput(sessionId: string, data: string): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.activity.noteOutput(this.#deps.now());
    this.#events.data(sessionId, data);
    this.#refreshLivePhase(sessionId);
  }

  #handleExit(sessionId: string, exitCode: number, signal: number | undefined): void {
    const session = this.#sessions.get(sessionId);
    this.#deps.log('session.exited', { sessionId, exitCode, signal: signal ?? null, open: session !== undefined });
    if (!session) return;
    session.pty = null;
    this.#setState(sessionId, session, { phase: 'ended', exitCode });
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

  #nextLabel(worktreeId: string): string {
    const next = (this.#labelCounters.get(worktreeId) ?? 0) + 1;
    this.#labelCounters.set(worktreeId, next);
    return `Agent terminal ${next}`;
  }
}
