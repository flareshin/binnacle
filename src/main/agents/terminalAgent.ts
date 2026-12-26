import { sameLiveState, TerminalActivity } from '../activity.ts';
import type { TerminalHook } from '../terminalHooks.ts';
import { endedWhereItCanResume, watchAgentSettings, type Agent, type AgentAdapter, type AgentDeps, type AgentTab, type TerminalRequest } from './agentAdapter.ts';
import { PtyRun } from './ptyRun.ts';

export function terminalAdapter(deps: AgentDeps): AgentAdapter<TerminalRequest> {
  return {
    name: 'Agent terminal',
    startState: { phase: 'starting' },
    numbering: 'never_reused',
    offersResume: true,
    hangUpFirst: false,
    takesOneTurnAtATime: false,
    unavailable: () => null,
    open: (tab) => new TerminalAgent(deps, tab),
  };
}

class TerminalAgent implements Agent<TerminalRequest> {
  readonly #deps: AgentDeps;
  readonly #tab: AgentTab;
  readonly #run: PtyRun;
  #activity = new TerminalActivity();
  #hook: TerminalHook | null = null;
  #stopWatching: (() => void) | null = null;
  #mayHaveConversation = true;

  constructor(deps: AgentDeps, tab: AgentTab) {
    this.#deps = deps;
    this.#tab = tab;
    this.#run = new PtyRun(deps, tab, (data) => {
      this.#activity.noteOutput(deps.now());
      tab.data(data);
      this.refresh();
    });
  }

  get pid(): number | null {
    return this.#run.process?.pid ?? null;
  }

  isLive(): boolean {
    return this.#run.process !== null;
  }

  canResume(): boolean {
    return !this.isLive() && this.#mayHaveConversation && endedWhereItCanResume(this.#tab.state());
  }

  start(request: TerminalRequest): void {
    this.#mayHaveConversation = this.#spawn(request, ['--session-id', this.#tab.id]);
    if (this.isLive()) this.#tab.recordOpen({ cwd: request.cwd, kind: 'terminal' });
  }

  resume(request: TerminalRequest): void {
    this.#activity = new TerminalActivity();
    const started = this.#spawn(request, ['--resume', this.#tab.id]);
    if (started) this.#tab.recordOpen({ cwd: request.cwd, kind: 'terminal' });
    this.#deps.log('session.resumed', { sessionId: this.#tab.id, cwd: request.cwd, started });
  }

  release(): void {
    this.#stopHook();
    this.#stopWatching?.();
    this.#stopWatching = null;
    this.#run.release();
  }

  write(data: string): void {
    const pty = this.#run.process;
    if (pty === null) return;
    this.#activity.noteWritten(data, this.#deps.now());
    pty.write(data);
  }

  resize(cols: number, rows: number): void {
    this.#run.resize(cols, rows);
  }

  refresh(): void {
    if (!this.#tab.isOpen() || !this.isLive()) return;
    const state = this.#activity.stateAt(this.#deps.now());
    if (!sameLiveState(this.#tab.state(), state)) this.#tab.setState(state);
  }

  ownerTyped(): boolean {
    return this.#activity.ownerTyped();
  }

  #spawn(request: TerminalRequest, claudeArgs: readonly string[]): boolean {
    this.#hook = this.#deps.terminalHooks?.listen((event) => {
      this.#activity.noteEvent(event);
      this.#deps.log('session.hook', { sessionId: this.#tab.id, kind: event.kind });
      this.refresh();
    }) ?? null;
    const hookArgs = this.#hook === null ? [] : ['--settings', this.#hook.settings];
    if (!this.#run.start(request.claudePath, [...claudeArgs, ...hookArgs], request)) {
      this.#stopHook();
      return false;
    }
    this.#stopWatching = watchAgentSettings(this.#deps, this.#tab, request);
    return true;
  }

  #stopHook(): void {
    this.#hook?.stop();
    this.#hook = null;
  }
}
