import type { ChatItem } from '../../shared/chat.ts';
import type { SessionState } from '../../shared/ipc.ts';
import type { ChatSession } from '../chat/chatSession.ts';
import type { ProgressNotesAccess } from '../chat/shellTool.ts';
import { endedWhereItCanResume, isOver, watchAgentSettings, type Agent, type AgentAdapter, type AgentDeps, type AgentTab, type ChatRequest } from './agentAdapter.ts';

const CHAT_UNAVAILABLE = 'Chat is not available';

export function chatAdapter(deps: AgentDeps): AgentAdapter<ChatRequest> {
  return {
    name: 'Chat',
    startState: { phase: 'starting' },
    numbering: 'never_reused',
    offersResume: true,
    hangUpFirst: false,
    takesOneTurnAtATime: false,
    unavailable: () => (deps.startChat ? null : CHAT_UNAVAILABLE),
    open: (tab) => new ChatAgent(deps, tab),
  };
}

class ChatAgent implements Agent<ChatRequest> {
  readonly #deps: AgentDeps;
  readonly #tab: AgentTab;
  #running: ChatSession | null = null;
  #transcript: ChatSession | null = null;
  #stopWatching: (() => void) | null = null;
  #mayHaveConversation = false;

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
    return !this.isLive() && this.#mayHaveConversation && endedWhereItCanResume(this.#tab.state());
  }

  start(request: ChatRequest): void {
    this.#open(request, null);
    this.#deps.log('chat.created', { sessionId: this.#tab.id, cwd: request.cwd });
  }

  resume(request: ChatRequest, history: readonly ChatItem[]): void {
    this.#open(request, { history });
    this.#deps.log('chat.resumed', { sessionId: this.#tab.id, cwd: request.cwd, historyItems: history.length });
  }

  restore(): void {
    this.#mayHaveConversation = true;
    this.#tab.notePrompted();
  }

  release(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
    this.#running?.close();
    this.#running = null;
  }

  transcript(): ChatSession | null {
    return this.#transcript;
  }

  #open(request: ChatRequest, resume: { history: readonly ChatItem[] } | null): void {
    const { startChat, log } = this.#deps;
    if (!startChat) throw new Error(CHAT_UNAVAILABLE);
    const tab = this.#tab;
    const coordination = request.byTool !== true && resume === null ? tab.coordination : null;
    this.#running = this.#transcript = startChat(
      {
        sessionId: tab.id,
        cwd: request.cwd,
        claudePath: request.claudePath,
        env: request.env,
        ...(resume ? { resume } : {}),
        readShellTabs: (lines) => tab.shellTabs(lines),
        ...this.#progressNotes(),
        sessions: tab.sessions,
        ...(coordination !== null && { coordination }),
      },
      {
        item: (item) => tab.item(item),
        state: (state) => this.#changed(state),
        started: (pid) => {
          log('session.spawned', { sessionId: tab.id, pid, kind: 'chat' });
          tab.processStarted(pid);
        },
        auth: (auth) => tab.auth(auth),
        controls: (controls) => tab.controls(controls),
        usage: (usage) => tab.usage(usage),
        delivery: (delivery) => tab.delivery(delivery),
      },
    );
    this.#stopWatching = watchAgentSettings(this.#deps, tab, request);
    tab.recordOpen({ cwd: request.cwd, kind: 'chat' });
  }

  #progressNotes(): { progress?: ProgressNotesAccess } {
    const { progress } = this.#deps;
    if (progress === undefined) return {};
    const { worktreeId, label } = this.#tab;
    return { progress: { read: () => progress.view(worktreeId), add: (text) => progress.add(worktreeId, label, text) } };
  }

  #changed(state: SessionState): void {
    const tab = this.#tab;
    if (!tab.isOpen() || isOver(tab.state())) return;
    if (state.phase === 'working') {
      tab.notePrompted();
      this.#mayHaveConversation = true;
    }
    tab.setState(state);
    if (isOver(state)) tab.endProcess();
  }
}
