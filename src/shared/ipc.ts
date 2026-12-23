import type { ArtifactContent, ArtifactList, ArtifactPicture } from './artifacts.ts';
import type { ProgressAddResult, ProgressList } from './progress.ts';
import type { ChatAuth } from './auth.ts';
import type { WorktreeFiles } from './worktreeFiles.ts';
import type { IncludePlan } from './worktreeInclude.ts';
import type { ChatControls, ChatImage, ChatItem, ChatUsage, EffortLevel, PermissionChoice, QueuedChoice } from './chat.ts';
import type { SessionDelivery } from './delivery.ts';
import type { DiffSummary, FileChange, FileDiff, ShowInFinderResult } from './diff.ts';
import type { GateSnapshot } from './gate.ts';
import type { KeelInstallResult, KeelSetupView } from './keelSetup.ts';
import type { MenuCommand } from './menu.ts';
import type { PaneSide, StoredPaneWidths } from './paneWidths.ts';
import type { BaseSource } from './refName.ts';
import { editorLabel, type EditorChoice, type Preferences, type PreferencesPatch } from './preferences.ts';
import type { Notice, NoticeTarget } from './notice.ts';
import type { UpdateView } from './update.ts';

export const INVOKE_CHANNELS = {
  snapshot: 'app:snapshot',
  metrics: 'app:metrics',
  addProject: 'project:add',
  createSession: 'session:create',
  closeSession: 'session:close',
  sessionHold: 'session:hold',
  resumeSession: 'session:resume',
  removeProject: 'project:remove',
  listBases: 'worktree:bases',
  createWorktree: 'worktree:create',
  removalPlan: 'worktree:removal-plan',
  removeWorktree: 'worktree:remove',
  worktreeTitles: 'worktree:titles',
  openWorktree: 'worktree:open-in',
  confirmDataDirs: 'first-launch:confirm',
  chooseClaude: 'claude:choose',
  clearClaudeChoice: 'claude:clear-choice',
  checkClaude: 'claude:check',
  confirmPluginDirs: 'plugin-dirs:confirm',
  confirmCredentialHelper: 'credential-helper:confirm',
  setPaneWidth: 'ui:pane-width',
  setDiffDrawerHeight: 'ui:diff-drawer-height',
  setPreferences: 'ui:preferences',
  setSelection: 'ui:selection',
  setProjectCollapsed: 'ui:project-collapsed',
  setWorktreeArchived: 'worktree:archive',
  checkKeel: 'keel-setup:check',
  installKeel: 'keel-setup:install',
  updateKeel: 'keel-setup:update',
  copyKeelCommands: 'keel-setup:copy',
  dismissKeelSetup: 'keel-setup:dismiss',
  quit: 'app:quit',
  reloadWindow: 'window:reload',
  gateSnapshot: 'gate:snapshot',
  focusWorktree: 'gate:focus',
  openApproval: 'approval:open',
  pushWorktree: 'worktree:push',
  openPullRequest: 'worktree:pull-request',
  diffSummary: 'diff:summary',
  diffFile: 'diff:file',
  diffShowInFinder: 'diff:show-in-finder',
  worktreeFiles: 'worktree:files',
  artifactsList: 'artifacts:list',
  artifactsRead: 'artifacts:read',
  artifactsRender: 'artifacts:render',
  progressList: 'progress:list',
  progressAdd: 'progress:add',
  createChat: 'chat:create',
  createCodexChat: 'codex:create',
  chatItems: 'chat:items',
  chatDelivery: 'chat:delivery',
  chatSend: 'chat:send',
  chatStop: 'chat:stop',
  chatSetModel: 'chat:set-model',
  chatSetEffort: 'chat:set-effort',
  chatPermission: 'chat:permission',
  chatAnswer: 'chat:answer',
  chatQueued: 'chat:queued',
  pastChats: 'chat:past',
  openPastChat: 'chat:open-past',
  updateView: 'update:view',
  updateCheck: 'update:check',
  updateInstall: 'update:install',
  dismissInstallFailure: 'update:dismiss-install-failure',
} as const;

