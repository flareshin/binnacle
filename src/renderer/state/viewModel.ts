import type { ChatAuth } from '../../shared/auth.ts';
import type { ChatItemKind } from '../../shared/chat.ts';
import { shellIsBusy, type ProjectView, type SessionState, type SessionView, type SettingsFinding, type StartRefusal, type WorktreeView } from '../../shared/ipc.ts';
import type {
  DataDirEntry,
  GateBadge,
  TrustTier,
} from '../../shared/types.ts';
import { ENDED_MARK, FAILED_MARK, OPEN_SHELL_MARK, WAITING_MARK, WORKING_MARK } from '../../shared/statusMarks.ts';
import { FOLDER_GONE_TEXT, UNLISTED_WORKTREE_NOTE, worktreeRemovable } from '../../shared/worktreeFolder.ts';
import { shownWorktreeName } from '../../shared/worktreeName.ts';
import { anyUnseen, COLLAPSED_UNSEEN_TEXT, ESTIMATED_WAITING_TEXT } from './attention.ts';

export const GATE_BADGE_CODES: Record<GateBadge, string> = {
  unknown: '??',
  ungated: 'UG',
  NEEDS_FIXES: 'NF',
  'needs approval': 'NA',
  'approval recorded': 'AR',
  'auto-merge PASS*': 'AM*',
  'push-ready*': 'PR*',
  'not ready': 'NR',
  'ungated (keel not installed)': 'NK',
  'ungated (keel link drift)': 'KD',
};

export type ActivityMark = { mark: typeof WAITING_MARK; label: 'waiting for your input' }
  | { mark: typeof FAILED_MARK; label: 'a session failed' | 'a session was refused at start' }
  | { mark: typeof WORKING_MARK; label: 'working' | typeof SHELL_BUSY_ROW_TEXT }
  | { mark: ''; label: string };

export const SHELL_BUSY_TEXT = 'running a command';
export const SHELL_BUSY_ROW_TEXT = 'a Shell is running a command';

export function worktreeActivityMark(states: readonly SessionState[]): ActivityMark {
  if (states.some((state) => state.phase === 'waiting')) return { mark: WAITING_MARK, label: 'waiting for your input' };
  if (states.some((state) => state.phase === 'error' || state.phase === 'stopped')) return { mark: FAILED_MARK, label: 'a session failed' };
  if (states.some((state) => state.phase === 'refused')) return { mark: FAILED_MARK, label: 'a session was refused at start' };
  if (states.some((state) => state.phase === 'working' || state.phase === 'starting')) return { mark: WORKING_MARK, label: 'working' };
  if (states.some(shellIsBusy)) return { mark: WORKING_MARK, label: SHELL_BUSY_ROW_TEXT };
  return { mark: '', label: quietWorktreeLabel(states.filter((state) => state.phase === 'open').length) };
}

function quietWorktreeLabel(openShells: number): string {
  if (openShells === 0) return 'no session activity';
  return openShells === 1 ? '1 Shell tab open' : `${openShells} Shell tabs open`;
}

export function latestChatAuth(sessions: readonly SessionView[]): ChatAuth | null {
  return sessions.findLast((session) => session.kind === 'chat' && session.auth !== undefined)?.auth ?? null;
}

export function sessionTabMark(state: SessionState): { mark: string; label: string } {
  switch (state.phase) {
    case 'starting':
      return { mark: '', label: 'starting…' };
    case 'working':
      return { mark: WORKING_MARK, label: 'working' };
    case 'open':
      return shellIsBusy(state) ? { mark: WORKING_MARK, label: SHELL_BUSY_TEXT } : { mark: OPEN_SHELL_MARK, label: 'open' };
    case 'waiting':
      return { mark: WAITING_MARK, label: state.estimated ? ESTIMATED_WAITING_TEXT : 'waiting for input' };
    case 'ended':
      return { mark: ENDED_MARK, label: `ended (exit ${state.exitCode})` };
    case 'error':
      return { mark: FAILED_MARK, label: 'error' };
    case 'refused':
      return { mark: FAILED_MARK, label: 'refused at start' };
    case 'stopped':
      return { mark: FAILED_MARK, label: 'stopped by settings watcher' };
  }
}

