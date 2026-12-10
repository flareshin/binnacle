import type { CloseHold, ProjectView } from '../../shared/ipc.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { singleLine } from '../../shared/singleLine.ts';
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

export type CloseTabReason = CloseTabWarning | CloseHold;

export function closeTabText(label: string, reason: CloseTabReason): string {
  return `${label} ${closeTabReasonText(reason)} Closing the tab stops it.`;
}

function closeTabReasonText(reason: CloseTabReason): string {
  if (typeof reason === 'string') return CLOSE_TAB_WARNING_TEXT[reason];
  if (reason.kind === 'unknown') return 'may be running a command.';
  return reason.name === null ? 'is running a command.' : `is running ${withUnseenEscaped(reason.name)}.`;
}

export function worktreeRemovalText(branch: string | null): string {
  return branch ? `The folder is removed; the branch ${branch} stays.` : 'The folder is removed. No branch is checked out in it.';
}

const PROJECT_REMOVAL_TEXT = "It leaves binnacle's list only. The repository, its worktrees and files stay.";

export function projectRemovalText(archivedCount: number): string {
  return archivedCount > 0 ? `${PROJECT_REMOVAL_TEXT} Archive marks of its worktrees are forgotten.` : PROJECT_REMOVAL_TEXT;
}

export function goneWorktreeRemovalText(branch: string | null): string {
  const record = "The folder is not there. Removing drops git's record of this worktree";
  return branch ? `${record}; the branch ${branch} stays.` : `${record}.`;
}

export const NO_BASE_TEXT = 'No branch to start from. Create or rename a branch in the place named beside Base branch, so its name is one binnacle starts from; then open this sheet again.';

export function startingBase(listed: { bases: readonly string[]; preferred: string | null }): string {
  return listed.preferred ?? listed.bases[0] ?? '';
}

const ALREADY_ADDED_NOTE = 'It is selected now.';

const ADD_PROJECT_DETAIL_CHARS = 200;

export function addProjectErrorText(failure: { error: string; detail?: string }, selectedExisting: boolean): string {
  if (failure.detail === undefined) return failure.error;
  const located = `${failure.error}: ${singleLine(failure.detail, ADD_PROJECT_DETAIL_CHARS)}`;
  return selectedExisting ? `${located}. ${ALREADY_ADDED_NOTE}` : located;
}

export function alreadyAddedWorktreeId(projects: readonly ProjectView[], projectId: string | undefined): string | null {
  if (projectId === undefined) return null;
  return projects.find((project) => project.id === projectId)?.worktrees[0]?.id ?? null;
}
