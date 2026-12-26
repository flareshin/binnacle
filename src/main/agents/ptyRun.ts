import type { PtyProcess } from '../pty.ts';
import { isOver, type AgentDeps, type AgentPlace, type AgentTab, type PtySize } from './agentAdapter.ts';

export class PtyRun {
  readonly #deps: Pick<AgentDeps, 'spawnPty' | 'log'>;
  readonly #tab: AgentTab;
  readonly #onOutput: (data: string) => void;
  #pty: PtyProcess | null = null;
  #size: [number, number] | null = null;

  constructor(deps: Pick<AgentDeps, 'spawnPty' | 'log'>, tab: AgentTab, onOutput: (data: string) => void) {
    this.#deps = deps;
    this.#tab = tab;
    this.#onOutput = onOutput;
  }

  get process(): PtyProcess | null {
    return this.#pty;
  }

  start(file: string, args: readonly string[], { cwd, env, cols, rows }: AgentPlace & PtySize): boolean {
    const sessionId = this.#tab.id;
    let pty: PtyProcess;
    try {
      pty = this.#deps.spawnPty(file, args, { cwd, env, cols, rows });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#tab.failToStart(message);
      this.#deps.log('session.spawn_failed', { sessionId, message });
      return false;
    }
    const pid = pty.pid;
    this.#pty = pty;
    this.#size = [cols, rows];
    this.#deps.log('session.spawned', { sessionId, pid, cwd, cols, rows });
    this.#tab.processStarted(pid);
    pty.onData((data) => {
      if (this.#tab.isOpen()) this.#onOutput(data);
    });
    pty.onExit(({ exitCode, signal }) => this.#exited(pid, exitCode, signal));
    return true;
  }

  resize(cols: number, rows: number): void {
    if (this.#pty === null) return;
    this.#pty.resize(cols, rows);
    const from = this.#size;
    if (from && from[0] === cols && from[1] === rows) return;
    this.#size = [cols, rows];
    this.#deps.log('session.resized', { sessionId: this.#tab.id, from, to: [cols, rows] });
  }

  release(): void {
    this.#pty = null;
  }

  #exited(pid: number, exitCode: number, signal: number | undefined): void {
    const open = this.#tab.isOpen();
    this.#deps.log('session.exited', { sessionId: this.#tab.id, exitCode, signal: signal ?? null, open });
    if (!open) return;
    if (this.#pty?.pid === pid) this.#tab.endProcess();
    if (!isOver(this.#tab.state())) this.#tab.setState({ phase: 'ended', exitCode });
  }
}