export const SEND_CHANNELS = {
  sessionInput: 'session:input',
  sessionResize: 'session:resize',
} as const;

export const EVENT_CHANNELS = {
  sessionData: 'session:data',
  sessionState: 'session:state',
  appChanged: 'app:changed',
  gateChanged: 'gate:changed',
  menuCommand: 'menu:command',
  noticeBanner: 'notice:banner',
  noticeFocus: 'notice:focus',
  chatItem: 'chat:item',
  chatDeliveryChanged: 'chat:delivery-changed',
  updateChanged: 'update:changed',
  progressChanged: 'progress:changed',
} as const;

export type InvokeChannel = (typeof INVOKE_CHANNELS)[keyof typeof INVOKE_CHANNELS];
export type SendChannel = (typeof SEND_CHANNELS)[keyof typeof SEND_CHANNELS];
export type EventChannel = (typeof EVENT_CHANNELS)[keyof typeof EVENT_CHANNELS];

export const MAX_INPUT_CHARS = 64 * 1024;
export const MAX_TERMINAL_DIMENSION = 1000;

export function isTerminalDimension(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_TERMINAL_DIMENSION;
}

export const DATA_DIR_NAMES = ['KEEL_DATA_DIR', 'KEEL_OVERLAY_DIR', 'CLAUDE_CONFIG_DIR'] as const;
export type DataDirName = (typeof DATA_DIR_NAMES)[number];
export type DataDirValues = Partial<Record<DataDirName, string>>;

export interface DataDirUse {
  name: DataDirName;
  used: string | null;
  dropped: string | null;
}

export type LoginShellView =
  | { status: 'read'; shell: string; startupFiles: 'login and interactive' | 'login only'; values: DataDirValues }
  | { status: 'failed'; shell: string; error: string };

export type LoginShellState = LoginShellView | { status: 'reading' };

export interface BinaryView {
  name: 'claude' | 'keel' | 'node';
  path: string | null;
  searched: string[];
}

export interface WorktreeView {
  id: string;
  path: string;
  branch: string | null;
  head: string | null;
  unlisted?: true;
  folderGone?: true;
  containedIn?: string;
}

export interface ProjectView {
  id: string;
  name: string;
  root: string;
  problem: string | null;
  worktrees: WorktreeView[];
}

export type SettingsFinding =
  | { kind: 'forbidden_env'; file: string; variable: string }
  | { kind: 'plugin_dirs_unconfirmed'; file: string; value: string }
  | { kind: 'credential_helper_forbidden'; file: string; key: string }
  | { kind: 'credential_helper_unconfirmed'; file: string; key: string }
  | { kind: 'unreadable'; file: string; detail: string }
  | { kind: 'keel_plugin_disabled'; file: string }
  | { kind: 'hooks_disabled'; file: string };

export type GateKind = 'gated' | 'ungated' | 'unknown';

export type StartRefusal =
  | { kind: 'settings'; finding: SettingsFinding }
  | { kind: 'dev_build'; gate: Exclude<GateKind, 'ungated'>; detail: string }
  | { kind: 'keel_missing'; cause: KeelAbsenceCause; causeDetail: string; reason: KeelLessReason; detail: string };

export type KeelLessReason = 'listed' | 'origin_unknown' | 'registry_broken';

export type KeelAbsenceCause = 'not_installed' | 'link_drift' | 'project_disabled' | 'hooks_disabled';

export function shellIsBusy(state: SessionState): boolean {
  return 'busy' in state;
}

export type SessionState =
  | { phase: 'starting' }
  | { phase: 'working' }
  | { phase: 'open'; busy?: true }
  | { phase: 'waiting'; estimated: boolean }
  | { phase: 'ended'; exitCode: number }
  | { phase: 'error'; message: string }
  | { phase: 'refused'; refusal: StartRefusal }
  | { phase: 'stopped'; finding: SettingsFinding };

export type SessionPhase = SessionState['phase'];

export type PullRequestResult = { ok: true; url: string } | { ok: false; error: string };