export function tabPhaseClass(state: SessionState): string {
  return `phase-${shellIsBusy(state) ? 'working' : state.phase}`;
}

export function isFailedSession(state: SessionState): boolean {
  return state.phase === 'error' || state.phase === 'refused' || state.phase === 'stopped';
}

export function isLiveSession(state: SessionState): boolean {
  return state.phase === 'starting' || state.phase === 'working' || state.phase === 'waiting' || state.phase === 'open';
}

export function settingsFindingText(finding: SettingsFinding): string {
  switch (finding.kind) {
    case 'forbidden_env':
      return `${finding.variable} in ${finding.file}`;
    case 'plugin_dirs_unconfirmed':
      return `CLAUDE_CODE_PLUGIN_DIRS in ${finding.file} is not a value you confirmed`;
    case 'credential_helper_forbidden':
      return `${finding.key} in ${finding.file}: a setting that makes claude run a command, allowed only in user settings`;
    case 'credential_helper_unconfirmed':
      return `${finding.key} in ${finding.file} is not a value you confirmed`;
    case 'unreadable':
      return `${finding.file} could not be read (${finding.detail})`;
    case 'keel_plugin_disabled':
      return `enabledPlugins["keel@keel"] in ${finding.file} turns keel off for this worktree`;
    case 'hooks_disabled':
      return `disableAllHooks in ${finding.file} turns every hook off, keel's included`;
  }
}

function keelMissingTitle(refusal: Extract<StartRefusal, { kind: 'keel_missing' }>): string {
  switch (refusal.cause) {
    case 'not_installed':
      return 'keel is not installed, so this session would run without keel hooks.';
    case 'link_drift':
      return `keel's links have drifted (${refusal.causeDetail}), so keel hooks may not run. Run ~/git/keel/bin/link --check in your own terminal.`;
    case 'project_disabled':
      return `${refusal.causeDetail} turns keel@keel off, so this session would run without keel hooks.`;
    case 'hooks_disabled':
      return `disableAllHooks in ${refusal.causeDetail} turns every hook off, so this session would run without keel hooks.`;
  }
}

function keelMissingRefusalText(refusal: Extract<StartRefusal, { kind: 'keel_missing' }>): { title: string; detail: string } {
  const title = keelMissingTitle(refusal);
  switch (refusal.reason) {
    case 'listed':
      return { title, detail: `This repo (${refusal.detail}) is listed in gated-repos.tsv. Fix keel, then start the session again.` };
    case 'origin_unknown':
      return { title, detail: `gated-repos.tsv lists repos, and ${refusal.detail}, so this worktree cannot be checked against it.` };
    case 'registry_broken':
      return { title, detail: `gated-repos.tsv cannot be used (${refusal.detail}), so every repo is refused.` };
  }
}

export function refusalText(refusal: StartRefusal): { title: string; detail: string } {
  if (refusal.kind === 'dev_build') {
    const gate = refusal.gate === 'gated' ? 'a gated repo' : `a repo whose gate is unknown (${refusal.detail})`;
    return { title: 'Dev build cannot host sessions on gated repos. Use the packaged build.', detail: `This worktree is in ${gate}.` };
  }
  if (refusal.kind === 'keel_missing') return keelMissingRefusalText(refusal);
  const finding = refusal.finding;
  switch (finding.kind) {
    case 'forbidden_env':
      return { title: `A settings file sets ${finding.variable}`, detail: settingsFindingText(finding) };
    case 'plugin_dirs_unconfirmed':
      return { title: 'CLAUDE_CODE_PLUGIN_DIRS needs your confirmation', detail: settingsFindingText(finding) };
    case 'credential_helper_forbidden':
      return { title: `A project or local settings file sets ${finding.key}`, detail: settingsFindingText(finding) };
    case 'credential_helper_unconfirmed':
      return { title: `${finding.key} needs your confirmation`, detail: settingsFindingText(finding) };
    case 'unreadable':
      return { title: 'A settings file could not be read', detail: settingsFindingText(finding) };
    case 'keel_plugin_disabled':
      return { title: 'A project or local settings file turns keel off', detail: settingsFindingText(finding) };
    case 'hooks_disabled':
      return { title: 'A settings file turns every hook off', detail: settingsFindingText(finding) };
  }
}

