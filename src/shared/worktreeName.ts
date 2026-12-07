import type { WorktreeView } from './ipc.ts';

export function worktreeName(worktree: Pick<WorktreeView, 'branch' | 'head'>): string {
  if (worktree.branch) return worktree.branch;
  return worktree.head ? `detached ${worktree.head.slice(0, 8)}` : 'detached';
}
