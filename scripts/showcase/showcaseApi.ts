import { EMPTY_DELIVERY } from '../../src/shared/delivery.ts';
import type { ChatItem } from '../../src/shared/chat.ts';
import type { BinnacleApi } from '../../src/shared/ipc.ts';
import { isMenuCommand } from '../../src/shared/menu.ts';
import { artifactContent, artifactList, artifactPicture } from './artifactFixtures.ts';
import { CHAT_ITEMS, DELIVERIES, DIFF_SUMMARY, fileDiff, METRICS, PROGRESS, sceneBases, sceneBinaries, sceneDiffSummary, sceneGate, SNAPSHOT, TERMINAL_OUTPUT, type SceneFocus } from './fixtures.ts';

export const SHOWCASE_MENU_EVENT = 'showcase-menu';
export const SHOWCASE_CHAT_ITEM_EVENT = 'showcase-chat-item';
const AFTER_FIRST_SNAPSHOT_MS = 400;
const NO_SUBSCRIPTION = () => () => undefined;
const REFUSED = { ok: false as const, error: 'The showcase runs no sessions.' };

export function showcaseApi(focus: SceneFocus): BinnacleApi {
  return {
    snapshot: async () => ({ ...SNAPSHOT, binaries: sceneBinaries(focus), sessions: [...SNAPSHOT.sessions, ...(focus.sceneSessions ?? [])], collapsedProjects: [...(focus.collapsedProjects ?? SNAPSHOT.collapsedProjects)] }),
    metrics: async () => METRICS,
    gateSnapshot: async () => sceneGate(focus),
    chatItems: async (sessionId) => CHAT_ITEMS[sessionId] ?? [],
    diffSummary: async () => sceneDiffSummary(focus),
    worktreeFiles: async () => ({ kind: 'read', files: DIFF_SUMMARY.kind === 'read' ? DIFF_SUMMARY.files.map((file) => file.path) : [], truncated: false }),
    diffFile: async (_worktreeId, path) => fileDiff(path),
    diffShowInFinder: async () => ({ ok: true }),
    artifactsList: async (worktreeId, filter) => artifactList(worktreeId, filter),
    artifactsRead: async (worktreeId, artifactId) => artifactContent(worktreeId, artifactId),
    artifactsRender: async (worktreeId, artifactId, width) => artifactPicture(worktreeId, artifactId, width),
    progressList: async () => PROGRESS,
    progressAdd: async () => REFUSED,
    listBases: async () => sceneBases(focus),
    worktreeTitles: async () => ({}),
    removalPlan: async () => ({ ok: true, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: null }),
    onNoticeFocus: (listener) => {
      const timer = setTimeout(() => listener({ kind: 'session', ...focus }), AFTER_FIRST_SNAPSHOT_MS);
      return () => clearTimeout(timer);
    },
    onSessionData: (listener) => {
      for (const [sessionId, output] of Object.entries(TERMINAL_OUTPUT)) listener(sessionId, output);
      return () => undefined;
    },
    onSessionState: (listener) => {
      const timer = setTimeout(() => {
        for (const event of focus.stateEvents ?? []) listener(event.sessionId, event.state);
      }, AFTER_FIRST_SNAPSHOT_MS);
      return () => clearTimeout(timer);
    },
    onAppChanged: NO_SUBSCRIPTION,
    onGateChanged: NO_SUBSCRIPTION,
    onProgressChanged: NO_SUBSCRIPTION,
    onMenuCommand: (listener) => {
      const forward = (event: Event) => {
        const command = (event as CustomEvent<unknown>).detail;
        if (isMenuCommand(command)) listener(command);
      };
      window.addEventListener(SHOWCASE_MENU_EVENT, forward);
      return () => window.removeEventListener(SHOWCASE_MENU_EVENT, forward);
    },
    onNoticeBanner: (listener) => {
      const timer = setTimeout(() => focus.notices?.forEach(listener), AFTER_FIRST_SNAPSHOT_MS);
      return () => clearTimeout(timer);
    },
    onChatItem: (listener) => {
      const forward = (event: Event) => {
        const { sessionId, item } = (event as CustomEvent<{ sessionId: string; item: ChatItem }>).detail;
        listener(sessionId, item);
      };
      window.addEventListener(SHOWCASE_CHAT_ITEM_EVENT, forward);
      return () => window.removeEventListener(SHOWCASE_CHAT_ITEM_EVENT, forward);
    },
    chatDelivery: async (sessionId) => DELIVERIES[sessionId] ?? EMPTY_DELIVERY,
    onChatDelivery: NO_SUBSCRIPTION,
    addProject: async () => ({ ok: false, error: 'Cancelled' }),
    createSession: async () => REFUSED,
    createChat: async () => REFUSED,
    createCodexChat: async () => REFUSED,
    createWorktree: async () => REFUSED,
    removeWorktree: async () => REFUSED,
    openApproval: async () => REFUSED,
    installKeel: async () => REFUSED,
    updateKeel: async () => REFUSED,
    closeSession: async () => ({ closed: true }),
    sessionHold: async () => null,
    resumeSession: async () => ({ ok: false, error: 'showcase' }),
    openWorktree: async () => ({ ok: true }),
    removeProject: async () => undefined,
    confirmDataDirs: async () => undefined,
    chooseClaude: async () => ({ status: 'cancelled' as const }),
    clearClaudeChoice: async () => ({ status: 'cleared' }),
    checkClaude: async () => false,
    dismissKeelSetup: async () => undefined,
    focusWorktree: async () => undefined,
    chatStop: async () => undefined,
    confirmPluginDirs: async () => false,
    confirmCredentialHelper: async () => false,
    copyKeelCommands: async () => false,
    chatSend: async () => false,
    chatSetModel: async () => false,
    chatSetEffort: async () => false,
    chatPermission: async () => false,
    chatQueued: async () => false,
    pushWorktree: async () => ({ ok: false, error: 'Not pushed: not in the showcase' }),
    openPullRequest: async () => ({ ok: false, error: 'No pull request opened: not in the showcase' }),
    pastChats: async () => ({
      kind: 'read',
      chats: [
        { sessionId: '11111111-1111-4111-8111-111111111111', title: 'Fix the login redirect after the session expires and the refresh token is rejected by the gateway', lastModified: Date.now() - 12 * 60_000 },
        { sessionId: '22222222-2222-4222-8222-222222222222', title: 'Add rate limiting', lastModified: Date.now() - 5 * 60 * 60_000 },
        { sessionId: '33333333-3333-4333-8333-333333333333', title: '(no title)', lastModified: Date.now() - 3 * 24 * 60 * 60_000 },
      ],
    }),
    openPastChat: async () => ({ ok: false, error: 'not in the showcase' }),
    chatAnswer: async () => false,
    setPaneWidth: async () => true,
    setDiffDrawerHeight: async () => true,
    setPreferences: async () => true,
    setSelection: async () => true,
    setProjectCollapsed: async () => true,
    setWorktreeArchived: async () => REFUSED,
    checkKeel: async () => SNAPSHOT.keelSetup,
    updateView: async () => ({ runningVersion: '0.1.0', automatic: true, state: focus.update ?? { phase: 'off', reason: 'development_build' }, installFailure: null }),
    updateCheck: async () => undefined,
    dismissInstallFailure: async () => undefined,
    updateInstall: async () => false,
    onUpdateChanged: NO_SUBSCRIPTION,
    quit: () => undefined,
    reloadWindow: () => undefined,
    sendInput: () => undefined,
    resize: () => undefined,
  };
}