export const START_AGAIN_TEXT = 'That value no longer waits for your confirmation. Nothing restarts by itself: Start again closes this tab and opens a new session in its place.';
const NO_RETRY_TEXT = 'No Retry and no automatic restart. After fixing the file, open a new session.';
const CONFIRM_THEN_NEW_SESSION_TEXT = 'No Retry and no automatic restart. Confirm the value in the confirmation sheet, or change the file, then open a new session.';

export function settingsNextStepText(finding: SettingsFinding): string {
  return waitsForOwnerConfirmation(finding) ? CONFIRM_THEN_NEW_SESSION_TEXT : NO_RETRY_TEXT;
}

function waitsForOwnerConfirmation(finding: SettingsFinding): boolean {
  return finding.kind === 'plugin_dirs_unconfirmed' || finding.kind === 'credential_helper_unconfirmed';
}

export type RefusalNextStep = 'confirm' | 'start-again' | 'fix-first';

export function refusalNextStep(refusal: StartRefusal, pending: PendingConfirmations): RefusalNextStep {
  if (refusalAwaitsConfirmation(refusal, pending)) return 'confirm';
  if (refusal.kind !== 'settings') return 'fix-first';
  const sameKindPending = refusal.finding.kind === 'plugin_dirs_unconfirmed' ? pending.pluginDirs : refusal.finding.kind === 'credential_helper_unconfirmed' ? pending.credentialHelper : undefined;
  return sameKindPending === null ? 'start-again' : 'fix-first';
}

export interface PendingConfirmations {
  pluginDirs: { file: string; value: string } | null;
  credentialHelper: { file: string; key: string } | null;
}

export function pendingConfirmationNote(pending: PendingConfirmations): string | null {
  const waiting = pending.pluginDirs !== null ? 'CLAUDE_CODE_PLUGIN_DIRS' : (pending.credentialHelper?.key ?? null);
  return waiting === null ? null : `A new Agent Terminal or Chat is refused until you confirm ${waiting}.`;
}

export function refusalAwaitsConfirmation(refusal: StartRefusal, pending: PendingConfirmations): boolean {
  if (refusal.kind !== 'settings') return false;
  const finding = refusal.finding;
  if (finding.kind === 'plugin_dirs_unconfirmed') return pending.pluginDirs?.file === finding.file && pending.pluginDirs.value === finding.value;
  if (finding.kind === 'credential_helper_unconfirmed') return pending.credentialHelper?.file === finding.file && pending.credentialHelper.key === finding.key;
  return false;
}

export function worktreeOnBranch(projects: readonly ProjectView[], projectId: string, branch: string): WorktreeView | null {
  return projects.find((project) => project.id === projectId)?.worktrees.find((worktree) => worktree.branch === branch) ?? null;
}

export function canCreateSession(
  runningSessions: number,
  cap: number,
  isDevBuild: boolean,
  repoIsGated: boolean,
): { allowed: true } | { allowed: false; reason: string } {
  if (isDevBuild && repoIsGated) {
    return { allowed: false, reason: 'Dev build cannot host sessions on gated repos. Use the packaged build.' };
  }
  if (runningSessions >= cap) return { allowed: false, reason: `${runningSessions}/${cap} running` };
  return { allowed: true };
}

export function newSessionRefusal(runningSessions: number, cap: number, folderGone: boolean): string | null {
  if (folderGone) return FOLDER_GONE_TEXT;
  const gate = canCreateSession(runningSessions, cap, false, false);
  return gate.allowed ? null : gate.reason;
}

