import type { Transcript } from '../chat/transcript.ts';
import { STARTED_BY_CHAT_TEXT } from '../codex/codexWrites.ts';
import { endedWhereItCanResume, type Agent, type AgentAdapter, type AgentDeps, type AgentTab, type CodexRequest, type SavedAgent } from './agentAdapter.ts';

const CODEX_UNAVAILABLE = 'Codex is not available';

export function codexAdapter(deps: AgentDeps): AgentAdapter<CodexRequest> {
  return {
    name: 'Codex',
    startState: { phase: 'starting' },
    numbering: 'never_reused',
    offersResume: true,
    hangUpFirst: false,
    takesOneTurnAtATime: true,
    unavailable: () => (deps.startCodex ? null : CODEX_UNAVAILABLE),
    open: (tab) => new CodexAgent(deps, tab),
  };
}

class CodexAgent implements Agent<CodexRequest> {
  readonly #deps: AgentDeps;
  readonly #tab: AgentTab;
  #running: Transcript | null = null;
  #transcript: Transcript | null = null;
  #threadId: string | null = null;
  #restoredWithThread = false;
  #byTool = false;

  constructor(deps: AgentDeps, tab: AgentTab) {
    this.#deps = deps;
    this.#tab = tab;
  }

  get pid(): number | null {
    return this.#running?.pid ?? null;
  }

  isLive(): boolean {
    return this.#running !== null;
  }

  canResume(): boolean {
    return !this.isLive() && this.#restoredWithThread && endedWhereItCanResume(this.#tab.state());
  }

  start(request: CodexRequest): void {
    this.#byTool = request.byTool === true;
    this.#open(request);
    this.#deps.log('codex.created', { sessionId: this.#tab.id, cwd: request.cwd });
  }

  resume(request: CodexRequest): void {
    this.#open(request);
    this.#deps.log('codex.resumed', { sessionId: this.#tab.id, cwd: request.cwd });
  }

  restore(saved: SavedAgent): void {
    this.#threadId = saved.codexThreadId;
    this.#byTool = saved.byTool;
    this.#restoredWithThread = saved.codexThreadId !== null;
  }

  release(): void {
    this.#running?.close();
    this.#running = null;
  }

  transcript(): Transcript | null {
    return this.#transcript;
  }

  #open({ cwd, codexPath, env, writesRefused }: CodexRequest): void {
    const { startCodex, progress, log } = this.#deps;
    if (!startCodex) throw new Error(CODEX_UNAVAILABLE);
    const tab = this.#tab;
    const progressFile = progress?.file(tab.worktreeId) ?? null;
    this.#running = this.#transcript = startCodex(
      { sessionId: tab.id, cwd, codexPath, env, writesRefused: this.#byTool ? STARTED_BY_CHAT_TEXT : writesRefused, ...(progressFile !== null && { progressFile }), ...(this.#threadId !== null && { threadId: this.#threadId }) },
      {
        item: (item) => tab.item(item),
        state: (state) => tab.setState(state),
        started: (pid) => {
          log('session.spawned', { sessionId: tab.id, pid, kind: 'codex' });
          tab.processStarted(pid);
        },
        exited: (pid) => tab.processEnded(pid),
        auth: () => undefined,
        delivery: () => undefined,
        thread: (threadId) => {
          this.#threadId = threadId;
          tab.recordOpen({ cwd, kind: 'codex', codexThreadId: threadId, ...(this.#byTool && { byTool: true }) });
        },
      },
    );
  }
}
