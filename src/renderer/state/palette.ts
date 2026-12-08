import type { ProjectView, SessionView } from '../../shared/ipc.ts';
import { MENU_ITEMS, shortcutText, type MenuCommand, type NamedMenuCommand } from '../../shared/menu.ts';
import { singleLine } from '../../shared/singleLine.ts';

export const PALETTE_ROWS = 12;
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
  hint: string;
  action: PaletteAction;
}

const PALETTE_COMMANDS: readonly NamedMenuCommand[] = ['new-session', 'new-chat', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal', 'previous-worktree', 'next-worktree', 'open-preferences', 'open-keel-setup'];

export function paletteEntries(projects: readonly ProjectView[], sessions: readonly SessionView[]): PaletteEntry[] {
  const commands = PALETTE_COMMANDS.map((command): PaletteEntry => ({ id: `menu:${command}`, label: MENU_ITEMS[command].label, hint: shortcutText(MENU_ITEMS[command].accelerator), action: { kind: 'menu', command } }));
  const worktreeNames = new Map<string, string>();
  for (const project of projects) for (const worktree of project.worktrees) worktreeNames.set(worktree.id, `${project.name} / ${worktree.branch ?? baseName(worktree.path)}`);
  const worktrees = [...worktreeNames].map(([worktreeId, name]): PaletteEntry => ({ id: `worktree:${worktreeId}`, label: shown(`Go to worktree: ${name}`), hint: '', action: { kind: 'worktree', worktreeId } }));
  const tabs = sessions.flatMap((session): PaletteEntry[] => {
    const worktreeName = worktreeNames.get(session.worktreeId);
    if (worktreeName === undefined) return [];
    return [{ id: `session:${session.id}`, label: shown(`Go to tab: ${session.label} in ${worktreeName}`), hint: '', action: { kind: 'session', worktreeId: session.worktreeId, sessionId: session.id } }];
  });
  const newWorktrees = projects.filter((project) => project.problem === null).map((project): PaletteEntry => ({ id: `new-worktree:${project.id}`, label: shown(`New Worktree in ${project.name}…`), hint: '', action: { kind: 'new-worktree', projectId: project.id } }));
  return [...commands, { id: 'add-project', label: 'Add Project…', hint: '', action: { kind: 'add-project' } }, ...newWorktrees, ...worktrees, ...tabs];
}

export function matchingEntries(entries: readonly PaletteEntry[], query: string, limit: number = PALETTE_ROWS): PaletteEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => words.every((word) => entry.label.toLowerCase().includes(word))).slice(0, limit);
}

export function steppedIndex(current: number, count: number, step: 1 | -1): number {
  return count === 0 ? 0 : (current + step + count) % count;
}

function shown(label: string): string {
  return singleLine(label, MAX_LABEL_CHARS);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
