import { shellIsBusy, type CloseHold } from '../../shared/ipc.ts';
import { ShellBusyWatch } from '../shellBusyWatch.ts';
import { ShellOutput, type ShellTabReading } from '../shellOutput.ts';
import type { Agent, AgentAdapter, AgentDeps, AgentTab, ShellRequest } from './agentAdapter.ts';
import { PtyRun } from './ptyRun.ts';

const LOGIN_SHELL_ARGS = ['-l'];

export function shellAdapter(deps: AgentDeps): AgentAdapter<ShellRequest> {
  return {
    name: 'Shell',
    startState: { phase: 'open' },
    numbering: 'lowest_free',
    offersResume: false,
    hangUpFirst: true,
    takesOneTurnAtATime: false,
    unavailable: () => null,
    open: (tab) => new ShellAgent(deps, tab),
  };
}

class ShellAgent implements Agent<ShellRequest> {
  readonly #deps: AgentDeps;
  readonly #tab: AgentTab;
  readonly #run: PtyRun;
  readonly #output = new ShellOutput();
  #busy = new ShellBusyWatch();

  constructor(deps: AgentDeps, tab: AgentTab) {
    this.#deps = deps;
    this.#tab = tab;
    this.#run = new PtyRun(deps, tab, (data) => {
      this.#output.append(data);
      this.#busy.noteActivity();
      tab.data(data);
    });
  }

  get pid(): number | null {
    return this.#run.process?.pid ?? null;
  }

  isLive(): boolean {
    return this.#run.process !== null;
  }

  canResume(): boolean {
    return this.#tab.state().phase === 'ended';
  }

  start(request: ShellRequest): void {
    this.#run.start(request.shellPath, LOGIN_SHELL_ARGS, request);
  }

  resume(request: ShellRequest): void {
    this.#busy = new ShellBusyWatch();
    const started = this.#run.start(request.shellPath, LOGIN_SHELL_ARGS, request);
    this.#deps.log('shell.restarted', { sessionId: this.#tab.id, cwd: request.cwd, started });
  }

  release(): void {
    this.#run.release();
  }

  write(data: string): void {
    const pty = this.#run.process;
    if (pty === null) return;
    this.#busy.noteActivity();
    pty.write(data);
  }

  resize(cols: number, rows: number): void {
    this.#run.resize(cols, rows);
  }

  refresh(): void {
    const pty = this.#run.process;
    const readForeground = this.#deps.readForeground;
    if (pty === null || !readForeground) return;
    const now = this.#deps.now();
    const watch = this.#busy;
    if (!watch.readIsDue(now, shellIsBusy(this.#tab.state()))) return;
    watch.readStarted(now);
    void readForeground(pty.pid).then((foreground) => {
      watch.readFinished();
      const state = this.#tab.state();
      if (!this.#tab.isOpen() || state.phase !== 'open') return;
      const busy = foreground.kind === 'running';
      if (busy !== shellIsBusy(state)) this.#tab.setState(busy ? { phase: 'open', busy: true } : { phase: 'open' });
    });
  }

  async closeHold(): Promise<CloseHold | null> {
    const pty = this.#run.process;
    if (pty === null || !this.#deps.readForeground) return null;
    const read = await this.#deps.readForeground(pty.pid);
    if (read.kind === 'idle' || this.#run.process !== pty) return null;
    return read;
  }

  shellReading(lines: number): ShellTabReading | null {
    const state = this.#tab.state();
    if (state.phase === 'error') return null;
    return { label: this.#tab.label, exitCode: state.phase === 'ended' ? state.exitCode : null, text: this.#output.lastLines(lines) };
  }
}
