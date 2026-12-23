import type { ProjectView, SessionView } from '../../shared/ipc.ts';
import { findEnabled, MENU_ITEMS, shortcutText, type MenuCommand, type NamedMenuCommand } from '../../shared/menu.ts';
import { singleLine } from '../../shared/singleLine.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { withStatusMarksEscaped } from '../../shared/statusMarks.ts';
import { needText, type SessionNeedingYou } from './attention.ts';
import { NO_OVERLAYS, overlayOpen, tabCommandRuns, type OpenOverlays } from './tabCommands.ts';
import { ARCHIVED_ROW_TEXT, isArchivedWorktree, NO_ARCHIVED_PATHS, ownedWorktree, worktreeRowActions } from './viewModel.ts';

const MAX_LABEL_CHARS = 120;

export const TASK_COMMANDS = {
  progress: 'Show Progress',
  handoff: 'Hand off…',
  resume: 'Continue from note…',
  review: 'Review changes…',
  compare: 'Compare reviews…',
} as const;

export type TaskCommand = keyof typeof TASK_COMMANDS;

const TASK_SEARCH_WORDS: Partial<Record<TaskCommand, string>> = { handoff: 'add progress note' };

export function taskSheetTitle(command: TaskCommand): string {
  return TASK_COMMANDS[command].replace('…', '');
}

export type PaletteAction =
  | { kind: 'task'; command: TaskCommand; worktreeId: string }
  | { kind: 'menu'; command: MenuCommand }
  | { kind: 'add-project' }
  | { kind: 'new-worktree'; projectId: string }
  | { kind: 'worktree'; worktreeId: string }
  | { kind: 'session'; worktreeId: string; sessionId: string }
  | { kind: 'archive-worktree'; worktreeId: string; archived: boolean };

export interface PaletteEntry {
  id: string;
  verb?: string;
  label: string;
  searchText: string;
  hint: string;
  sessionKind?: SessionView['kind'];
  action: PaletteAction;
}

