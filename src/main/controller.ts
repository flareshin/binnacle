import type { StartableKind } from './chat/sessionSend.ts';
import path from 'node:path';
import type {
  AddProjectResult,
  AppSnapshot,
  BaseBranchList,
  BinaryView,
  ChooseClaudeResult,
  ClearClaudeChoiceResult,
  CreateSessionResult,
  CreateWorktreeResult,
  CredentialHelperView,
  FirstLaunchView,
  OpenWorktreeResult,
  LoginShellView,
  PluginDirsView,
  RemoveWorktreeResult,
  SetWorktreeArchivedResult,
  PastChatList,
  PullRequestResult,
  PushWorktreeResult,
  PtySessionKind,
  RestorableSessionKind,
  SessionKind,
  WorktreeOpener,
  WorktreeRemovalPlan,
  WorktreeView,
} from '../shared/ipc.ts';
import { PAST_CHAT_UNTITLED, SESSION_CLOSED, type CloseHold, type CloseSessionResult } from '../shared/ipc.ts';
import type { ChatItem } from '../shared/chat.ts';
import type { KeelInstallResult, KeelSetupView } from '../shared/keelSetup.ts';
import type { ShownRemovals, ThemeChoice } from '../shared/menu.ts';
import type { PaneSide } from '../shared/paneWidths.ts';
import { editorLabel, type EditorChoice, type PreferencesPatch } from '../shared/preferences.ts';
import { FOLDER_GONE_TEXT, OPEN_TABS_ARCHIVE_ERROR, REMOVAL_PATHS_SHOWN, worktreeRemovable } from '../shared/worktreeFolder.ts';
import { compareNaturally } from './diff.ts';
import { ignoredFilesSeen, ignoredRefusal, readIgnoredEntries, type IgnoredEntries } from './worktreeFiles.ts';
import { shownTitle } from './worktreeTitles.ts';
import { pushWorktree, type PushDeps } from './pushWorktree.ts';
import { openPullRequest, type GhRunner } from './pullRequest.ts';
import type { KeelRunner } from './gateCheck.ts';
import { binaryDirs, binaryPath } from './binaries.ts';
import { CLAUDE_CLEAR_NOT_WRITTEN, chooseClaudeAt, type PickedFileFacts } from './claudeChoice.ts';
import { CODEX_CANDIDATES } from './codex/codexTurn.ts';
import { SUPPORTED_LOGIN_SHELLS } from './loginShell.ts';
import type { GateDetection } from './gateCheck.ts';
import type { GuardReading } from './codex/codexGuard.ts';
import { codexWrites } from './codex/codexWrites.ts';
import { readOriginKey } from './gatedRegistry.ts';
import { folderPresence, type GitRunner } from './git.ts';
import type { CommandRun, KeelSetup } from './keelSetup.ts';
import type { SavedSessions } from './chat/sdkHistory.ts';
import { openWorktreeCommand } from './openWorktree.ts';
import type { AppStateStore, OpenSessionRecord } from './appStateStore.ts';
import type { ProjectRegistry, WorktreeLocation } from './projects.ts';
import type { ProjectStore } from './projectStore.ts';
import { NOT_RESUMABLE_ERROR, SESSION_CAP, type SessionManager } from './sessionManager.ts';
import { startSession } from './sessionStart.ts';
import { restoredSelection, selectionToStore, worktreeIdAt, type KnownWorktree } from './selection.ts';
import { isSettingsValue } from './ipcArgs.ts';
import { CONFIRM_BUTTON, credentialHelperDialog, digestPrefix, pluginDirsDialog, type AskOwner, type OwnerDialogOptions } from './ownerConfirm.ts';
import { claudeUserConfigDir, credentialHelperDigest, pendingCredentialHelper, permissionPromptsDeniedIn, scanSettings, settingsSources, type CredentialHelperKey, type SettingsPolicy } from './settingsEnv.ts';
import { buildSpawnEnv, resolveDataDirs, type HostIdentity, type SpawnEnv } from './spawnEnv.ts';
import { copyIncludedFiles, includePlan, readIncludedFiles } from './worktreeInclude.ts';
import { createWorktree, fetchBaseBranches, lockRefusal, readWorktreeFolder, removalRefusal, removeWorktree, submoduleRefusal, UNREADABLE_STATUS_ERROR, type PathExists } from './worktreeOps.ts';

const CHAT_NOMINAL_COLS = 120;
const CHAT_NOMINAL_ROWS = 32;
export const NOTHING_SAVED_ERROR = 'Nothing to resume: claude saved no conversation for this session';
export const OPEN_FAILED_ERROR = 'macOS could not open the worktree';
export const UNKNOWN_WORKTREE_ERROR = 'Unknown worktree';
export const NO_EDITOR_CHOSEN_ERROR = 'No editor is chosen in Settings';
export function editorOpenFailedError(editor: EditorChoice): string {
  return `macOS could not open ${editorLabel(editor)}, the editor chosen in Settings. Check that it is installed.`;
}
export const MAIN_WORKTREE_ARCHIVE_ERROR = 'The project folder cannot be archived';
export const PAST_CHATS_LIMIT = 30;
export const PUBLISH_BUSY_ERROR = 'Another push or pull request is still running or waiting for your answer';
export const PAST_CHAT_NOT_LISTED_ERROR = 'This chat is not among the saved chats of this worktree';
const DATA_DIRS_UNCONFIRMED_ERROR = 'Confirm the data directories first';
export const PROJECTS_REREAD_MIN_INTERVAL_MS = 5000;