export function capReachedText(cap: number): string {
  return `${cap} sessions are running, the most binnacle starts. Close a tab to start another.`;
}

export type StartError = { kind: 'cap'; text: string } | { kind: 'failed'; text: string };

export function capRefusal(runningSessions: number, cap: number): StartError | null {
  const note = shortcutRefusalNote(runningSessions, cap, false);
  return note === null ? null : { kind: 'cap', text: note };
}

export function failedStart(text: string | null): StartError | null {
  return text === null ? null : { kind: 'failed', text };
}

export function shownStartError(error: StartError | null, runningSessions: number, cap: number): string | null {
  return withoutStaleCapRefusal(error, runningSessions, cap)?.text ?? null;
}

export function withoutStaleCapRefusal(error: StartError | null, runningSessions: number, cap: number): StartError | null {
  return error?.kind === 'cap' && canCreateSession(runningSessions, cap, false, false).allowed ? null : error;
}

export function shortcutRefusalNote(runningSessions: number, cap: number, folderGone: boolean): string | null {
  if (folderGone || canCreateSession(runningSessions, cap, false, false).allowed) return null;
  return capReachedText(cap);
}

export const RESUME_TERMINAL_LABEL = 'Resume session';
export const RESTART_SHELL_LABEL = 'Start shell again';

export function terminalResumeLabel(session: Pick<SessionView, 'kind' | 'state' | 'resumable'>, folderGone: boolean): string | null {
  if (folderGone) return null;
  if (session.kind === 'shell') return session.state.phase === 'ended' ? RESTART_SHELL_LABEL : null;
  return session.resumable === true ? RESUME_TERMINAL_LABEL : null;
}

export function resumeOffered(resumable: boolean | undefined, folderGone: boolean): boolean {
  return resumable === true && !folderGone;
}

export interface GoneFolder {
  path: string;
  removable: boolean;
}

export function goneFolderOf(projects: readonly ProjectView[], worktreeId: string | null): GoneFolder | null {
  for (const project of projects) {
    const worktree = project.worktrees.find((candidate) => candidate.id === worktreeId);
    if (worktree === undefined) continue;
    if (worktree.folderGone !== true) return null;
    return { path: worktree.path, removable: worktreeRemovable(worktree.path === project.root, worktree.unlisted === true) };
  }
  return null;
}

export const COLLAPSED_WAITING_TEXT = 'a worktree in this project waits for your input';
const HOLDS_SELECTION_TEXT = 'holds the selected worktree';

export interface ProjectToggleMarks {
  waiting: boolean;
  unseen: boolean;
  selectedWorktreeName: string | null;
}

export function projectToggleLabel(name: string, { waiting, unseen, selectedWorktreeName }: ProjectToggleMarks): string {
  return [
    name,
    ...(waiting ? [COLLAPSED_WAITING_TEXT] : []),
    ...(unseen ? [COLLAPSED_UNSEEN_TEXT] : []),
    ...(selectedWorktreeName === null ? [] : [`${HOLDS_SELECTION_TEXT} ${selectedWorktreeName}`]),
  ].join(', ');
}

export function projectRailMarker(name: string): string {
  return [...name].slice(0, 2).join('');
}

export interface CollapsedProjectMarks {
  waiting: boolean;
  unseen: boolean;
  selectedWorktree: WorktreeView | null;
}

export function collapsedProjectMarks(project: ProjectView, sessions: readonly SessionView[], unseen: ReadonlySet<string>, selectedWorktreeId: string | null): CollapsedProjectMarks {
  const worktreeIds = new Set(project.worktrees.map((worktree) => worktree.id));
  const inProject = sessions.filter((session) => worktreeIds.has(session.worktreeId));
  return {
    waiting: worktreeActivityMark(inProject.map((session) => session.state)).mark === WAITING_MARK,
    unseen: anyUnseen(inProject, unseen),
    selectedWorktree: project.worktrees.find((worktree) => worktree.id === selectedWorktreeId) ?? null,
  };
}