const PALETTE_COMMANDS: readonly NamedMenuCommand[] = ['new-session', 'new-chat', 'new-shell', 'new-codex-chat', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal', 'previous-tab', 'next-tab', 'previous-worktree', 'next-worktree', 'next-session-needing-you', 'show-overview', 'open-preferences', 'open-keel-setup'];

export function paletteEntries(projects: readonly ProjectView[], sessions: readonly SessionView[], archivedPaths: readonly string[] = NO_ARCHIVED_PATHS, overlays: OpenOverlays = NO_OVERLAYS, notReady: readonly NamedMenuCommand[] = ALL_READY, selectedWorktreeId: string | null = null): PaletteEntry[] {
  const shownTabCount = selectedWorktreeId === null ? null : sessions.filter((session) => session.worktreeId === selectedWorktreeId).length;
  const commands = PALETTE_COMMANDS.filter((command) => tabCommandRuns(command, overlays, true) && !opensNoSheetNow(command, overlays) && !notReady.includes(command) && (command !== 'find-in-chat' || findEnabled(shownTabCount)) && (!TAB_STEPS.includes(command) || anotherTabToShow(shownTabCount))).map((command): PaletteEntry => ({ ...textEntry(MENU_ITEMS[command].label), id: `menu:${command}`, hint: shortcutText(MENU_ITEMS[command].accelerator), action: { kind: 'menu', command } }));
  if (overlayOpen(overlays, true)) return commands;
  const worktreeNames = worktreeNamesOf(projects);
  const worktreePaths = new Map(projects.flatMap((project) => project.worktrees.map((worktree) => [worktree.id, worktree.path] as const)));
  const archivedIds = new Set(projects.flatMap((project) => project.worktrees.filter((worktree) => isArchivedWorktree(worktree, project.root, archivedPaths)).map((worktree) => worktree.id)));
  const worktrees = [...worktreeNames].map(([worktreeId, name]): PaletteEntry => ({ ...destinationEntry('Go to worktree: ', `${name}${archivedIds.has(worktreeId) ? `, ${ARCHIVED_ROW_TEXT}` : ''}`, worktreePaths.get(worktreeId)), id: `worktree:${worktreeId}`, hint: '', action: { kind: 'worktree', worktreeId } }));
  const tabs = sessions.flatMap((session): PaletteEntry[] => {
    const worktreeName = worktreeNames.get(session.worktreeId);
    if (worktreeName === undefined) return [];
    return [{ ...destinationEntry('Go to tab: ', `${session.label} in ${worktreeName}`), id: `session:${session.id}`, hint: '', sessionKind: session.kind, action: { kind: 'session', worktreeId: session.worktreeId, sessionId: session.id } }];
  });
  const newWorktrees = projects.filter((project) => project.problem === null).map((project): PaletteEntry => ({ ...textEntry(`New Worktree in ${project.name}…`), id: `new-worktree:${project.id}`, hint: '', action: { kind: 'new-worktree', projectId: project.id } }));
  return [...commands, { ...textEntry('Add Project…'), id: 'add-project', hint: '', action: { kind: 'add-project' } }, ...newWorktrees, ...selectedWorktreeEntries(projects, sessions, archivedPaths, selectedWorktreeId), ...worktrees, ...tabs];
}

function selectedWorktreeEntries(projects: readonly ProjectView[], sessions: readonly SessionView[], archivedPaths: readonly string[], selectedWorktreeId: string | null): PaletteEntry[] {
  const owned = ownedWorktree(projects, selectedWorktreeId);
  if (owned === undefined) return [];
  const { project, worktree } = owned;
  const name = worktreeNameInProject(project, worktree);
  const tabCount = sessions.filter((session) => session.worktreeId === worktree.id).length;
  const actions = worktreeRowActions(worktree.path === project.root, worktree.unlisted === true, isArchivedWorktree(worktree, project.root, archivedPaths), tabCount);
  const available: TaskCommand[] = worktree.folderGone ? ['progress'] : Object.keys(TASK_COMMANDS) as TaskCommand[];
  const offered = available.map((command): PaletteEntry => ({
    ...textEntry(TASK_COMMANDS[command], TASK_SEARCH_WORDS[command]),
    id: 'task:' + command,
    hint: '',
    action: { kind: 'task', command, worktreeId: worktree.id },
  }));
  if (actions.archive) offered.push({ ...textEntry(`Archive Worktree: ${name}`, worktree.path), id: `archive-worktree:${worktree.id}`, hint: '', action: { kind: 'archive-worktree', worktreeId: worktree.id, archived: true } });
  if (actions.unarchive) offered.push({ ...textEntry(`Unarchive Worktree: ${name}`, worktree.path), id: `unarchive-worktree:${worktree.id}`, hint: '', action: { kind: 'archive-worktree', worktreeId: worktree.id, archived: false } });
  return offered;
}

const ALL_READY: readonly NamedMenuCommand[] = [];
const TAB_STEPS: readonly NamedMenuCommand[] = ['previous-tab', 'next-tab'];

function anotherTabToShow(shownTabCount: number | null): boolean {
  return shownTabCount === null || shownTabCount > 1;
}

export function sheetCommandsNotReady(dataDirsConfirmed: boolean, keelSetupRead: boolean): readonly NamedMenuCommand[] {
  if (!dataDirsConfirmed) return ['open-preferences', 'open-keel-setup'];
  return keelSetupRead ? ALL_READY : ['open-keel-setup'];
}

function opensNoSheetNow(command: NamedMenuCommand, overlays: OpenOverlays): boolean {
  if (command === 'open-preferences') return overlayOpen(overlays, true);
  return command === 'open-keel-setup' && (overlays.appSheet || overlays.keelSetup || overlays.dataDirs || overlays.pluginDirs || overlays.credentialHelper || overlays.overview);
}

export function needingYouEntries(projects: readonly ProjectView[], needing: readonly SessionNeedingYou[], overlays: OpenOverlays = NO_OVERLAYS): PaletteEntry[] {
  if (overlayOpen(overlays, true)) return [];
  const worktreeNames = worktreeNamesOf(projects);
  return needing.map((need): PaletteEntry => {
    const { session } = need;
    const where = worktreeNames.get(session.worktreeId) ?? '';
    const why = needText(need);
    return { ...textEntry(`${why.charAt(0).toUpperCase()}${why.slice(1)}: ${session.label} in ${where}`), id: `needs-you:${session.id}`, hint: '', sessionKind: session.kind, action: { kind: 'session', worktreeId: session.worktreeId, sessionId: session.id } };
  });
}

export type PaletteScope = 'all' | 'worktree' | 'session';

export function shownEntries(entries: readonly PaletteEntry[], needingYou: readonly PaletteEntry[], query: string, scope: PaletteScope = 'all'): PaletteEntry[] {
  if (scope !== 'all') return matchingEntries(entries.filter((entry) => entry.action.kind === scope), query);
  return queryWords(query).length === 0 ? [...needingYou, ...entries] : matchingEntries(entries, query);
}

export function matchingEntries(entries: readonly PaletteEntry[], query: string): PaletteEntry[] {
  const words = queryWords(query);
  return entries.filter((entry) => words.every((word) => entry.searchText.includes(word)));
}

function queryWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

function worktreeNamesOf(projects: readonly ProjectView[]): Map<string, string> {
  return new Map(projects.flatMap((project) => project.worktrees.map((worktree) => [worktree.id, worktreeNameInProject(project, worktree)] as const)));
}

function worktreeNameInProject(project: ProjectView, worktree: ProjectView['worktrees'][number]): string {
  return `${project.name} / ${worktree.branch ?? baseName(worktree.path)}`;
}

export function steppedIndex(current: number, count: number, step: 1 | -1): number {
  return count === 0 ? 0 : (current + step + count) % count;
}

function destinationEntry(verb: string, name: string, alsoSearched?: string): Pick<PaletteEntry, 'verb' | 'label' | 'searchText'> {
  return { verb, label: textEntry(name).label, searchText: textEntry(verb + name, alsoSearched).searchText };
}

function textEntry(text: string, alsoSearched?: string): Pick<PaletteEntry, 'label' | 'searchText'> {
  const searched = alsoSearched === undefined ? text : `${text} ${alsoSearched}`;
  return { label: singleLine(withStatusMarksEscaped(withUnseenEscaped(text)), MAX_LABEL_CHARS), searchText: singleLine(searched).toLowerCase() };
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