export interface Runtime {
  host: HostIdentity;
  binaries: BinaryView[];
  chosenClaudeAtStart: string | null;
  loginShell: LoginShellView;
  spawnEnv: SpawnEnv;
}

export interface ControllerDeps {
  isPackaged: boolean;
  findCodex?: () => Promise<string | null>;
  readCodexGuard: () => Promise<GuardReading>;
  runtime: Runtime;
  projects: ProjectRegistry;
  projectStore: ProjectStore;
  appState: AppStateStore;
  sessions: SessionManager;
  firstLaunch: FirstLaunchView;
  git: GitRunner;
  pathExists: PathExists;
  detectGate: (cwd: string) => Promise<GateDetection>;
  keelSetup: Pick<KeelSetup, 'check' | 'checkUpdate' | 'absence' | 'registry' | 'view' | 'dismiss' | 'install' | 'update' | 'copyCommands'>;
  log: (event: string, fields?: Record<string, unknown>) => void;
  notifyChanged: () => void;
  shownWorktreeChanged?: () => void;
  now: () => Date;
  askOwner: AskOwner;
  runKeel: KeelRunner;
  ghPath(): string | null;
  runGh: GhRunner;
  savedSessions: SavedSessions | null;
  openInMacOs: (argv: readonly string[]) => Promise<CommandRun>;
  applyTheme: (choice: ThemeChoice) => void;
  claudeFileFacts: (file: string) => Promise<PickedFileFacts>;
  resolveClaude: (chosenClaude: string | null) => Promise<BinaryView>;
}

const NO_IGNORED_ENTRIES: IgnoredEntries = { kind: 'read', entries: [], cut: false };

export const CODEX_NOT_FOUND_ERROR = `codex was not found at ${CODEX_CANDIDATES.join(' or ')}. Install the Codex CLI there to use Codex Chat.`;

export class AppController {
  readonly #deps: ControllerDeps;
  #publishing = false;
  #ownerDialogOpen = false;
  #shownWorktreeId: string | null = null;
  #projectListRead = false;
  #projectsRereadAt: number | null = null;
  readonly #pushedCommits = new Map<string, string>();

  constructor(deps: ControllerDeps) {
    this.#deps = deps;
  }

  snapshot(): AppSnapshot {
    const { isPackaged, runtime, projects, sessions, firstLaunch } = this.#deps;
    return {
      isPackaged,
      firstLaunch: { ...structuredClone(firstLaunch), storage: this.#deps.appState.confirmationStorage },
      pluginDirs: this.#pluginDirs(),
      credentialHelpers: this.#credentialHelpers(),
      loginShell: runtime.loginShell,
      dataDirs: resolveDataDirs(runtime.host.home, runtime.loginShell.status === 'read' ? runtime.loginShell.values : {}),
      binaries: runtime.binaries,
      claudeChoice: { saved: this.#deps.appState.state().chosenClaudePath, atStart: runtime.chosenClaudeAtStart },
      projects: projects.views(),
      sessions: sessions.views(),
      sessionCap: SESSION_CAP,
      paneWidths: this.#deps.appState.state().paneWidths,
      diffDrawerHeight: this.#deps.appState.state().diffDrawerHeight,
      preferences: this.#deps.appState.state().preferences,
      keelSetup: this.#deps.keelSetup.view(),
      lastSelection: restoredSelection(this.#deps.appState.state().selection, this.#knownWorktrees(), sessions.views()),
      collapsedProjects: this.#deps.appState.state().collapsedProjects,
      archivedWorktrees: this.#deps.appState.state().archivedWorktrees,
    };
  }

  async restoreProjects(): Promise<void> {
    const { projectStore, projects, git, log } = this.#deps;
    const loaded = projectStore.load();
    log('projects.loaded', loaded.ok ? { file: projectStore.file, roots: loaded.roots.length } : { file: projectStore.file, error: loaded.error });
    if (!loaded.ok) return;
    this.#projectListRead = true;
    for (const root of loaded.roots) {
      const project = await projects.restore(root, git);
      log('project.restored', { root, worktrees: project.worktrees.length, problem: project.problem });
    }
    this.#dropUnlistedArchivedPaths();
  }

  #dropUnlistedArchivedPaths(): void {
    const { appState, projects } = this.#deps;
    if (!this.#listingComplete()) return;
    const listed = new Set(projects.views().flatMap((project) => project.worktrees.map((worktree) => worktree.path)));
    const dropped = appState.state().archivedWorktrees.filter((worktreePath) => !listed.has(worktreePath));
    for (const worktreePath of dropped) appState.setWorktreeArchived(worktreePath, false);
  }

  async restoreSessions(): Promise<void> {
    const { appState, sessions, log } = this.#deps;
    if (this.#deps.savedSessions === null) {
      log('sessions.restore_off', { reason: 'binnacle and its sessions use different Claude config dirs' });
      return;
    }
    const alreadyOpen = new Set(sessions.views().map((view) => view.id));
    for (const record of appState.state().openSessions.filter((candidate) => !alreadyOpen.has(candidate.sessionId))) {
      const worktreeId = this.#worktreeIdAt(record.worktreePath);
      if (record.kind === 'codex') {
        this.#restoreCodexTab(record, worktreeId);
        continue;
      }
      const saved = worktreeId === null ? this.#unlistedWorktree() : await this.#savedConversation(record, this.#deps.savedSessions);
      log('session.restore', { sessionId: record.sessionId, worktreePath: record.worktreePath, worktreeListed: worktreeId !== null, saved: saved.kind });
      if (worktreeId !== null && saved.kind === 'read') sessions.restore({ sessionId: record.sessionId, worktreeId, kind: record.kind, label: record.label, history: saved.history });
      else if (saved.kind === 'none') appState.forgetOpenSession(record.sessionId);
      if (worktreeId !== null) this.#unarchiveWorktreeWithTab(worktreeId);
    }
    this.#deps.notifyChanged();
  }

  #restoreCodexTab(record: OpenSessionRecord, worktreeId: string | null): void {
    this.#deps.log('session.restore', { sessionId: record.sessionId, worktreePath: record.worktreePath, worktreeListed: worktreeId !== null, saved: 'codex_thread' });
    if (worktreeId === null) {
      if (this.#listingComplete()) this.#deps.appState.forgetOpenSession(record.sessionId);
      return;
    }
    this.#deps.sessions.restore({ sessionId: record.sessionId, worktreeId, kind: 'codex', label: record.label, history: [], ...(record.codexThreadId !== undefined && { codexThreadId: record.codexThreadId }), ...(record.byTool === true && { byTool: true }) });
    this.#unarchiveWorktreeWithTab(worktreeId);
  }

  async #savedConversation(record: OpenSessionRecord, savedSessions: SavedSessions): Promise<{ kind: 'read'; history: ChatItem[] } | { kind: 'none' } | { kind: 'unread' }> {
    try {
      if (!(await savedSessions.exists(record.sessionId, record.worktreePath))) return { kind: 'none' };
      return { kind: 'read', history: record.kind === 'chat' ? await savedSessions.history(record.sessionId, record.worktreePath) : [] };
    } catch (error) {
      this.#deps.log('session.saved_unread', { sessionId: record.sessionId, message: error instanceof Error ? error.message : String(error) });
      return { kind: 'unread' };
    }
  }

  #unlistedWorktree(): { kind: 'none' } | { kind: 'unread' } {
    return { kind: this.#listingComplete() ? 'none' : 'unread' };
  }

  #listingComplete(): boolean {
    return this.#projectListRead && this.#deps.projects.views().every((project) => project.problem === null);
  }

  #worktreeIdAt(worktreePath: string): string | null {
    return worktreeIdAt(
      worktreePath,
      this.#deps.projects.views().flatMap((project) => project.worktrees),
    );
  }

