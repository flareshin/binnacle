import type { WorktreeFiles } from '../shared/worktreeFiles.ts';
import { EMPTY_DELIVERY } from '../shared/delivery.ts';
import type { ShowInFinderResult } from '../shared/diff.ts';
import type { GateSnapshot } from '../shared/gate.ts';
import type { AppMetrics, AppSnapshot, OpenApprovalResult } from '../shared/ipc.ts';
import { DEFAULT_PANE_WIDTHS } from '../shared/paneWidths.ts';
import { DEFAULT_PREFERENCES } from '../shared/preferences.ts';
import { OWNER_AUTHOR } from '../shared/progress.ts';
import type { ThemeChoice } from '../shared/menu.ts';
import type { AppController } from './controller.ts';
import type { AppStateStore } from './appStateStore.ts';
import type { Logger } from './log.ts';
import type { ArtifactReader } from './artifacts.ts';
import type { DiffReader } from './diff.ts';
import type { GateProvider } from './gateProvider.ts';
import type { WorktreeProgress } from './progressNotes.ts';
import type { SessionRoot } from './memory.ts';
import type { AppServices } from './ipcHandlers.ts';
import { SESSION_CAP, type SessionManager } from './sessionManager.ts';
import type { WorktreeTitleReader } from './worktreeTitles.ts';
import type { UpdateControls } from './update/updateControls.ts';

export interface StartedApp {
  controller: Pick<
    AppController,
    | 'snapshot'
    | 'addProjectFrom'
    | 'createSession'
    | 'createChat'
    | 'createCodexChat'
    | 'closeSession'
    | 'sessionHold'
    | 'resumeSession'
    | 'openWorktree'
    | 'removeProject'
    | 'listBases'
    | 'pastChats'
    | 'pushWorktree'
    | 'openPullRequest'
    | 'openPastChat'
    | 'createWorktree'
    | 'removalPlan'
    | 'removeWorktree'
    | 'confirmDataDirs'
    | 'chooseClaudeAt'
    | 'clearClaudeChoice'
    | 'checkClaude'
    | 'confirmPluginDirs'
    | 'confirmCredentialHelper'
    | 'setPaneWidth'
    | 'setDiffDrawerHeight'
    | 'setSelection'
    | 'setProjectCollapsed'
    | 'setWorktreeArchived'
    | 'setPreferences'
    | 'checkKeel'
    | 'installKeel'
    | 'updateKeel'
    | 'copyKeelCommands'
    | 'dismissKeelSetup'
  >;
  sessions: Pick<SessionManager, 'write' | 'resize' | 'liveRoots' | 'chat' | 'chatItems'>;
  gate: Pick<GateProvider, 'snapshot' | 'refresh' | 'confirmChain'>;
  diff: Pick<DiffReader, 'summary' | 'file'>;
  showDiffFileInFinder: (worktreeId: string, path: string) => Promise<ShowInFinderResult>;
  worktreeFiles: (worktreeId: string) => Promise<WorktreeFiles>;
  artifacts: Pick<ArtifactReader, 'list' | 'read' | 'render'>;
  progress: Pick<WorktreeProgress, 'view' | 'add'>;
  titles: Pick<WorktreeTitleReader, 'read'>;
  updates: Pick<UpdateControls, 'view' | 'check' | 'install' | 'dismissInstallFailure'>;
}

export interface WindowServices {
  isPackaged: boolean;
  metrics(roots: SessionRoot[]): Promise<AppMetrics>;
  pickFolder(): Promise<string | null>;
  pickClaudeFile(): Promise<string | null>;
  quit(): void;
  reloadWindow(): void;
  openApproval(gate: StartedApp['gate'], chainId: string): Promise<OpenApprovalResult>;
}

export function loadAppState(appState: Pick<AppStateStore, 'load' | 'state' | 'file'>, applyTheme: (choice: ThemeChoice) => void, log: Logger): void {
  const loaded = appState.load();
  if (!loaded.ok) log('state.load_failed', { file: appState.file, error: loaded.error });
  applyTheme(appState.state().preferences.theme);
}