export const ARCHIVED_ROW_TEXT = 'archived';
export const ARCHIVED_ROW_TIP = 'Archived: hidden from the sidebar only. The folder, the branch and the approval queue are untouched.';
export const NO_ARCHIVED_PATHS: readonly string[] = [];

export function archivedLineText(archived: number, hidden: number, showArchived: boolean): string {
  const shownBySelection = showArchived ? 0 : archived - hidden;
  return shownBySelection === 0 ? `${archived} archived` : `${archived} archived, ${shownBySelection} shown`;
}

export const ARCHIVED_WORKTREE_NOTE = 'This worktree is archived: the sidebar lists it only while it is selected. Starting a tab here unarchives it.';

export function selectedWorktreeNote(projects: readonly ProjectView[], selectedWorktreeId: string | null, archivedPaths: readonly string[]): string | null {
  const owned = ownedWorktree(projects, selectedWorktreeId);
  if (owned === undefined) return null;
  if (owned.worktree.unlisted) return UNLISTED_WORKTREE_NOTE;
  return isArchivedWorktree(owned.worktree, owned.project.root, archivedPaths) ? ARCHIVED_WORKTREE_NOTE : null;
}

export function isArchivedWorktree(worktree: WorktreeView, projectRoot: string, archivedPaths: readonly string[]): boolean {
  return worktree.path !== projectRoot && archivedPaths.includes(worktree.path);
}

export function ownFolderIdOfProjectWith(projects: readonly ProjectView[], worktreeId: string): string | null {
  const owner = projects.find((project) => project.worktrees.some((worktree) => worktree.id === worktreeId));
  return owner?.worktrees.find((worktree) => worktree.path === owner.root)?.id ?? null;
}

export function ownFolderIdBesideProject(projects: readonly ProjectView[], projectId: string): string | null {
  const at = projects.findIndex((project) => project.id === projectId);
  const nearestFirst = [...projects.slice(at + 1), ...projects.slice(0, Math.max(at, 0)).reverse()].filter((project) => project.id !== projectId);
  return nearestFirst.map((project) => project.worktrees.find((worktree) => worktree.path === project.root)?.id).find((id) => id !== undefined) ?? null;
}

export function withToggledId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((listed) => listed !== id) : [...ids, id];
}

export function drawnWorktreeIds(projects: readonly ProjectView[], archivedPaths: readonly string[], archivedShownProjectIds: readonly string[], selectedWorktreeId: string | null): string[] {
  return projects.flatMap((project) => drawnWorktrees(project, archivedPaths, archivedShownProjectIds.includes(project.id), selectedWorktreeId).map((worktree) => worktree.id));
}

export function archivedWorktreeCount(project: ProjectView, archivedPaths: readonly string[]): number {
  return project.worktrees.filter((worktree) => isArchivedWorktree(worktree, project.root, archivedPaths)).length;
}

export function drawnWorktrees(project: ProjectView, archivedPaths: readonly string[], showArchived: boolean, selectedWorktreeId: string | null): WorktreeView[] {
  const archived = (worktree: WorktreeView) => isArchivedWorktree(worktree, project.root, archivedPaths);
  const drawnArchived = (worktree: WorktreeView) => showArchived || worktree.id === selectedWorktreeId;
  return [...project.worktrees.filter((worktree) => !archived(worktree)), ...project.worktrees.filter((worktree) => archived(worktree) && drawnArchived(worktree))];
}

export function hiddenArchivedCount(project: ProjectView, archivedPaths: readonly string[], selectedWorktreeId: string | null): number {
  const drawnArchived = drawnWorktrees(project, archivedPaths, false, selectedWorktreeId).filter((worktree) => isArchivedWorktree(worktree, project.root, archivedPaths));
  return archivedWorktreeCount(project, archivedPaths) - drawnArchived.length;
}

export function archivedRailText(count: number): string {
  return `${count} archived worktree${count === 1 ? '' : 's'}, shown in the wide sidebar`;
}

