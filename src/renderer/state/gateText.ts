import type { GitCommit, ShowUnread } from '../../shared/gate.ts';
import type { GateBadge } from '../../shared/types.ts';

export const MERGE_READINESS_TOOLTIP = 'merge readiness is not checked by keel yet';
export const CHECKING_TEXT = 'checking…';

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