  async rereadProjects(reason: string): Promise<boolean> {
    const { projects, log, now } = this.#deps;
    const startedAt = now().getTime();
    if (this.#projectsRereadAt !== null && startedAt - this.#projectsRereadAt < PROJECTS_REREAD_MIN_INTERVAL_MS) return false;
    this.#projectsRereadAt = startedAt;
    const before = projects.views();
    const gone: WorktreeView[] = [];
    for (const project of before) gone.push(...(await this.#refreshProject(project.id)));
    const after = projects.views();
    log('projects.reread', { reason, projects: after.length, gone: gone.map((worktree) => worktree.path), problems: after.filter((project) => project.problem !== null).length });
    if (JSON.stringify(before) !== JSON.stringify(after)) this.#deps.notifyChanged();
    return true;
  }

  async addProjectFrom(folder: string): Promise<AddProjectResult> {
    const result = await this.#deps.projects.addFromFolder(folder, this.#deps.git);
    this.#deps.log('project.add', result.ok ? { ok: true, root: result.project.root, worktrees: result.project.worktrees.length } : result);
    if (result.ok) {
      this.#persistProjects();
      this.#deps.notifyChanged();
    }
    return result;
  }

  async removeProject(projectId: string): Promise<void> {
    const { projects, sessions, log } = this.#deps;
    const project = projects.project(projectId);
    if (!project) return;
    await this.#closeSessionsIn(project.worktrees.map((worktree) => worktree.id));
    projects.remove(projectId);
    this.#persistProjects();
    this.#deps.appState.setProjectCollapsed(project.root, false);
    for (const worktree of project.worktrees) this.#deps.appState.setWorktreeArchived(worktree.path, false);
    this.#dropUnlistedArchivedPaths();
    log('project.removed', { root: project.root, running: sessions.runningCount() });
    this.#deps.notifyChanged();
  }

  async listBases(projectId: string): Promise<BaseBranchList> {
    const project = this.#deps.projects.project(projectId);
    if (!project) return { ok: false, error: 'Unknown project' };
    const fetched = await fetchBaseBranches(this.#deps.git, project.root);
    const bases: BaseBranchList = fetched.ok ? { ...fetched, included: includePlan(await readIncludedFiles(this.#deps.git, project.root)) } : fetched;
    this.#deps.log('worktree.bases', { root: project.root, ...bases });
    return bases;
  }

  async createWorktree(projectId: string, base: string, branch: string): Promise<CreateWorktreeResult> {
    const { projects, git, pathExists, log } = this.#deps;
    const project = projects.project(projectId);
    if (!project) return { ok: false, error: 'Unknown project' };
    const result = await createWorktree(git, pathExists, { root: project.root, base, branch });
    log('worktree.create', { root: project.root, base, branch, ...result });
    if (!result.ok) return result;
    this.#deps.appState.recordWorktreeBase(result.path, result.baseRef);
    this.#deps.appState.setWorktreeArchived(result.path, false);
    await this.#copyIncludedFiles(project.root, result.path);
    await this.#refreshProject(projectId);
    this.#deps.notifyChanged();
    return { ok: true, path: result.path };
  }

  async #copyIncludedFiles(root: string, folder: string): Promise<void> {
    const included = await readIncludedFiles(this.#deps.git, root);
    if (included.kind === 'none') return;
    if (included.kind === 'refused') {
      this.#deps.log('worktree.include', { root, path: folder, copied: 0, skipped: [], refused: included.reason });
      return;
    }
    const copy = await copyIncludedFiles(root, folder, included.paths);
    this.#deps.log('worktree.include', { root, path: folder, copied: copy.copied.length, skipped: copy.skipped, refused: null });
  }

  async removalPlan(worktreeId: string): Promise<WorktreeRemovalPlan> {
    const location = this.#deps.projects.locate(worktreeId);
    if (!location) return { ok: false, error: 'Unknown worktree' };
    if (location.isMain) return { ok: false, error: 'The main worktree cannot be removed' };
    const held = await this.#heldByGit(location);
    if (held !== null) return held;
    const folder = await readWorktreeFolder(this.#deps.git, folderPresence, location.worktree.path);
    if (folder.kind === 'unreadable') return { ok: false, error: UNREADABLE_STATUS_ERROR };
    const runningSessions = this.#deps.sessions
      .sessionsIn([worktreeId])
      .filter((view) => this.#deps.sessions.isRunning(view.id))
      .map((view) => ({ id: view.id, label: view.label }));
    const changed = folder.kind === 'read' ? folder.changed.toSorted(compareNaturally) : [];
    const ignored = folder.kind === 'read' ? await readIgnoredEntries(this.#deps.git, location.worktree.path) : NO_IGNORED_ENTRIES;
    if (ignored.kind === 'failed') return { ok: false, error: ignored.error };
    return { ok: true, folderGone: folder.kind === 'gone', changedFiles: changed.length, changedPaths: changed.slice(0, REMOVAL_PATHS_SHOWN), runningSessions, ignored: ignoredFilesSeen(ignored) };
  }

  async removeWorktree(worktreeId: string, ignoredToken: string | null): Promise<RemoveWorktreeResult> {
    const { projects, git, log } = this.#deps;
    const location = projects.locate(worktreeId);
    if (!location) return { ok: false, error: 'Unknown worktree' };
    if (location.isMain) return { ok: false, error: 'The main worktree cannot be removed' };
    const folder = await readWorktreeFolder(git, folderPresence, location.worktree.path);
    const refusal = (await this.#heldByGit(location)) ?? removalRefusal(folder);
    if (refusal !== null) return refusal;
    const ignoredChange = folder.kind === 'read' ? ignoredRefusal(await readIgnoredEntries(git, location.worktree.path), ignoredToken) : null;
    if (ignoredChange !== null) return ignoredChange;

    await this.#closeSessionsIn([worktreeId]);
    const result = await removeWorktree(git, location.project.root, location.worktree.path, folder.kind === 'gone');
    log('worktree.remove', { path: location.worktree.path, ...result });
    await this.#refreshProject(location.project.id);
    this.#deps.notifyChanged();
    return result;
  }

  async #heldByGit({ project, worktree }: WorktreeLocation): Promise<Extract<RemoveWorktreeResult, { ok: false }> | null> {
    const { git } = this.#deps;
    return (await lockRefusal(git, project.root, worktree.path)) ?? (await submoduleRefusal(git, project.root, worktree.path));
  }

  createSession(worktreeId: string, cols: number, rows: number, kind: PtySessionKind = 'terminal'): Promise<CreateSessionResult> {
    return kind === 'shell' ? this.#startShell(worktreeId, cols, rows) : this.#startSession(worktreeId, 'terminal', cols, rows);
  }

  createChat(worktreeId: string, start: { byTool?: boolean } = {}): Promise<CreateSessionResult> {
    return this.#startSession(worktreeId, 'chat', CHAT_NOMINAL_COLS, CHAT_NOMINAL_ROWS, start);
  }

  startTabForChat(worktreeId: string, kind: StartableKind): Promise<CreateSessionResult> {
    return kind === 'claude' ? this.createChat(worktreeId, { byTool: true }) : this.#startCodexChat(worktreeId, null, true);
  }

  createCodexChat(worktreeId: string): Promise<CreateSessionResult> {
    return this.#startCodexChat(worktreeId, null, false);
  }

  async #startCodexChat(worktreeId: string, resumeSessionId: string | null, byTool: boolean): Promise<CreateSessionResult> {
    const { runtime, projects, sessions, log, firstLaunch, findCodex, keelSetup, git, detectGate, isPackaged, readCodexGuard } = this.#deps;
    if (!firstLaunch.dataDirsConfirmed) {
      log('session.refused_data_dirs_unconfirmed', { worktreeId, kind: 'codex' });
      return { ok: false, error: DATA_DIRS_UNCONFIRMED_ERROR };
    }
    const location = projects.locate(worktreeId);
    if (!location) return { ok: false, error: UNKNOWN_WORKTREE_ERROR };
    if (folderPresence(location.worktree.path) === 'gone') {
      log('session.refused_folder_gone', { worktreeId, kind: 'codex', resume: resumeSessionId !== null });
      return { ok: false, error: FOLDER_GONE_TEXT };
    }
    const codexPath = (await findCodex?.()) ?? null;
    if (codexPath === null) return { ok: false, error: CODEX_NOT_FOUND_ERROR };
    const cwd = location.worktree.path;
    const writes = await codexWrites({ isPackaged, readGuard: readCodexGuard, keelAbsence: (folder) => keelSetup.absence(folder), readRegistry: () => keelSetup.registry(), originKey: (folder) => readOriginKey(git, folder), detectGate }, cwd);
    log('codex.writes', { worktreeId, cwd, byTool, editsRefused: writes.editsRefused, commandsRefused: writes.commandsRefused, keelHook: writes.guard !== null });
    const place = { worktreeId, cwd, codexPath, env: runtime.spawnEnv, writes, ...(byTool && { byTool }) };
    const result = resumeSessionId === null ? sessions.start('codex', place) : sessions.resume('codex', resumeSessionId, place);
    this.#unarchiveWorktreeWithTab(worktreeId);
    if (result.ok) this.#deps.notifyChanged();
    return result;
  }

  async resumeSession(sessionId: string, cols: number, rows: number): Promise<CreateSessionResult> {
    const { sessions, projects, savedSessions } = this.#deps;
    const view = sessions.views().find((candidate) => candidate.id === sessionId);
    if (view?.kind === 'shell') return this.#startShell(view.worktreeId, cols, rows, sessionId);
    if (!view?.resumable) return { ok: false, error: NOT_RESUMABLE_ERROR };
    if (view.kind === 'codex') return this.#startCodexChat(view.worktreeId, sessionId, false);
    const location = projects.locate(view.worktreeId);
    if (!location) return { ok: false, error: UNKNOWN_WORKTREE_ERROR };
    if (savedSessions !== null) {
      const saved = await this.#savedConversation({ sessionId, worktreePath: location.worktree.path, kind: 'terminal', label: view.label }, savedSessions);
      if (saved.kind === 'none') return { ok: false, error: NOTHING_SAVED_ERROR };
    }
    return this.#startSession(view.worktreeId, view.kind, cols, rows, { resumeSessionId: sessionId });
  }

  pushWorktree(worktreeId: string): Promise<PushWorktreeResult> {
    return this.#onePublishAtATime(async () => {
      const projectRoot = this.#deps.projects.locate(worktreeId)?.project.root;
      const pushed = await pushWorktree(this.#pushDeps(), worktreeId);
      if (pushed.ok && projectRoot !== undefined) this.#pushedCommits.set(pushedKey(projectRoot, pushed.branch), pushed.commit);
      return pushed;
    });
  }

  openPullRequest(worktreeId: string): Promise<PullRequestResult> {
    const { ghPath, runGh } = this.#deps;
    return this.#onePublishAtATime(() => openPullRequest({ ...this.#pushDeps(), ghPath, runGh, pushedThisRun: (projectRoot, branch) => this.#pushedCommits.get(pushedKey(projectRoot, branch)) ?? null }, worktreeId));
  }

  async #onePublishAtATime<T>(publish: () => Promise<T>): Promise<T | { ok: false; error: string }> {
    if (this.#publishing) return { ok: false, error: PUBLISH_BUSY_ERROR };
    this.#publishing = true;
    try {
      return await publish();
    } finally {
      this.#publishing = false;
    }
  }

  #pushDeps(): PushDeps {
    const { projects, git, runtime, runKeel, askOwner, log } = this.#deps;
    return {
        locate: (id) => {
          const location = projects.locate(id);
          if (!location) return null;
          const { worktree, project } = location;
          return { path: worktree.path, projectRoot: project.root, branch: worktree.branch, folderGone: worktree.folderGone === true, unlisted: worktree.unlisted === true };
        },
        git,
        runKeel,
        keelPath: binaryPath(runtime.binaries, 'keel'),
        env: runtime.spawnEnv,
        askOwner,
        log,
    };
  }

  async pastChats(worktreeId: string): Promise<PastChatList> {
    const { savedSessions, projects, sessions } = this.#deps;
    if (savedSessions === null) return { kind: 'off' };
    const location = projects.locate(worktreeId);
    if (!location) return { kind: 'failed', error: UNKNOWN_WORKTREE_ERROR };
    try {
      const open = new Set(sessions.views().map((view) => view.id));
      const listed = await savedSessions.list(location.worktree.path, PAST_CHATS_LIMIT);
      const chats = listed.filter((session) => !open.has(session.sessionId)).map(({ sessionId, summary, lastModified }) => ({ sessionId, title: shownTitle(summary) ?? PAST_CHAT_UNTITLED, lastModified }));
      if (chats.length === 0) await savedSessions.requireReadable(location.worktree.path, open);
      return { kind: 'read', chats: chats.sort((one, other) => other.lastModified - one.lastModified) };
    } catch (error) {
      this.#deps.log('past_chats.unread', { worktreeId, message: error instanceof Error ? error.message : String(error) });
      return { kind: 'failed', error: error instanceof Error ? error.message : String(error) };
    }
  }

  async openPastChat(worktreeId: string, sessionId: string): Promise<CreateSessionResult> {
    const { savedSessions, projects, sessions } = this.#deps;
    const location = projects.locate(worktreeId);
    if (!location) return { ok: false, error: UNKNOWN_WORKTREE_ERROR };
    const list = await this.pastChats(worktreeId);
    if (savedSessions === null || list.kind !== 'read' || !list.chats.some((chat) => chat.sessionId === sessionId)) return { ok: false, error: PAST_CHAT_NOT_LISTED_ERROR };
    const saved = await this.#savedConversation({ sessionId, worktreePath: location.worktree.path, kind: 'chat', label: '' }, savedSessions);
    if (saved.kind !== 'read') return { ok: false, error: NOTHING_SAVED_ERROR };
    const session = sessions.restore({ sessionId, worktreeId, kind: 'chat', history: saved.history });
    if (session === null) return { ok: false, error: PAST_CHAT_NOT_LISTED_ERROR };
    this.#unarchiveWorktreeWithTab(worktreeId);
    this.#deps.notifyChanged();
    return { ok: true, session };
  }

  async openWorktree(worktreeId: string, opener: WorktreeOpener): Promise<OpenWorktreeResult> {
    const location = this.#deps.projects.locate(worktreeId);
    if (!location) return { ok: false, error: UNKNOWN_WORKTREE_ERROR };
    const editor = this.#deps.appState.state().preferences.editor;
    const command = openWorktreeCommand(opener, location.worktree.path, editor);
    if (command === null) return { ok: false, error: NO_EDITOR_CHOSEN_ERROR };
    const run = await this.#deps.openInMacOs(command);
    this.#deps.log('worktree.opened_in', { worktreeId, opener, exitCode: run.exitCode, failure: run.failure ?? null });
    if (run.exitCode === 0) return { ok: true };
    if (folderPresence(location.worktree.path) === 'gone') return { ok: false, error: FOLDER_GONE_TEXT };
    return { ok: false, error: opener === 'editor' ? editorOpenFailedError(editor) : OPEN_FAILED_ERROR };
  }

  async #startShell(worktreeId: string, cols: number, rows: number, restartSessionId?: string): Promise<CreateSessionResult> {
    const { runtime, projects, sessions, log, firstLaunch } = this.#deps;
    if (!firstLaunch.dataDirsConfirmed) {
      log('session.refused_data_dirs_unconfirmed', { worktreeId, kind: 'shell' });
      return { ok: false, error: DATA_DIRS_UNCONFIRMED_ERROR };
    }
    const location = projects.locate(worktreeId);
    if (!location) return { ok: false, error: UNKNOWN_WORKTREE_ERROR };
    if (folderPresence(location.worktree.path) === 'gone') {
      log('session.refused_folder_gone', { worktreeId, kind: 'shell', resume: false });
      return { ok: false, error: FOLDER_GONE_TEXT };
    }
    const shellPath = runtime.host.shell;
    if (!(SUPPORTED_LOGIN_SHELLS as readonly string[]).includes(shellPath)) return { ok: false, error: `unsupported login shell ${shellPath}` };
    const shell = { worktreeId, shellPath, cwd: location.worktree.path, env: runtime.spawnEnv, cols, rows };
    const result = restartSessionId === undefined ? sessions.start('shell', shell) : sessions.resume('shell', restartSessionId, shell);
    this.#unarchiveWorktreeWithTab(worktreeId);
    if (result.ok) this.#deps.notifyChanged();
    return result;
  }

  async #startSession(worktreeId: string, kind: RestorableSessionKind, cols: number, rows: number, start: { resumeSessionId?: string; byTool?: boolean } = {}): Promise<CreateSessionResult> {
    const { runtime, projects, sessions, isPackaged, detectGate, keelSetup, git, log, firstLaunch } = this.#deps;
    const { resumeSessionId, byTool } = start;
    if (!firstLaunch.dataDirsConfirmed) {
      log('session.refused_data_dirs_unconfirmed', { worktreeId, kind });
      return { ok: false, error: DATA_DIRS_UNCONFIRMED_ERROR };
    }
    const location = projects.locate(worktreeId);
    if (!location) return { ok: false, error: UNKNOWN_WORKTREE_ERROR };
    if (folderPresence(location.worktree.path) === 'gone') {
      log('session.refused_folder_gone', { worktreeId, kind, resume: resumeSessionId !== undefined });
      return { ok: false, error: FOLDER_GONE_TEXT };
    }
    const claude = binaryPath(runtime.binaries, 'claude');
    if (claude === null) return { ok: false, error: 'claude not found' };
    const result = await startSession(
      {
        isPackaged,
        keelAbsence: (cwd) => keelSetup.absence(cwd),
        readRegistry: () => keelSetup.registry(),
        originKey: (cwd) => readOriginKey(git, cwd),
        detectGate,
        settingsFiles: (cwd) => settingsSources(this.#userConfigDirs(), cwd),
        keelUserSettingsFile: () => path.join(claudeUserConfigDir(runtime.host.home, runtime.spawnEnv), 'settings.json'),
        scanSettings: (files) => scanSettings(files, this.settingsPolicy()),
        sessions,
        log,
      },
      { worktreeId, kind, cwd: location.worktree.path, claudePath: claude, env: runtime.spawnEnv, cols, rows, ...(resumeSessionId === undefined ? {} : { resumeSessionId }), ...(byTool === true && { byTool: true }) },
    );
    this.#unarchiveWorktreeWithTab(worktreeId);
    if (result.ok) this.#deps.notifyChanged();
    return result;
  }

  #unarchiveWorktreeWithTab(worktreeId: string): void {
    const { sessions, projects, appState } = this.#deps;
    if (sessions.sessionsIn([worktreeId]).length === 0) return;
    const worktreePath = projects.worktreePath(worktreeId);
    if (worktreePath !== null) appState.setWorktreeArchived(worktreePath, false);
  }

  async closeSession(sessionId: string, confirmed: boolean): Promise<CloseSessionResult> {
    if (confirmed) {
      await this.#closeAndNotify(sessionId);
      return SESSION_CLOSED;
    }
    const hold = await this.#deps.sessions.closeHold(sessionId);
    if (hold !== null) return { closed: false, hold };
    void this.#closeAndNotify(sessionId);
    return SESSION_CLOSED;
  }

  sessionHold(sessionId: string): Promise<CloseHold | null> {
    return this.#deps.sessions.closeHold(sessionId);
  }

  async #closeAndNotify(sessionId: string): Promise<void> {
    await this.#deps.sessions.close(sessionId);
    this.#deps.notifyChanged();
  }

  async checkKeel(): Promise<KeelSetupView> {
    await this.#deps.keelSetup.check();
    this.startKeelUpdateCheck();
    return this.#deps.keelSetup.view();
  }

  startKeelUpdateCheck(): void {
    void this.#deps.keelSetup.checkUpdate();
  }

  dismissKeelSetup(): void {
    this.#deps.keelSetup.dismiss();
  }

  installKeel(): Promise<KeelInstallResult> {
    return this.#deps.keelSetup.install();
  }

  updateKeel(): Promise<KeelInstallResult> {
    return this.#deps.keelSetup.update();
  }

  copyKeelCommands(): boolean {
    return this.#deps.keelSetup.copyCommands();
  }

  confirmDataDirs(): void {
    const { runtime, appState } = this.#deps;
    appState.confirmDataDirs(runtime.loginShell.status === 'read' ? runtime.loginShell.values : {});
    this.#deps.firstLaunch.dataDirsConfirmed = true;
    void appState.pendingConfirmationSave?.then(() => this.#deps.notifyChanged());
    this.#deps.log('first_launch.data_dirs_confirmed', { file: appState.file });
    this.#deps.notifyChanged();
  }

  async chooseClaudeAt(file: string): Promise<ChooseClaudeResult> {
    const { appState, claudeFileFacts, log, notifyChanged } = this.#deps;
    const result = await chooseClaudeAt(file, { facts: claudeFileFacts, save: (chosen) => appState.chooseClaude(chosen) });
    log('claude_choice.choose', { status: result.status });
    if (result.status === 'chosen') notifyChanged();
    return result;
  }

  clearClaudeChoice(): ClearClaudeChoiceResult {
    const cleared = this.#deps.appState.clearClaudeChoice();
    this.#deps.log('claude_choice.cleared', { cleared });
    if (!cleared) return { status: 'refused', reason: CLAUDE_CLEAR_NOT_WRITTEN };
    this.#deps.notifyChanged();
    return { status: 'cleared' };
  }

  async checkClaude(): Promise<boolean> {
    const { runtime, appState, resolveClaude, log, notifyChanged } = this.#deps;
    if (binaryPath(runtime.binaries, 'claude') !== null) return true;
    const chosenClaude = appState.state().chosenClaudePath;
    const claude = await resolveClaude(chosenClaude);
    log('claude.check', { path: claude.path });
    if (claude.path === null) return false;
    runtime.binaries = runtime.binaries.map((binary) => (binary.name === 'claude' ? claude : binary));
    runtime.spawnEnv = buildSpawnEnv(runtime.host, runtime.loginShell.status === 'read' ? runtime.loginShell.values : {}, binaryDirs(runtime.binaries));
    runtime.chosenClaudeAtStart = chosenClaude;
    notifyChanged();
    return true;
  }

  async confirmPluginDirs(): Promise<boolean> {
    const pending = this.#pluginDirs().pending;
    if (pending === null || !isSettingsValue(pending.value)) {
      this.#deps.log('plugin_dirs.confirm', { pending: pending !== null, opened: false, confirmed: false });
      return false;
    }
    const dialog = pluginDirsDialog(pending);
    const pressed = await this.#askOwner(dialog.options);
    const confirmed = dialog.pinnable && pressed === true;
    this.#deps.log('plugin_dirs.confirm', { file: pending.file, opened: pressed !== null, refusedSecretShape: !dialog.pinnable, confirmed });
    if (!confirmed) return false;
    this.#deps.appState.confirmPluginDirs(pending.value);
    this.#deps.notifyChanged();
    return true;
  }

  async confirmCredentialHelper(key: CredentialHelperKey): Promise<boolean> {
    const pending = pendingCredentialHelper(this.#userSettingsFiles(), this.settingsPolicy());
    if (pending === null || pending.key !== key || !isSettingsValue(pending.value)) {
      this.#deps.log('credential_helper.confirm', { key, file: pending?.file ?? null, opened: false, confirmed: false });
      return false;
    }
    const dialog = credentialHelperDialog(pending);
    const pressed = await this.#askOwner(dialog.options);
    const confirmed = dialog.pinnable && pressed === true;
    this.#deps.log('credential_helper.confirm', { key, file: pending.file, opened: pressed !== null, refusedSecretShape: !dialog.pinnable, confirmed });
    if (!confirmed) return false;
    this.#deps.appState.pinCredentialHelper({ file: pending.file, key: pending.key, sha256: credentialHelperDigest(pending.value) });
    this.#deps.notifyChanged();
    return true;
  }

  async #askOwner(options: OwnerDialogOptions): Promise<boolean | null> {
    if (this.#ownerDialogOpen) return null;
    this.#ownerDialogOpen = true;
    try {
      return (await this.#deps.askOwner(options)) === CONFIRM_BUTTON;
    } finally {
      this.#ownerDialogOpen = false;
    }
  }

  setSelection(worktreeId: string, sessionId: string | null): boolean {
    if (this.#deps.sessions.isQuitting()) return this.#showWorktree(null);
    const selection = selectionToStore(worktreeId, sessionId, this.#knownWorktrees(), this.#deps.sessions.views());
    if (selection === null) return this.#showWorktree(null);
    this.#deps.appState.setSelection(selection);
    return this.#showWorktree(worktreeId);
  }

  #showWorktree(worktreeId: string | null): boolean {
    this.#shownWorktreeId = worktreeId;
    this.#deps.shownWorktreeChanged?.();
    return worktreeId !== null;
  }

  shownTabCount(): number | null {
    const worktreeId = this.#shownWorktreeId;
    if (worktreeId === null) return null;
    if (!this.#deps.projects.locate(worktreeId)) return null;
    return this.#deps.sessions.sessionsIn([worktreeId]).length;
  }

  shownRemovals(): ShownRemovals | null {
    if (this.#deps.projects.roots().length === 0) return 'none';
    const shown = this.#shownWorktreeId === null ? null : this.#deps.projects.locate(this.#shownWorktreeId);
    if (!shown) return null;
    return worktreeRemovable(shown.isMain, shown.worktree.unlisted === true) ? 'worktree-and-project' : 'project';
  }

  setProjectCollapsed(projectId: string, collapsed: boolean): boolean {
    const project = this.#deps.projects.project(projectId);
    if (!project) return false;
    this.#deps.appState.setProjectCollapsed(project.root, collapsed);
    return true;
  }

  setWorktreeArchived(worktreeId: string, archived: boolean): SetWorktreeArchivedResult {
    const { projects, sessions, appState } = this.#deps;
    const location = projects.locate(worktreeId);
    if (!location) return { ok: false, error: UNKNOWN_WORKTREE_ERROR };
    if (archived) {
      if (location.isMain) return { ok: false, error: MAIN_WORKTREE_ARCHIVE_ERROR };
      if (sessions.sessionsIn([worktreeId]).length > 0) return { ok: false, error: OPEN_TABS_ARCHIVE_ERROR };
    }
    appState.setWorktreeArchived(location.worktree.path, archived);
    this.#deps.notifyChanged();
    return { ok: true };
  }

  #knownWorktrees(): KnownWorktree[] {
    return this.#deps.projects.views().flatMap((project) => project.worktrees.map((worktree) => ({ id: worktree.id, path: worktree.path })));
  }

  setPaneWidth(side: PaneSide, px: number | null): boolean {
    this.#deps.appState.setPaneWidth(side, px);
    this.#deps.log('ui.pane_width', { side, px });
    return true;
  }

  setDiffDrawerHeight(px: number | null): boolean {
    this.#deps.appState.setDiffDrawerHeight(px);
    this.#deps.log('ui.diff_drawer_height', { px });
    return true;
  }

  setPreferences(patch: PreferencesPatch): boolean {
    const { appState, applyTheme, log, notifyChanged } = this.#deps;
    const preferences = { ...appState.state().preferences, ...patch };
    appState.setPreferences(preferences);
    applyTheme(preferences.theme);
    log('ui.preferences', { ...patch });
    notifyChanged();
    return true;
  }

  setTheme(choice: ThemeChoice): void {
    this.setPreferences({ theme: choice });
  }

  settingsPolicy(): SettingsPolicy {
    const state = this.#deps.appState.state();
    return { userFiles: this.#userSettingsFiles(), confirmedPluginDirs: state.confirmedPluginDirs, confirmedCredentialHelpers: state.confirmedCredentialHelpers };
  }

  #credentialHelpers(): CredentialHelperView {
    const pending = pendingCredentialHelper(this.#userSettingsFiles(), this.settingsPolicy());
    return { pending: pending === null ? null : { file: pending.file, key: pending.key, digestPrefix: digestPrefix(pending.value) } };
  }

  #pluginDirs(): PluginDirsView {
    const finding = scanSettings(this.#userSettingsFiles(), this.settingsPolicy());
    return { pending: finding?.kind === 'plugin_dirs_unconfirmed' ? { file: finding.file, value: finding.value } : null };
  }

  permissionPromptsDeniedIn(): string | null {
    return permissionPromptsDeniedIn(this.#userSettingsFiles());
  }

  #userSettingsFiles(): string[] {
    return this.#userConfigDirs().map((dir) => path.join(dir, 'settings.json'));
  }

  settingsFilesFor(cwd: string): string[] {
    return settingsSources(this.#userConfigDirs(), cwd);
  }

  #userConfigDirs(): string[] {
    const { host, spawnEnv } = this.#deps.runtime;
    return [...new Set([path.join(host.home, '.claude'), claudeUserConfigDir(host.home, spawnEnv)])];
  }

  async #refreshProject(projectId: string): Promise<WorktreeView[]> {
    const { projects, git, sessions, appState } = this.#deps;
    const before = projects.project(projectId)?.worktrees ?? [];
    await projects.refresh(projectId, git, (worktreeId) => sessions.sessionsIn([worktreeId]).some((view) => sessions.isRunning(view.id)));
    const gone = worktreesGoneFromList(before, projects.project(projectId)?.worktrees ?? before);
    await this.#closeSessionsIn(gone.map((worktree) => worktree.id));
    for (const worktree of gone) {
      appState.forgetWorktreeBase(worktree.path);
      appState.setWorktreeArchived(worktree.path, false);
    }
    return gone;
  }

  async #closeSessionsIn(worktreeIds: readonly string[]): Promise<void> {
    const { sessions } = this.#deps;
    await Promise.all(sessions.sessionsIn(worktreeIds).map((view) => sessions.close(view.id)));
  }

  #persistProjects(): void {
    const { projectStore, projects, log } = this.#deps;
    projectStore.save(projects.roots());
    log('projects.saved', { file: projectStore.file, roots: projects.roots().length });
  }
}

function pushedKey(projectRoot: string, branch: string): string {
  return `${projectRoot}\0${branch}`;
}

function worktreesGoneFromList(before: readonly WorktreeView[], after: readonly WorktreeView[]): WorktreeView[] {
  const listed = new Set(after.map((worktree) => worktree.id));
  return before.filter((worktree) => !listed.has(worktree.id));
}