export function worktreeActionName(projects: readonly ProjectView[], project: ProjectView, worktree: WorktreeView): string {
  const name = shownWorktreeName(worktree);
  const sharedWithAnotherProject = projects.some((other) => other.id !== project.id && other.worktrees.some((candidate) => shownWorktreeName(candidate) === name));
  return sharedWithAnotherProject ? `${name} in ${project.name}` : name;
}

export interface ArchiveError {
  worktreeId: string;
  text: string;
  tabsKey: string;
}

export interface WorktreeRowActions {
  archive: boolean;
  archiveHeldByTabs: boolean;
  unarchive: boolean;
  remove: boolean;
}

export function worktreeRowActions(isOwnFolder: boolean, unlisted: boolean, archived: boolean, tabCount: number): WorktreeRowActions {
  const ownedByGitWorktree = worktreeRemovable(isOwnFolder, unlisted);
  const archivable = ownedByGitWorktree && !archived;
  return { archive: archivable && tabCount === 0, archiveHeldByTabs: archivable && tabCount > 0, unarchive: archived, remove: ownedByGitWorktree };
}

export function archiveRefusal(worktreeId: string, text: string, sessions: readonly SessionView[]): ArchiveError {
  return { worktreeId, text, tabsKey: tabsKeyOf(sessions, worktreeId) };
}

export function shownArchiveError(error: ArchiveError | null, sessions: readonly SessionView[]): string | null {
  return withoutStaleArchiveError(error, sessions)?.text ?? null;
}

export function withoutStaleArchiveError(error: ArchiveError | null, sessions: readonly SessionView[]): ArchiveError | null {
  return error !== null && tabsKeyOf(sessions, error.worktreeId) === error.tabsKey ? error : null;
}

function tabsKeyOf(sessions: readonly SessionView[], worktreeId: string): string {
  return sessions.filter((session) => session.worktreeId === worktreeId).map((session) => session.id).join('\n');
}

export const ADD_PROJECT_FOCUS = 'add-project';

export type SidebarFocusRequest = { worktreeId: string; archived: boolean; carried?: true } | { projectId: string } | typeof ADD_PROJECT_FOCUS;

export type SidebarFocusTarget =
  | { kind: 'archived-toggle'; projectId: string }
  | { kind: 'project-toggle'; projectId: string }
  | { kind: 'worktree'; worktreeId: string }
  | { kind: 'add-project' };

export function sidebarFocusKey(target: SidebarFocusTarget): string {
  if (target.kind === 'add-project') return target.kind;
  return target.kind === 'worktree' ? `worktree:${target.worktreeId}` : `${target.kind}:${target.projectId}`;
}

export interface OwnedWorktree {
  project: ProjectView;
  worktree: WorktreeView;
}

export function ownedWorktree(projects: readonly ProjectView[], worktreeId: string | null): OwnedWorktree | undefined {
  return projects.flatMap((project) => project.worktrees.map((worktree) => ({ project, worktree }))).find((candidate) => candidate.worktree.id === worktreeId);
}

export type RemovalSheet = { kind: 'removeWorktree'; worktree: WorktreeView } | { kind: 'removeProject'; project: ProjectView };

const PROJECT_TOGGLE_KEY_PREFIX = sidebarFocusKey({ kind: 'project-toggle', projectId: '' });

export function projectIdOfFocusedRow(focusKey: string | undefined): string | null {
  return focusKey?.startsWith(PROJECT_TOGGLE_KEY_PREFIX) ? focusKey.slice(PROJECT_TOGGLE_KEY_PREFIX.length) : null;
}

export function removalSheetFor(command: 'remove-worktree' | 'remove-project', projects: readonly ProjectView[], selectedWorktreeId: string | null, focusedProjectId: string | null): RemovalSheet | null {
  const owned = ownedWorktree(projects, selectedWorktreeId);
  if (command === 'remove-project') {
    const project = projects.find((candidate) => candidate.id === focusedProjectId) ?? owned?.project;
    return project ? { kind: 'removeProject', project } : null;
  }
  if (!owned) return null;
  const { project, worktree } = owned;
  return worktreeRemovable(worktree.path === project.root, worktree.unlisted === true) ? { kind: 'removeWorktree', worktree } : null;
}

