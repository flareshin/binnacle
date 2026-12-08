import type { ProjectView, SessionView } from '../../shared/ipc.ts';
import { MENU_ITEMS, shortcutText, type MenuCommand, type NamedMenuCommand } from '../../shared/menu.ts';
import { singleLine } from '../../shared/singleLine.ts';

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

const PALETTE_COMMANDS: readonly NamedMenuCommand[] = ['new-session', 'new-chat', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal', 'previous-worktree', 'next-worktree', 'open-preferences', 'open-keel-setup'];

export function paletteEntries(projects: readonly ProjectView[], sessions: readonly SessionView[]): PaletteEntry[] {
  const commands = PALETTE_COMMANDS.map((command): PaletteEntry => ({ ...textEntry(MENU_ITEMS[command].label), id: `menu:${command}`, hint: shortcutText(MENU_ITEMS[command].accelerator), action: { kind: 'menu', command } }));
  const worktreeNames = new Map<string, string>();
  for (const project of projects) for (const worktree of project.worktrees) worktreeNames.set(worktree.id, `${project.name} / ${worktree.branch ?? baseName(worktree.path)}`);
  const worktreePaths = new Map(projects.flatMap((project) => project.worktrees.map((worktree) => [worktree.id, worktree.path] as const)));
  const worktrees = [...worktreeNames].map(([worktreeId, name]): PaletteEntry => ({ ...textEntry(`Go to worktree: ${name}`, worktreePaths.get(worktreeId)), id: `worktree:${worktreeId}`, hint: '', action: { kind: 'worktree', worktreeId } }));
  const tabs = sessions.flatMap((session): PaletteEntry[] => {
    const worktreeName = worktreeNames.get(session.worktreeId);
    if (worktreeName === undefined) return [];
    return [{ ...textEntry(`Go to tab: ${session.label} in ${worktreeName}`), id: `session:${session.id}`, hint: '', action: { kind: 'session', worktreeId: session.worktreeId, sessionId: session.id } }];
  });
  const newWorktrees = projects.filter((project) => project.problem === null).map((project): PaletteEntry => ({ ...textEntry(`New Worktree in ${project.name}…`), id: `new-worktree:${project.id}`, hint: '', action: { kind: 'new-worktree', projectId: project.id } }));
  return [...commands, { ...textEntry('Add Project…'), id: 'add-project', hint: '', action: { kind: 'add-project' } }, ...newWorktrees, ...worktrees, ...tabs];
}

export function matchingEntries(entries: readonly PaletteEntry[], query: string): PaletteEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => words.every((word) => entry.searchText.includes(word)));
}

export function steppedIndex(current: number, count: number, step: 1 | -1): number {
  return count === 0 ? 0 : (current + step + count) % count;
}

function textEntry(text: string, path?: string): Pick<PaletteEntry, 'label' | 'searchText'> {
  const searched = path === undefined ? text : `${text} ${path}`;
  return { label: singleLine(text, MAX_LABEL_CHARS), searchText: singleLine(searched).toLowerCase() };
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
