import type { GitCommit, ShowUnread } from '../../shared/gate.ts';
import type { GateBadge } from '../../shared/types.ts';

export const MERGE_READINESS_TOOLTIP = 'merge readiness is not checked by keel yet';
export const CHECKING_TEXT = 'checking…';

export const GATE_TERM_TIPS = {
  risk: "The registry's label for how strict keel's gate is for this repo",
  gated: "A gated repo is listed in keel's registry: keel checks its pushes and merges",
  signed: 'Your approval of a passed review chain, signed in Terminal.app and confirmed with Touch ID',
  review: "The latest review's result: PASS or NEEDS_FIXES",
  chain: 'The id of the review chain: one code review and its follow-up re-reviews',
} as const;

export const UNGATED_NOTE = "ungated: this repo is not in keel's registry";
export const UNGATED_MEANING = "keel does not check its pushes and merges, so no review or approval shows here. Where keel's hooks are on, they still run in sessions started here, and what they stop is listed under Recent denies.";
export const REGISTRY_NOTE = "changes to keel's registry are not shown yet";
export const REGISTRY_NOTE_TIP = "An agent can edit a repo's row in keel's registry. binnacle is meant to warn when that row changes; that warning is not built yet.";
export const OWN_FOLDER_LABEL = 'project folder';
export const OWN_FOLDER_TIP = 'The folder you added as the project. Its other rows are worktrees made from it; this one cannot be removed here.';

const BADGE_TIPS: Record<GateBadge, string> = {
  unknown: 'keel could not be read for this worktree',
  ungated: "This repo is not in keel's registry, so keel does not check its pushes and merges",
  NEEDS_FIXES: 'The latest review asks for fixes',
  'needs approval': 'The review passed and you have not approved it yet',
  'signed approved': 'keel reports your signed approval',
  'auto-merge PASS*': 'The review passed in an auto_merge repo, which needs no approval from you',
  'push-ready*': 'keel evidence check says this worktree is ready to push',
  'not ready': 'keel evidence check says this worktree is not ready to push',
  'ungated (keel not installed)': 'keel is not installed, so nothing checks pushes and merges here',
  'ungated (keel link drift)': "keel's hook links have drifted, so nothing checks pushes and merges here",
};

export function gateBadgeTip(badge: GateBadge | null): string {
  return badge === null ? 'Reading keel for this worktree' : BADGE_TIPS[badge];
}

export function clockTime(iso: string): string {
  const moment = new Date(iso);
  if (Number.isNaN(moment.getTime())) return '--:--';
  return `${String(moment.getHours()).padStart(2, '0')}:${String(moment.getMinutes()).padStart(2, '0')}`;
}

export function commitTip(commit: Pick<GitCommit, 'subject' | 'committedAt'>): string {
  return `${commit.subject}\n${commit.committedAt}`;
}

export function worktreeRowTip(name: string, path: string): string {
  return `${name}\n${path}`;
}

export function gateRowValue<T>(value: T, checking: boolean): T | typeof CHECKING_TEXT {
  return checking ? CHECKING_TEXT : value;
}

export function queueUnreadText(unread: ShowUnread, worktreeName: string): string {
  const chain = unread.rootRunId === null ? '' : ` ${unread.rootRunId}`;
  return `${worktreeName}${chain}: keel evidence show could not be read (${unread.detail})`;
}

export function gateBadgeLabel(badge: GateBadge | null): string {
  if (badge === null) return `gate: ${CHECKING_TEXT}`;
  const words = badge === 'NEEDS_FIXES' ? 'needs fixes' : badge.replace(/\*$/, '');
  return `gate: ${words}`;
}

export type BadgeStyle = 'dim' | 'rose' | 'amber' | 'signed' | 'outline' | 'plain';

export function badgeParts(badge: GateBadge | null): { text: string; starred: boolean; style: BadgeStyle } {
  if (badge === null) return { text: CHECKING_TEXT, starred: false, style: 'plain' };
  const starred = badge.endsWith('*');
  return { text: starred ? badge.slice(0, -1) : badge, starred, style: BADGE_STYLES[badge] };
}

const BADGE_STYLES: Record<GateBadge, BadgeStyle> = {
  unknown: 'dim',
  ungated: 'dim',
  NEEDS_FIXES: 'rose',
  'needs approval': 'amber',
  'signed approved': 'signed',
  'auto-merge PASS*': 'outline',
  'push-ready*': 'outline',
  'not ready': 'plain',
  'ungated (keel not installed)': 'dim',
  'ungated (keel link drift)': 'dim',
};

export const EMPTY_QUEUE_TEXT = 'Nothing needs your approval. A review that passed and waits for your signature is listed here.';
