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

export const SHELL_AT_PROMPT = { kind: 'at_prompt' } as const;
export const SHELL_ENDED = { kind: 'shell_ended' } as const;

export type CloseTabReason = CloseTabWarning | CloseHold | typeof SHELL_AT_PROMPT | typeof SHELL_ENDED;

export function closeTabReasonAfterReread(hold: CloseHold | null): CloseTabReason {
  return hold ?? SHELL_AT_PROMPT;
}

export function closeTabReasonShown(reason: CloseTabReason, shellIsOpen: boolean): CloseTabReason {
  return typeof reason === 'string' || shellIsOpen ? reason : SHELL_ENDED;
}

const STOPS_IT = 'Closing the tab stops it.';

export function closeTabText(label: string, reason: CloseTabReason): string {
  return `${label} ${closeTabReasonText(reason)}`;
}

function closeTabReasonText(reason: CloseTabReason): string {
  if (typeof reason === 'string') return `${CLOSE_TAB_WARNING_TEXT[reason]} ${STOPS_IT}`;
  if (reason.kind === 'at_prompt') return 'is at its prompt now. Nothing is running in it.';
  if (reason.kind === 'shell_ended') return 'has ended. Nothing is running in it.';
  const hold = shellHoldText(reason);
  return `${hold.says}. ${hold.closing}`;
}

export function stoppingSessionText(label: string, hold: CloseHold | null): string {
  return hold === null ? label : `${label} ${shellHoldText(hold).says}`;
}

interface ShellHoldText {
  says: string;
  closing: string;
}

function shellHoldText(hold: CloseHold): ShellHoldText {
  if (hold.kind === 'unknown') return { says: 'may be running a command', closing: STOPS_IT };
  if (hold.kind === 'running') return runningText(hold.name, hold.background);
  return backgroundText(hold.name, hold.count, hold.stopped);
}

function runningText(name: string | null, background: number): ShellHoldText {
  if (background === 0) return { says: `is running ${commandShown(name)}`, closing: STOPS_IT };
  const others = background === 1 ? '1 more command' : `${background} more commands`;
  return { says: `is running ${commandShown(name)} and has ${others} in the background`, closing: 'Closing the tab stops them.' };
}

function backgroundText(name: string | null, count: number, stopped: number): ShellHoldText {
  if (count > 1 && stopped === 0) return { says: `has ${count} commands running in the background`, closing: 'Closing the tab stops them.' };
  if (count > 1 && stopped === count) return { says: `has ${count} stopped commands in the background`, closing: 'Closing the tab ends them.' };
  if (count > 1) return { says: `has ${count} commands in the background, ${stopped} of them stopped`, closing: 'Closing the tab ends them.' };
  if (stopped > 0) return { says: `has ${commandShown(name)} stopped in the background`, closing: 'Closing the tab ends it.' };
  return { says: `has ${commandShown(name)} running in the background`, closing: STOPS_IT };
}

function commandShown(name: string | null): string {
  return name === null ? 'a command' : withUnseenEscaped(name);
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

export function alreadyAddedWorktreeId(projects: readonly ProjectView[], projectId: string | undefined, pickedWorktreeId?: string): string | null {
  if (projectId === undefined) return null;
  const worktrees = projects.find((project) => project.id === projectId)?.worktrees ?? [];
  const picked = worktrees.find((worktree) => worktree.id === pickedWorktreeId);
  return (picked ?? worktrees[0])?.id ?? null;
}
