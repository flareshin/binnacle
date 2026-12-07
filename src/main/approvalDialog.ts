import type { OpenApprovalResult } from '../shared/ipc.ts';
import type { ChainConfirmation } from './gateProvider.ts';
import type { Logger } from './log.ts';
import { ownerWindowBlocks, ownerWindowText, type OwnerWindowBlock, type OwnerWindowOptions } from './ownerWindowPage.ts';

type ConfirmedChain = Extract<ChainConfirmation, { ok: true }>;

export interface ApprovalDialogText {
  message: string;
  blocks: OwnerWindowBlock[];
}

export const APPROVAL_DIALOG_BUTTONS = ['Close'] as const;

export type ApprovalDialogOptions = OwnerWindowOptions & { type: 'none' };

export interface ApprovalDialogDeps {
  confirmChain(chainId: string): Promise<ChainConfirmation>;
  showOwnerWindow(options: ApprovalDialogOptions): Promise<unknown>;
  log: Logger;
}

export async function openApprovalDialog(deps: ApprovalDialogDeps, chainId: string): Promise<OpenApprovalResult> {
  const confirmed = await deps.confirmChain(chainId);
  if (!confirmed.ok) return confirmed;
  const { message, blocks } = approvalDialogText(confirmed);
  deps.log('approval.dialog_shown', { chainId, message, detail: ownerWindowText(blocks) });
  await deps.showOwnerWindow({ type: 'none', message, blocks, buttons: [...APPROVAL_DIALOG_BUTTONS], defaultId: 0, cancelId: 0 });
  return { ok: true };
}

export function touchIdPromptText(chainId: string, repos: readonly string[]): string {
  return `approve merging review chain ${chainId} in ${[...repos].sort().join(', ')}`;
}

export function approvalDialogText(confirmed: ConfirmedChain): ApprovalDialogText {
  const { chainId, heads, unread } = confirmed;
  const repos = heads.map((head) => head.repo);
  const blocks = ownerWindowBlocks(
    { key: 'repos', value: [...repos].sort().join(', ') },
    ...heads.map((head) => ({ key: head.repo, value: `head verdict ${head.verdict}, evidence id ${head.headEvidenceId}` })),
    { key: 'first check', value: `keel evidence show --root ${chainId}` },
    { key: 'then type', value: `keel approve ${chainId}` },
    { key: 'Touch ID text', value: touchIdPromptText(chainId, repos) },
    'binnacle read only the repos open in it. If Touch ID names other repos, a chain with this id exists there too.',
    ...unread.map((repo) => ({ key: 'not read', value: `${repo.root} (${repo.failure})` })),
  );
  return { message: `Approve review chain ${chainId} in Terminal.app`, blocks };
}