export type PushWorktreeResult = { ok: true; branch: string; commit: string } | { ok: false; error: string };

export const PAST_CHAT_UNTITLED = '(no title)';

export interface PastChat {
  sessionId: string;
  title: string;
  lastModified: number;
}

export type PastChatList = { kind: 'read'; chats: PastChat[] } | { kind: 'off' } | { kind: 'failed'; error: string };

export type SessionKind = 'terminal' | 'chat' | 'shell' | 'codex';

export type RestorableSessionKind = 'terminal' | 'chat';
export type OpenTabKind = RestorableSessionKind | 'codex';

export type PtySessionKind = 'terminal' | 'shell';

export type TranscriptSessionKind = 'chat' | 'codex';

export function isTranscriptKind(kind: SessionKind): kind is TranscriptSessionKind {
  return kind === 'chat' || kind === 'codex';
}

export function isPtySessionKind(value: unknown): value is PtySessionKind {
  return value === 'terminal' || value === 'shell';
}

export interface SessionView {
  id: string;
  worktreeId: string;
  kind: SessionKind;
  label: string;
  state: SessionState;
  auth?: ChatAuth;
  controls?: ChatControls;
  usage?: ChatUsage;
  resumable?: boolean;
}

export interface DataDirChange {
  name: DataDirName;
  previous: string | null;
  current: string | null;
}

export interface FirstLaunchView {
  storage?: 'saving' | 'temporary' | 'ready';
  recheck?: boolean;
  dataDirsConfirmed: boolean;
  dataDirChanges: DataDirChange[];
}

export interface PluginDirsView {
  pending: { file: string; value: string } | null;
}

export interface CredentialHelperView {
  pending: { file: string; key: string; digestPrefix: string } | null;
}

export interface ClaudeChoiceView {
  saved: string | null;
  atStart: string | null;
}

export type ChooseClaudeResult = { status: 'chosen'; path: string } | { status: 'cancelled' } | { status: 'refused'; reason: string };
export type ClearClaudeChoiceResult = { status: 'cleared' } | { status: 'refused'; reason: string };

export interface AppSnapshot {
  isPackaged: boolean;
  firstLaunch: FirstLaunchView;
  pluginDirs: PluginDirsView;
  credentialHelpers: CredentialHelperView;
  loginShell: LoginShellState;
  dataDirs: DataDirUse[];
  binaries: BinaryView[];
  claudeChoice: ClaudeChoiceView;
  projects: ProjectView[];
  sessions: SessionView[];
  sessionCap: number;
  paneWidths: StoredPaneWidths;
  diffDrawerHeight: number | null;
  preferences: Preferences;
  keelSetup: KeelSetupView;
  lastSelection: LastSelection;
  collapsedProjects: string[];
  archivedWorktrees: string[];
}

export type LastSelection = { kind: 'starting' } | { kind: 'none' } | { kind: 'restored'; worktreeId: string; sessionId: string | null };

export interface ProcessMemory {
  pid: number;
  label: string;
  mb: number;
}

export type AgentMemory = { kind: 'read'; mb: number; processes: ProcessMemory[] } | { kind: 'unread'; error: string };

export type MemoryLevel = 'normal' | 'warning' | 'over';

export interface AppMetrics {
  totalMb: number;
  budgetMb: number;
  level: MemoryLevel;
  app: ProcessMemory[];
  agents: AgentMemory;
}

export const BARE_REPOSITORY_ERROR = 'This is a bare repository. binnacle needs a folder with checked-out files: add one of its worktree folders, or make one with git worktree add.';

export type AddProjectError = 'Not a git repository' | typeof BARE_REPOSITORY_ERROR | 'Already added' | 'Cancelled' | 'Git failed';

export type AddProjectResult = { ok: true; project: ProjectView } | { ok: false; error: AddProjectError; detail?: string; projectId?: string; worktreeId?: string };

export type CreateSessionResult = { ok: true; session: SessionView } | { ok: false; error: string };

export type BaseBranches = { ok: true; source: BaseSource; bases: string[]; notListed: number } | { ok: false; error: string };