export function sidebarFocusTargets(request: SidebarFocusRequest | null, projects: readonly ProjectView[], archivedPaths: readonly string[]): SidebarFocusTarget[] | null {
  if (request === null) return null;
  if (request === ADD_PROJECT_FOCUS) return [{ kind: 'add-project' }];
  if ('projectId' in request) return projects.some((project) => project.id === request.projectId) ? [{ kind: 'project-toggle', projectId: request.projectId }] : null;
  const owned = ownedWorktree(projects, request.worktreeId);
  if (owned === undefined) return null;
  const { project, worktree } = owned;
  if (isArchivedWorktree(worktree, project.root, archivedPaths) !== request.archived) return null;
  if (!request.archived) return [{ kind: 'worktree', worktreeId: worktree.id }, { kind: 'project-toggle', projectId: project.id }];
  const ownFolderId = ownFolderIdOfProjectWith(projects, worktree.id);
  return [{ kind: 'archived-toggle', projectId: project.id }, ...(ownFolderId === null ? [] : [{ kind: 'worktree' as const, worktreeId: ownFolderId }]), { kind: 'project-toggle', projectId: project.id }];
}

export function railFocusKeys(request: SidebarFocusRequest | null, projects: readonly ProjectView[], archivedPaths: readonly string[]): string[] | null {
  if (request === null) return null;
  const addProject = sidebarFocusKey({ kind: 'add-project' });
  if (request === ADD_PROJECT_FOCUS) return [addProject];
  const sidebarKeys = (sidebarFocusTargets(request, projects, archivedPaths) ?? []).map(sidebarFocusKey);
  if ('projectId' in request) return [...sidebarKeys, addProject];
  if (archiveChangeNotShownYet(request.worktreeId, request.archived, projects, archivedPaths)) return null;
  return [...new Set([sidebarFocusKey({ kind: 'worktree', worktreeId: request.worktreeId }), ...sidebarKeys, addProject])];
}

function archiveChangeNotShownYet(worktreeId: string, archived: boolean, projects: readonly ProjectView[], archivedPaths: readonly string[]): boolean {
  return projects.some((project) => project.worktrees.some((worktree) => worktree.id === worktreeId && isArchivedWorktree(worktree, project.root, archivedPaths) !== archived));
}

export function sidebarFocusKeys(request: SidebarFocusRequest | null, projects: readonly ProjectView[], archivedPaths: readonly string[]): string[] | null {
  const keys = sidebarFocusTargets(request, projects, archivedPaths)?.map(sidebarFocusKey) ?? null;
  const carriedRow = carriedRowKey(request);
  return keys === null || carriedRow === null ? keys : [...new Set([carriedRow, ...keys])];
}

function carriedRowKey(request: SidebarFocusRequest | null): string | null {
  return typeof request === 'object' && request !== null && 'carried' in request ? sidebarFocusKey({ kind: 'worktree', worktreeId: request.worktreeId }) : null;
}

export function firstKeyedElement<Keyed extends { dataset: { focusKey?: string } }>(keys: readonly string[], elements: readonly Keyed[]): Keyed | null {
  for (const key of keys) {
    const keyed = elements.find((element) => element.dataset.focusKey === key);
    if (keyed !== undefined) return keyed;
  }
  return null;
}

export function focusFirstKeyed(container: Pick<ParentNode, 'querySelectorAll'> | null, keys: readonly string[]): void {
  firstKeyedElement(keys, [...(container?.querySelectorAll<HTMLElement>('[data-focus-key]') ?? [])])?.focus();
}

const ROW_STEPS: Record<string, (current: number, last: number) => number> = {
  ArrowDown: (current, last) => Math.min(current + 1, last),
  ArrowUp: (current) => Math.max(current - 1, 0),
  Home: () => 0,
  End: (_current, last) => last,
};

export function rowAfterKey(key: string, current: number, rowCount: number): number | null {
  const step = ROW_STEPS[key];
  if (step === undefined || current < 0 || current >= rowCount) return null;
  return step(current, rowCount - 1);
}

