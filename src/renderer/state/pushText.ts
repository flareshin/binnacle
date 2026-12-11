import type { CheckReading, ShowReading } from '../../shared/gate.ts';
import type { PullRequestResult, PushWorktreeResult } from '../../shared/ipc.ts';

export const PUSH_LABEL = 'Push…';
export const PUSHING_LABEL = 'Pushing…';
export const PR_LABEL = 'Open pull request…';
export const PR_OPENING_LABEL = 'Opening…';
export const PR_TIP = "Open a pull request for this branch into origin's default branch with gh. binnacle asks keel again, checks that origin has the approved commit, then shows you the title and body in its own window. It never merges.";
export const PUSH_TIP = 'Push this branch to origin. binnacle asks keel again, then asks you in its own window before anything is sent. Offered while the last keel reading says the push is ready and the chain approved.';
const SHORT_COMMIT_CHARS = 7;

export interface PushOutcome {
  ok: boolean;
  text: string;
}

export type PushStanding = { offered: true } | { offered: false; whyNot: string };

const NOT_OFFERED = 'Push and pull request are not offered:';

export function pushStanding(check: CheckReading, show: ShowReading): PushStanding {
  if (check.kind !== 'read') return { offered: false, whyNot: `${NOT_OFFERED} keel's check could not be read.` };
  if (!check.gated) return { offered: false, whyNot: `${NOT_OFFERED} keel does not gate this repo, and binnacle publishes only a worktree whose keel chain is approved.` };
  if (!check.ok) return { offered: false, whyNot: `${NOT_OFFERED} keel says this push is not ready.` };
  if (show.kind !== 'read') return { offered: false, whyNot: `${NOT_OFFERED} the keel chain could not be read.` };
  if (show.chain === null) return { offered: false, whyNot: `${NOT_OFFERED} this worktree has no keel chain yet.` };
  if (!show.chain.approved) return { offered: false, whyNot: `${NOT_OFFERED} the keel chain is not approved yet.` };
  return { offered: true };
}

export function pushOutcome(result: PushWorktreeResult): PushOutcome {
  return result.ok ? { ok: true, text: `Pushed ${result.branch} at ${result.commit.slice(0, SHORT_COMMIT_CHARS)}` } : { ok: false, text: result.error };
}

export function pullRequestOutcome(result: PullRequestResult): PushOutcome {
  return result.ok ? { ok: true, text: `Pull request opened: ${result.url}` } : { ok: false, text: result.error };
}
