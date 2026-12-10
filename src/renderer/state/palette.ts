import type { ProjectView, SessionView } from '../../shared/ipc.ts';
import { MENU_ITEMS, shortcutText, type MenuCommand, type NamedMenuCommand } from '../../shared/menu.ts';
import { singleLine } from '../../shared/singleLine.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { withStatusMarksEscaped } from '../../shared/statusMarks.ts';
import { needText, type SessionNeedingYou } from './attention.ts';
import { NO_OVERLAYS, overlayOpen, tabCommandRuns, type OpenOverlays } from './tabCommands.ts';
import { ARCHIVED_ROW_TEXT, isArchivedWorktree, NO_ARCHIVED_PATHS } from './viewModel.ts';

const MAX_LABEL_CHARS = 120;

export type PaletteAction =
  | { kind: 'menu'; command: MenuCommand }
  | { kind: 'add-project' }
  | { kind: 'new-worktree'; projectId: string }
  | { kind: 'worktree'; worktreeId: string }
  | { kind: 'session'; worktreeId: string; sessionId: string };

export interface PaletteEntry {
  id: string;
  label: string;
  searchText: string;
  hint: string;
  action: PaletteAction;
}

const PALETTE_COMMANDS: readonly NamedMenuCommand[] = ['new-session', 'new-chat', 'new-shell', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal', 'previous-worktree', 'next-worktree', 'next-session-needing-you', 'open-preferences', 'open-keel-setup'];

export function paletteEntries(projects: readonly ProjectView[], sessions: readonly SessionView[], archivedPaths: readonly string[] = NO_ARCHIVED_PATHS, overlays: OpenOverlays = NO_OVERLAYS, notReady: readonly NamedMenuCommand[] = ALL_READY): PaletteEntry[] {
  const commands = PALETTE_COMMANDS.filter((command) => tabCommandRuns(command, overlays, true) && !opensNoSheetNow(command, overlays) && !notReady.includes(command)).map((command): PaletteEntry => ({ ...textEntry(MENU_ITEMS[command].label), id: `menu:${command}`, hint: shortcutText(MENU_ITEMS[command].accelerator), action: { kind: 'menu', command } }));
  if (overlayOpen(overlays, true)) return commands;
  const worktreeNames = worktreeNamesOf(projects);
  const worktreePaths = new Map(projects.flatMap((project) => project.worktrees.map((worktree) => [worktree.id, worktree.path] as const)));
  const archivedIds = new Set(projects.flatMap((project) => project.worktrees.filter((worktree) => isArchivedWorktree(worktree, project.root, archivedPaths)).map((worktree) => worktree.id)));
  const worktrees = [...worktreeNames].map(([worktreeId, name]): PaletteEntry => ({ ...textEntry(`Go to worktree: ${name}${archivedIds.has(worktreeId) ? `, ${ARCHIVED_ROW_TEXT}` : ''}`, worktreePaths.get(worktreeId)), id: `worktree:${worktreeId}`, hint: '', action: { kind: 'worktree', worktreeId } }));
  const tabs = sessions.flatMap((session): PaletteEntry[] => {
    const worktreeName = worktreeNames.get(session.worktreeId);
    if (worktreeName === undefined) return [];
    return [{ ...textEntry(`Go to tab: ${session.label} in ${worktreeName}`), id: `session:${session.id}`, hint: '', action: { kind: 'session', worktreeId: session.worktreeId, sessionId: session.id } }];
  });
  const newWorktrees = projects.filter((project) => project.problem === null).map((project): PaletteEntry => ({ ...textEntry(`New Worktree in ${project.name}…`), id: `new-worktree:${project.id}`, hint: '', action: { kind: 'new-worktree', projectId: project.id } }));
  return [...commands, { ...textEntry('Add Project…'), id: 'add-project', hint: '', action: { kind: 'add-project' } }, ...newWorktrees, ...worktrees, ...tabs];
}

const ALL_READY: readonly NamedMenuCommand[] = [];

export function sheetCommandsNotReady(dataDirsConfirmed: boolean, keelSetupRead: boolean): readonly NamedMenuCommand[] {
  if (!dataDirsConfirmed) return ['open-preferences', 'open-keel-setup'];
  return keelSetupRead ? ALL_READY : ['open-keel-setup'];
}

function opensNoSheetNow(command: NamedMenuCommand, overlays: OpenOverlays): boolean {
  if (command === 'open-preferences') return overlayOpen(overlays, true);
  return command === 'open-keel-setup' && (overlays.appSheet || overlays.keelSetup || overlays.dataDirs || overlays.pluginDirs || overlays.credentialHelper);
}

export function needingYouEntries(projects: readonly ProjectView[], needing: readonly SessionNeedingYou[], overlays: OpenOverlays = NO_OVERLAYS): PaletteEntry[] {
  if (overlayOpen(overlays, true)) return [];
  const worktreeNames = worktreeNamesOf(projects);
  return needing.map((need): PaletteEntry => {
    const { session } = need;
    const where = worktreeNames.get(session.worktreeId) ?? '';
    const why = needText(need);
    return { ...textEntry(`${why.charAt(0).toUpperCase()}${why.slice(1)}: ${session.label} in ${where}`), id: `needs-you:${session.id}`, hint: '', action: { kind: 'session', worktreeId: session.worktreeId, sessionId: session.id } };
  });
}

export function shownEntries(entries: readonly PaletteEntry[], needingYou: readonly PaletteEntry[], query: string): PaletteEntry[] {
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
  return new Map(projects.flatMap((project) => project.worktrees.map((worktree) => [worktree.id, `${project.name} / ${worktree.branch ?? baseName(worktree.path)}`] as const)));
}

export function steppedIndex(current: number, count: number, step: 1 | -1): number {
  return count === 0 ? 0 : (current + step + count) % count;
}

function textEntry(text: string, path?: string): Pick<PaletteEntry, 'label' | 'searchText'> {
  const searched = path === undefined ? text : `${text} ${path}`;
  return { label: singleLine(withStatusMarksEscaped(withUnseenEscaped(text)), MAX_LABEL_CHARS), searchText: singleLine(searched).toLowerCase() };
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
