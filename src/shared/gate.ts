import type { RegistryRowChange } from './registryRows.ts';
import type { GateBadge } from './types.ts';

export const CHAIN_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

export function isChainId(value: unknown): value is string {
  return typeof value === 'string' && CHAIN_ID_PATTERN.test(value);
}

export interface ReadinessReason {
  ruleId: string;
  text: string;
}

export type CheckReading =
  | { kind: 'unknown'; detail: string }
  | { kind: 'read'; ok: boolean; gated: boolean; risk: string | null; rootRunId: string | null; reasons: ReadinessReason[] };

export type Verdict = 'PASS' | 'NEEDS_FIXES';

export interface ChainReading {
  id: string;
  repo: string;
  verdict: Verdict;
  headEvidenceId: string;
  approved: boolean;
}

export type ShowReading =
  | { kind: 'not_read' }
  | { kind: 'unknown'; detail: string }
  | { kind: 'read'; repo: string; chain: ChainReading | null; testsRecorded: boolean };

export interface DenyRow {
  at: string;
  ruleId: string;
  hook: string;
  sessionId: string;
}

export type DenyReading = { kind: 'unavailable'; reason: string } | { kind: 'read'; rows: DenyRow[] };

export interface GitCommit {
  hash: string;
  subject: string;
  committedAt: string;
}

export type GitReading =
  | { kind: 'unknown'; detail: string }
  | {
      kind: 'read';
      branch: string | null;
      upstream: string | null;
      ahead: number | null;
      behind: number | null;
      staged: number;
      unstaged: number;
      untracked: number;
      conflicted: number;
      commits: GitCommit[];
    };

export function gitChangesText(git: Extract<GitReading, { kind: 'read' }>): string {
  const counts: Array<[number, string]> = [
    [git.conflicted, 'conflicted'],
    [git.staged, 'staged'],
    [git.unstaged, 'unstaged'],
    [git.untracked, 'untracked'],
  ];
  const parts = counts.filter(([count]) => count > 0).map(([count, word]) => `${count} ${word}`);
  return parts.length === 0 ? 'clean' : parts.join(' · ');
}

export function gitUpstreamText(git: Extract<GitReading, { kind: 'read' }>): string {
  if (git.upstream === null) return 'none';
  if (git.ahead === null || git.behind === null) return `${git.upstream} · gone`;
  const parts = [git.ahead > 0 ? `${git.ahead} ahead` : '', git.behind > 0 ? `${git.behind} behind` : ''].filter((part) => part !== '');
  return [git.upstream, ...(parts.length === 0 ? ['up to date'] : parts)].join(' · ');
}

export interface GateView {
  worktreeId: string;
  git: GitReading | null;
  checking: boolean;
  checkedAt: string | null;
  check: CheckReading | null;
  show: ShowReading;
  score: number | null;
  denies: DenyReading;
  registryChanges: RegistryRowChange[];
}

export interface QueueEntry {
  chainId: string;
  repo: string;
  worktreeIds: string[];
}

export interface ShowUnread {
  worktreeId: string;
  rootRunId: string | null;
  detail: string;
}

export interface GateSnapshot {
  gates: GateView[];
  queue: QueueEntry[];
  showUnread: ShowUnread[];
}

export function gateBadgesSettled(wasSettled: boolean, badges: readonly (GateBadge | null)[]): boolean {
  return wasSettled || badges.every((badge) => badge !== null);
}

export function rowShowsGate(worktree: { folderGone?: true }): boolean {
  return worktree.folderGone !== true;
}

export function rowDrawsBadge(badge: GateBadge | null, projectBadge: GateBadge | null, settled: boolean): boolean {
  return settled && badge !== null && badge !== projectBadge;
}

export function worktreeBadge(view: GateView | null, keelLessBadge: GateBadge | null): GateBadge | null {
  if (keelLessBadge !== null) return keelLessBadge;
  return view === null ? null : gateBadge(view);
}

export function projectWideBadge(badges: readonly (GateBadge | null)[]): GateBadge | null {
  const ungated = new Set(badges.filter((badge): badge is GateBadge => badge !== null && badge.startsWith('ungated')));
  const [shared = null] = ungated;
  return ungated.size === 1 ? shared : null;
}

export function registryRowChanged(worktreeIds: readonly string[], gates: ReadonlyMap<string, GateView>): boolean {
  return worktreeIds.some((worktreeId) => (gates.get(worktreeId)?.registryChanges.length ?? 0) > 0);
}

export function gateBadge(view: GateView): GateBadge | null {
  const check = view.check;
  if (check === null) return null;
  if (check.kind === 'unknown') return 'unknown';
  if (!check.gated) return 'ungated';
  if (view.show.kind !== 'read') return 'unknown';
  const chain = view.show.chain;
  if (chain?.verdict === 'NEEDS_FIXES') return 'NEEDS_FIXES';
  if (chain && awaitsApproval(chain)) return 'needs approval';
  if (chain?.approved) return 'approval recorded';
  return check.ok ? 'push-ready*' : 'not ready';
}

export function approvalQueue(views: readonly GateView[]): QueueEntry[] {
  const queue = new Map<string, QueueEntry>();
  for (const view of views) {
    const chain = queuedChain(view);
    if (chain === null) continue;
    const entry = queue.get(chain.id) ?? { chainId: chain.id, repo: chain.repo, worktreeIds: [] };
    entry.worktreeIds.push(view.worktreeId);
    queue.set(chain.id, entry);
  }
  return [...queue.values()];
}

export function unreadShows(views: readonly GateView[]): ShowUnread[] {
  return views.flatMap((view) => {
    if (view.check?.kind !== 'read' || !view.check.gated || view.show.kind === 'read') return [];
    const detail = view.show.kind === 'unknown' ? view.show.detail : 'not read yet';
    return [{ worktreeId: view.worktreeId, rootRunId: view.check.rootRunId, detail }];
  });
}

function queuedChain(view: GateView): ChainReading | null {
  if (view.check?.kind !== 'read' || !view.check.gated || view.show.kind !== 'read') return null;
  const chain = view.show.chain;
  return chain && awaitsApproval(chain) ? chain : null;
}

export function awaitsApproval(chain: ChainReading): boolean {
  return chain.verdict === 'PASS' && !chain.approved;
}
