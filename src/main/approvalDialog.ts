import type { OpenApprovalResult } from '../shared/ipc.ts';
import type { ChainConfirmation } from './gateProvider.ts';
import type { Logger } from './log.ts';

type ConfirmedChain = Extract<ChainConfirmation, { ok: true }>;

export interface ApprovalDialogText {
  message: string;
  detail: string;
}

export const APPROVAL_DIALOG_BUTTONS = ['Close'] as const;

export interface ApprovalDialogOptions {
  type: 'none';
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  noLink: boolean;
}

export interface ApprovalDialogDeps {
  confirmChain(chainId: string): Promise<ChainConfirmation>;
  showMessageBox(options: ApprovalDialogOptions): Promise<unknown>;
  log: Logger;
}

export async function openApprovalDialog(deps: ApprovalDialogDeps, chainId: string): Promise<OpenApprovalResult> {
  const confirmed = await deps.confirmChain(chainId);
  if (!confirmed.ok) return confirmed;
  const { message, detail } = approvalDialogText(confirmed);
  deps.log('approval.dialog_shown', { chainId, message, detail });
  await deps.showMessageBox({ type: 'none', message, detail, buttons: [...APPROVAL_DIALOG_BUTTONS], defaultId: 0, cancelId: 0, noLink: true });
  return { ok: true };
}

export function touchIdPromptText(chainId: string, repos: readonly string[]): string {
  return `approve merging review chain ${chainId} in ${[...repos].sort().join(', ')}`;
}

export function approvalDialogText(confirmed: ConfirmedChain): ApprovalDialogText {
  const { chainId, heads, unread } = confirmed;
  const repos = heads.map((head) => head.repo);
  const lines = [
    `Repos: ${[...repos].sort().join(', ')}`,
    ...heads.map((head) => `${head.repo}: head verdict ${head.verdict}, evidence id ${head.headEvidenceId}`),
    '',
    `First check: keel evidence show --root ${chainId}`,
    `Then type: keel approve ${chainId}`,
    '',
    'Touch ID text:',
    touchIdPromptText(chainId, repos),
    '',
    'binnacle read only the repos open in it. If Touch ID names other repos, a chain with this id exists there too.',
    ...unread.map((repo) => `Not read: ${repo.root} (${repo.failure})`),
  ];
  return { message: `Approve review chain ${chainId} in Terminal.app`, detail: lines.join('\n') };
}