export interface RowKeyPress {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  target: EventTarget | null;
}

export function moveRowFocus(container: Pick<ParentNode, 'querySelectorAll'> | null, press: RowKeyPress): boolean {
  if (press.altKey || press.ctrlKey || press.metaKey || press.shiftKey) return false;
  const rows = [...(container?.querySelectorAll<HTMLElement>('[data-focus-key]') ?? [])];
  const next = rowAfterKey(press.key, rows.indexOf(press.target as HTMLElement), rows.length);
  if (next === null) return false;
  rows[next]!.focus();
  return true;
}

export function heldSidebarKey(focused: Pick<Element, 'closest'>): string | null {
  const keyed = focused.closest<HTMLElement>('[data-focus-key]');
  if (keyed !== null) return keyed.dataset.focusKey ?? null;
  return focused.closest<HTMLElement>('[data-focus-row]')?.dataset.focusRow ?? null;
}

export function carriedFocusRequest(heldKey: string | null, projects: readonly ProjectView[], selectedWorktreeId: string | null, archivedPaths: readonly string[]): SidebarFocusRequest | null {
  return requestForKey(heldKey, projects, archivedPaths) ?? selectionFocusRequest(projects, selectedWorktreeId, archivedPaths);
}

function requestForKey(key: string | null, projects: readonly ProjectView[], archivedPaths: readonly string[]): SidebarFocusRequest | null {
  if (key === sidebarFocusKey({ kind: 'add-project' })) return ADD_PROJECT_FOCUS;
  const rows = projects.flatMap((project) => project.worktrees.map((worktree) => ({ worktreeId: worktree.id, archived: isArchivedWorktree(worktree, project.root, archivedPaths) })));
  const row = rows.find((candidate) => sidebarFocusKey({ kind: 'worktree', worktreeId: candidate.worktreeId }) === key);
  if (row !== undefined) return { ...row, carried: true };
  const project = projects.find((candidate) => PROJECT_FOCUS_KINDS.some((kind) => sidebarFocusKey({ kind, projectId: candidate.id }) === key));
  return project === undefined ? null : { projectId: project.id };
}

const PROJECT_FOCUS_KINDS = ['project-toggle', 'archived-toggle'] as const;

export function selectionFocusRequest(projects: readonly ProjectView[], selectedWorktreeId: string | null, archivedPaths: readonly string[]): SidebarFocusRequest | null {
  return projects.length === 0 ? ADD_PROJECT_FOCUS : rowFocusRequest(projects, selectedWorktreeId, archivedPaths);
}

function rowFocusRequest(projects: readonly ProjectView[], worktreeId: string | null, archivedPaths: readonly string[]): { worktreeId: string; archived: boolean } | null {
  const owned = ownedWorktree(projects, worktreeId);
  if (owned === undefined) return null;
  return { worktreeId: owned.worktree.id, archived: isArchivedWorktree(owned.worktree, owned.project.root, archivedPaths) };
}

export function movedSelectionFocusRequest(targetWorktreeId: string, selectedWorktreeId: string | null, projects: readonly ProjectView[], archivedPaths: readonly string[]): SidebarFocusRequest | null {
  if (targetWorktreeId === selectedWorktreeId) return null;
  const row = rowFocusRequest(projects, targetWorktreeId, archivedPaths);
  return row === null ? null : { ...row, carried: true };
}

export function hasChangedDataDir(entries: readonly DataDirEntry[]): boolean {
  return entries.some((entry) => entry.previous !== undefined && entry.previous !== entry.current);
}

export function classifyTrustTier(field: 'approval' | 'verdict' | 'readiness' | 'deny' | 'score' | 'count'): TrustTier {
  if (field === 'approval') return 'signed';
  if (field === 'score' || field === 'count') return 'unverified';
  return 'keel_judgment';
}

export function cardHasUserActions(kind: ChatItemKind): boolean {
  return kind === 'permission' || kind === 'question';
}
