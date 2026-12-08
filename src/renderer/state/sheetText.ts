import type { CloseTabWarning } from '../../shared/ownerAttention.ts';

const WORKTREE_ACTION_LABELS = {
  create: { idle: 'Create', busy: 'Creating…' },
  remove: { idle: 'Remove worktree', busy: 'Removing…' },
} as const;

export function worktreeActionLabel(action: keyof typeof WORKTREE_ACTION_LABELS, busy: boolean): string {
  const labels = WORKTREE_ACTION_LABELS[action];
  return busy ? labels.busy : labels.idle;
}

const CLOSE_TAB_WARNING_TEXT: Record<CloseTabWarning, string> = {
  working: 'is working.',
  awaiting_owner: 'is waiting for your answer.',
};

export function closeTabText(label: string, warning: CloseTabWarning): string {
  return `${label} ${CLOSE_TAB_WARNING_TEXT[warning]} Closing the tab stops it.`;
}

export function worktreeRemovalText(branch: string | null): string {
  return branch ? `The folder is removed; the branch ${branch} stays.` : 'The folder is removed. No branch is checked out in it.';
}

export function startingBase(listed: { bases: readonly string[]; preferred: string | null }): string {
  return listed.preferred ?? listed.bases[0] ?? '';
}
