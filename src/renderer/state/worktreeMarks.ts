import type { ProjectView, SessionView, SetWorktreeArchivedResult, WorktreeView } from '../../shared/ipc.ts';
import { worktreeRemovable } from '../../shared/worktreeFolder.ts';
import { isArchivedWorktree, worktreeActionName } from './viewModel.ts';

export type MarkPress = 'toggle' | 'range';

export const NO_MARKS: readonly string[] = [];

export const OPEN_TABS_SKIP_REASON = 'has open tabs';

export interface BulkArchivePlan {
  targets: { worktree: WorktreeView; name: string }[];
  skipped: { name: string; reason: string }[];
}

export function markableWorktreeIds(projects: readonly ProjectView[]): Set<string> {
  const ids = new Set<string>();
  for (const project of projects) {
    for (const worktree of project.worktrees) if (worktreeRemovable(worktree.path === project.root, worktree.unlisted === true)) ids.add(worktree.id);
  }
  return ids;
}

export function marksAfterPress(marks: readonly string[], press: MarkPress, worktreeId: string, anchorId: string | null, drawnIds: readonly string[], markable: ReadonlySet<string>): readonly string[] {
  if (!markable.has(worktreeId)) return marks;
  if (press === 'toggle') return marks.includes(worktreeId) ? marks.filter((id) => id !== worktreeId) : [...marks, worktreeId];
  const from = anchorId === null ? -1 : drawnIds.indexOf(anchorId);
  const to = drawnIds.indexOf(worktreeId);
  if (from === -1 || to === -1) return marks.includes(worktreeId) ? marks : [...marks, worktreeId];
  const between = drawnIds.slice(Math.min(from, to), Math.max(from, to) + 1).filter((id) => markable.has(id) && !marks.includes(id));
  return [...marks, ...between];
}

export function marksStillListed(marks: readonly string[], projects: readonly ProjectView[]): readonly string[] {
  const markable = markableWorktreeIds(projects);
  const kept = marks.filter((id) => markable.has(id));
  return kept.length === marks.length ? marks : kept;
}

export function bulkArchivePlan(projects: readonly ProjectView[], sessions: readonly SessionView[], archivedPaths: readonly string[], marks: readonly string[], archived: boolean): BulkArchivePlan {
  const plan: BulkArchivePlan = { targets: [], skipped: [] };
  for (const project of projects) {
    for (const worktree of project.worktrees) {
      if (!marks.includes(worktree.id)) continue;
      if (isArchivedWorktree(worktree, project.root, archivedPaths) === archived) continue;
      const name = worktreeActionName(projects, project, worktree);
      const hasTabs = sessions.some((session) => session.worktreeId === worktree.id);
      if (archived && hasTabs) plan.skipped.push({ name, reason: OPEN_TABS_SKIP_REASON });
      else plan.targets.push({ worktree, name });
    }
  }
  return plan;
}

export const UNFINISHED_ARCHIVE_REASON = 'binnacle could not finish this';

export interface BulkArchiveResult {
  doneIds: string[];
  note: string;
}

export async function runBulkArchive(plan: BulkArchivePlan, archived: boolean, setArchived: (worktreeId: string, archived: boolean) => Promise<SetWorktreeArchivedResult>): Promise<BulkArchiveResult> {
  const notDone = [...plan.skipped];
  const doneIds: string[] = [];
  for (const { worktree, name } of plan.targets) {
    const result = await setArchived(worktree.id, archived).catch((): SetWorktreeArchivedResult => ({ ok: false, error: UNFINISHED_ARCHIVE_REASON }));
    if (result.ok) doneIds.push(worktree.id);
    else notDone.push({ name, reason: result.error });
  }
  return { doneIds, note: bulkArchiveText(archived, doneIds.length, notDone) };
}

export function archivesSelected(plan: BulkArchivePlan, archived: boolean, selectedWorktreeId: string | null): boolean {
  return archived && plan.targets.some(({ worktree }) => worktree.id === selectedWorktreeId);
}

export function escapeClearsMarks(key: string, markedCount: number): boolean {
  return key === 'Escape' && markedCount > 0;
}

export function checkboxMarkPress(change: Event | { shiftKey?: unknown }): MarkPress {
  return 'shiftKey' in change && change.shiftKey === true ? 'range' : 'toggle';
}

export function bulkArchiveText(archived: boolean, doneCount: number, notDone: readonly { name: string; reason: string }[]): string {
  const verb = archived ? 'Archived' : 'Unarchived';
  const done = `${verb} ${doneCount} worktree${doneCount === 1 ? '' : 's'}.`;
  if (notDone.length === 0) return done;
  return `${done} Not ${verb.toLowerCase()}: ${notDone.map((entry) => `${entry.name} (${entry.reason})`).join(', ')}.`;
}

export function markedCountText(count: number): string {
  return `${count} marked`;
}