export type BaseBranchList = (Extract<BaseBranches, { ok: true }> & { preferred: string | null; fetchFailed: string | null; included: IncludePlan | null }) | Extract<BaseBranches, { ok: false }>;

export type CreateWorktreeResult = { ok: true; path: string } | { ok: false; error: string };

export interface IgnoredFilesSeen {
  count: number;
  paths: string[];
  countCut: boolean;
  token: string;
}

export interface StoppingSession {
  id: string;
  label: string;
}

export type WorktreeRemovalPlan =
  | { ok: true; folderGone: boolean; changedFiles: number; changedPaths: string[]; runningSessions: StoppingSession[]; ignored: IgnoredFilesSeen | null }
  | { ok: false; error: string };

export type SetWorktreeArchivedResult = { ok: true } | { ok: false; error: string };
export type CloseHold = { kind: 'running'; name: string | null; background: number } | { kind: 'background'; name: string | null; count: number; stopped: number } | { kind: 'unknown' };
export type CloseSessionResult = { closed: true } | { closed: false; hold: CloseHold };
export const SESSION_CLOSED: CloseSessionResult = { closed: true };

export type RemoveWorktreeResult = { ok: true } | { ok: false; error: string; changedFiles?: number; ignoredChanged?: true };

export type WorktreeTitles = Record<string, string>;

export const WORKTREE_OPENERS = ['terminal', 'finder', 'editor'] as const;
export type WorktreeOpener = (typeof WORKTREE_OPENERS)[number];
export const WORKTREE_OPENER_LABELS: Record<Exclude<WorktreeOpener, 'editor'>, string> = { terminal: 'Open in Terminal', finder: 'Show in Finder' };

export function worktreeOpenerLinks(editor: EditorChoice): Array<{ opener: WorktreeOpener; label: string }> {
  const fixed = WORKTREE_OPENERS.filter((opener) => opener !== 'editor').map((opener) => ({ opener, label: WORKTREE_OPENER_LABELS[opener] }));
  return editor === 'none' ? fixed : [...fixed, { opener: 'editor', label: `Open in ${editorLabel(editor)}` }];
}

export function isWorktreeOpener(value: unknown): value is WorktreeOpener {
  return typeof value === 'string' && (WORKTREE_OPENERS as readonly string[]).includes(value);
}

export type OpenWorktreeResult = { ok: true } | { ok: false; error: string };

export type OpenApprovalResult = { ok: true } | { ok: false; error: string };