export function themeChoiceSaver(
  starting: Promise<{ controller: Pick<AppController, 'setTheme'> }>,
  applyTheme: (choice: ThemeChoice) => void,
): (choice: ThemeChoice) => void {
  return (choice) =>
    void starting.then(
      ({ controller }) => controller.setTheme(choice),
      () => applyTheme(choice),
    );
}

const NO_GATE_READINGS: GateSnapshot = { gates: [], queue: [], showUnread: [] };

export function servicesWhileStarting(starting: Promise<StartedApp>, window: WindowServices): AppServices {
  let started: StartedApp | null = null;
  starting.then(
    (ready) => {
      started = ready;
    },
    () => undefined,
  );
  const ready = () => starting;

  return {
    snapshot: () => started?.controller.snapshot() ?? startingSnapshot(window.isPackaged),
    metrics: () => window.metrics(started?.sessions.liveRoots() ?? []),
    addProject: async () => {
      const { controller } = await ready();
      const folder = await window.pickFolder();
      return folder === null ? { ok: false, error: 'Cancelled' } : controller.addProjectFrom(folder);
    },
    createSession: async (worktreeId, cols, rows, kind) => (await ready()).controller.createSession(worktreeId, cols, rows, kind),
    closeSession: async (sessionId, confirmed) => (await ready()).controller.closeSession(sessionId, confirmed),
    sessionHold: async (sessionId) => (await ready()).controller.sessionHold(sessionId),
    resumeSession: async (sessionId, cols, rows) => (await ready()).controller.resumeSession(sessionId, cols, rows),
    openWorktree: async (worktreeId, opener) => (await ready()).controller.openWorktree(worktreeId, opener),
    removeProject: async (projectId) => (await ready()).controller.removeProject(projectId),
    listBases: async (projectId) => (await ready()).controller.listBases(projectId),
    createWorktree: async (projectId, base, branch) => (await ready()).controller.createWorktree(projectId, base, branch),
    removalPlan: async (worktreeId) => (await ready()).controller.removalPlan(worktreeId),
    removeWorktree: async (worktreeId, ignoredToken) => (await ready()).controller.removeWorktree(worktreeId, ignoredToken),
    worktreeTitles: async () => (await started?.titles.read()) ?? {},
    confirmDataDirs: () => started?.controller.confirmDataDirs(),
    chooseClaude: async () => {
      const { controller } = await ready();
      const file = await window.pickClaudeFile();
      return file === null ? { status: 'cancelled' } : controller.chooseClaudeAt(file);
    },
    clearClaudeChoice: () => started?.controller.clearClaudeChoice() ?? { status: 'cleared' },
    checkClaude: async () => (await ready()).controller.checkClaude(),
    confirmPluginDirs: async () => (await started?.controller.confirmPluginDirs()) ?? false,
    confirmCredentialHelper: async (key) => (await started?.controller.confirmCredentialHelper(key)) ?? false,
    setPaneWidth: (side, px) => started?.controller.setPaneWidth(side, px) ?? false,
    setDiffDrawerHeight: (px) => started?.controller.setDiffDrawerHeight(px) ?? false,
    setSelection: (worktreeId, sessionId) => started?.controller.setSelection(worktreeId, sessionId) ?? false,
    setProjectCollapsed: (projectId, collapsed) => started?.controller.setProjectCollapsed(projectId, collapsed) ?? false,
    setWorktreeArchived: async (worktreeId, archived) => (await ready()).controller.setWorktreeArchived(worktreeId, archived),
    setPreferences: (patch) => started?.controller.setPreferences(patch) ?? false,
    checkKeel: async () => (await ready()).controller.checkKeel(),
    installKeel: async () => (await ready()).controller.installKeel(),
    updateKeel: async () => (await ready()).controller.updateKeel(),
    copyKeelCommands: () => started?.controller.copyKeelCommands() ?? false,
    dismissKeelSetup: () => started?.controller.dismissKeelSetup(),
    updateView: async () => (await ready()).updates.view(),
    updateCheck: async () => (await ready()).updates.check(),
    updateInstall: async () => (await ready()).updates.install(),
    dismissInstallFailure: async () => (await ready()).updates.dismissInstallFailure(),
    quit: () => window.quit(),
    reloadWindow: () => window.reloadWindow(),
    gateSnapshot: () => started?.gate.snapshot() ?? NO_GATE_READINGS,
    focusWorktree: (worktreeId) => void started?.gate.refresh(worktreeId, 'focus'),
    openApproval: async (chainId) => window.openApproval((await ready()).gate, chainId),
    openPullRequest: async (worktreeId) => (await ready()).controller.openPullRequest(worktreeId),
    pushWorktree: async (worktreeId) => {
      const app = await ready();
      const pushed = await app.controller.pushWorktree(worktreeId);
      void app.gate.refresh(worktreeId, 'after-push');
      return pushed;
    },
    diffSummary: async (worktreeId) => (await ready()).diff.summary(worktreeId),
    diffFile: async (worktreeId, path, change, full) => (await ready()).diff.file(worktreeId, path, change, full),
    diffShowInFinder: async (worktreeId, path) => (await ready()).showDiffFileInFinder(worktreeId, path),
    worktreeFiles: async (worktreeId) => (await ready()).worktreeFiles(worktreeId),
    artifactsList: async (worktreeId, filter) => (await ready()).artifacts.list(worktreeId, filter),
    artifactsRead: async (worktreeId, artifactId) => (await ready()).artifacts.read(worktreeId, artifactId),
    artifactsRender: async (worktreeId, artifactId, width) => (await ready()).artifacts.render(worktreeId, artifactId, width),
    progressList: async (worktreeId) => (await ready()).progress.view(worktreeId),
    progressAdd: async (worktreeId, text) => (await ready()).progress.add(worktreeId, OWNER_AUTHOR, text),
    createChat: async (worktreeId) => (await ready()).controller.createChat(worktreeId),
    createCodexChat: async (worktreeId) => (await ready()).controller.createCodexChat(worktreeId),
    chatItems: (sessionId) => started?.sessions.chatItems(sessionId) ?? [],
    chatDelivery: (sessionId) => started?.sessions.chat(sessionId)?.delivery() ?? EMPTY_DELIVERY,
    chatSend: (sessionId, text, images) => started?.sessions.chat(sessionId)?.send(text, images) ?? false,
    chatStop: async (sessionId) => started?.sessions.chat(sessionId)?.stop(),
    chatSetModel: async (sessionId, model) => (await started?.sessions.chat(sessionId)?.setModel(model)) ?? false,
    chatSetEffort: async (sessionId, effort) => (await started?.sessions.chat(sessionId)?.setEffort(effort)) ?? false,
    chatPermission: (sessionId, itemId, choice) => started?.sessions.chat(sessionId)?.answerPermission(itemId, choice) ?? false,
    pastChats: async (worktreeId) => (await ready()).controller.pastChats(worktreeId),
    openPastChat: async (worktreeId, sessionId) => (await ready()).controller.openPastChat(worktreeId, sessionId),
    chatQueued: (sessionId, itemId, choice) => {
      const chat = started?.sessions.chat(sessionId);
      if (!chat) return false;
      return choice === 'send_now' ? chat.sendQueuedNow(itemId) : chat.withdrawQueued(itemId);
    },
    chatAnswer: (sessionId, itemId, answers) => started?.sessions.chat(sessionId)?.answerQuestion(itemId, answers) ?? false,
    writeInput: (sessionId, data) => started?.sessions.write(sessionId, data),
    resize: (sessionId, cols, rows) => started?.sessions.resize(sessionId, cols, rows),
  };
}

function startingSnapshot(isPackaged: boolean): AppSnapshot {
  return {
    isPackaged,
    firstLaunch: { dataDirsConfirmed: false, dataDirChanges: [] },
    pluginDirs: { pending: null },
    credentialHelpers: { pending: null },
    loginShell: { status: 'reading' },
    dataDirs: [],
    binaries: [],
    claudeChoice: { saved: null, atStart: null },
    projects: [],
    sessions: [],
    sessionCap: SESSION_CAP,
    paneWidths: { ...DEFAULT_PANE_WIDTHS },
    diffDrawerHeight: null,
    preferences: { ...DEFAULT_PREFERENCES },
    keelSetup: { state: 'checking' },
    lastSelection: { kind: 'starting' },
    collapsedProjects: [],
    archivedWorktrees: [],
  };
}
