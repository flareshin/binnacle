import type { WorktreeView } from './ipc.ts';
import { withStatusMarksEscaped } from './statusMarks.ts';

export function shownWorktreeName(worktree: Pick<WorktreeView, 'branch' | 'head'>): string {
  return withStatusMarksEscaped(worktreeName(worktree));
}

export function worktreeName(worktree: Pick<WorktreeView, 'branch' | 'head'>): string {
  if (worktree.branch) return worktree.branch;
  return worktree.head ? `detached ${worktree.head.slice(0, 8)}` : 'detached';
}