export interface BinnacleApi {
  snapshot(): Promise<AppSnapshot>;
  metrics(): Promise<AppMetrics>;
  addProject(): Promise<AddProjectResult>;
  createSession(worktreeId: string, cols: number, rows: number, kind?: PtySessionKind): Promise<CreateSessionResult>;
  closeSession(sessionId: string, confirmed: boolean): Promise<CloseSessionResult>;
  sessionHold(sessionId: string): Promise<CloseHold | null>;
  resumeSession(sessionId: string, cols: number, rows: number): Promise<CreateSessionResult>;
  removeProject(projectId: string): Promise<void>;
  listBases(projectId: string): Promise<BaseBranchList>;
  createWorktree(projectId: string, base: string, branch: string): Promise<CreateWorktreeResult>;
  removalPlan(worktreeId: string): Promise<WorktreeRemovalPlan>;
  removeWorktree(worktreeId: string, ignoredToken: string | null): Promise<RemoveWorktreeResult>;
  worktreeTitles(): Promise<WorktreeTitles>;
  openWorktree(worktreeId: string, opener: WorktreeOpener): Promise<OpenWorktreeResult>;
  confirmDataDirs(): Promise<void>;
  chooseClaude(): Promise<ChooseClaudeResult>;
  clearClaudeChoice(): Promise<ClearClaudeChoiceResult>;
  checkClaude(): Promise<boolean>;
  confirmPluginDirs(): Promise<boolean>;
  confirmCredentialHelper(key: string): Promise<boolean>;
  setPaneWidth(side: PaneSide, px: number | null): Promise<boolean>;
  setDiffDrawerHeight(px: number | null): Promise<boolean>;
  setPreferences(patch: PreferencesPatch): Promise<boolean>;
  setSelection(worktreeId: string, sessionId: string | null): Promise<boolean>;
  setProjectCollapsed(projectId: string, collapsed: boolean): Promise<boolean>;
  setWorktreeArchived(worktreeId: string, archived: boolean): Promise<SetWorktreeArchivedResult>;
  checkKeel(): Promise<KeelSetupView>;
  installKeel(): Promise<KeelInstallResult>;
  updateKeel(): Promise<KeelInstallResult>;
  copyKeelCommands(): Promise<boolean>;
  dismissKeelSetup(): Promise<void>;
  quit(): void;
  reloadWindow(): void;
  gateSnapshot(): Promise<GateSnapshot>;
  focusWorktree(worktreeId: string): Promise<void>;
  openApproval(chainId: string): Promise<OpenApprovalResult>;
  pushWorktree(worktreeId: string): Promise<PushWorktreeResult>;
  openPullRequest(worktreeId: string): Promise<PullRequestResult>;
  diffSummary(worktreeId: string): Promise<DiffSummary>;
  diffFile(worktreeId: string, path: string, change: FileChange, full: boolean): Promise<FileDiff>;
  diffShowInFinder(worktreeId: string, path: string): Promise<ShowInFinderResult>;
  worktreeFiles(worktreeId: string): Promise<WorktreeFiles>;
  artifactsList(worktreeId: string, filter: string): Promise<ArtifactList>;
  artifactsRead(worktreeId: string, artifactId: string): Promise<ArtifactContent>;
  artifactsRender(worktreeId: string, artifactId: string, width: number): Promise<ArtifactPicture>;
  progressList(worktreeId: string): Promise<ProgressList>;
  progressAdd(worktreeId: string, text: string): Promise<ProgressAddResult>;
  createChat(worktreeId: string): Promise<CreateSessionResult>;
  createCodexChat(worktreeId: string): Promise<CreateSessionResult>;
  chatItems(sessionId: string): Promise<ChatItem[]>;
  chatDelivery(sessionId: string): Promise<SessionDelivery>;
  chatSend(sessionId: string, text: string, images: ChatImage[]): Promise<boolean>;
  chatStop(sessionId: string): Promise<void>;
  chatSetModel(sessionId: string, model: string | null): Promise<boolean>;
  chatSetEffort(sessionId: string, effort: EffortLevel | null): Promise<boolean>;
  chatPermission(sessionId: string, itemId: string, choice: PermissionChoice): Promise<boolean>;
  chatAnswer(sessionId: string, itemId: string, answers: string[]): Promise<boolean>;
  chatQueued(sessionId: string, itemId: string, choice: QueuedChoice): Promise<boolean>;
  pastChats(worktreeId: string): Promise<PastChatList>;
  openPastChat(worktreeId: string, sessionId: string): Promise<CreateSessionResult>;
  updateView(): Promise<UpdateView>;
  updateCheck(): Promise<void>;
  updateInstall(): Promise<boolean>;
  dismissInstallFailure(): Promise<void>;
  onUpdateChanged(listener: (view: UpdateView) => void): () => void;
  onChatItem(listener: (sessionId: string, item: ChatItem) => void): () => void;
  onChatDelivery(listener: (sessionId: string, delivery: SessionDelivery) => void): () => void;
  sendInput(sessionId: string, data: string): void;
  resize(sessionId: string, cols: number, rows: number): void;
  onSessionData(listener: (sessionId: string, data: string) => void): () => void;
  onSessionState(listener: (sessionId: string, state: SessionState) => void): () => void;
  onAppChanged(listener: () => void): () => void;
  onGateChanged(listener: () => void): () => void;
  onProgressChanged(listener: (worktreeId: string) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  onNoticeBanner(listener: (notice: Notice) => void): () => void;
  onNoticeFocus(listener: (target: NoticeTarget) => void): () => void;
}
