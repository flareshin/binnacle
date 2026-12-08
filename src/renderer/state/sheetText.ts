const WORKTREE_ACTION_LABELS = {
  create: { idle: 'Create', busy: 'Creating…' },
  remove: { idle: 'Remove worktree', busy: 'Removing…' },
} as const;

export function worktreeActionLabel(action: keyof typeof WORKTREE_ACTION_LABELS, busy: boolean): string {
  const labels = WORKTREE_ACTION_LABELS[action];
  return busy ? labels.busy : labels.idle;
}

export function worktreeRemovalText(branch: string | null): string {
  return branch ? `The folder is removed; the branch ${branch} stays.` : 'The folder is removed. No branch is checked out in it.';
}
