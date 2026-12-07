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

export interface GateView {
  worktreeId: string;
  checking: boolean;
  checkedAt: string | null;
  check: CheckReading | null;
  show: ShowReading;
  score: number | null;
  denies: DenyReading;
}

export interface QueueEntry {
  chainId: string;
  repo: string;
  worktreeIds: string[];
}

export interface GateSnapshot {
  gates: GateView[];
  queue: QueueEntry[];
}

export function gateBadge(view: GateView): GateBadge | null {
  const check = view.check;
  if (check === null) return null;
  if (check.kind === 'unknown') return 'unknown';
  if (!check.gated) return 'ungated';
  const chain = view.show.kind === 'read' ? view.show.chain : null;
  if (chain?.verdict === 'NEEDS_FIXES') return 'NEEDS_FIXES';
  if (chain && awaitsApproval(chain)) return 'needs approval';
  if (chain?.approved) return 'signed approved';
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

function queuedChain(view: GateView): ChainReading | null {
  if (view.check?.kind !== 'read' || !view.check.gated || view.show.kind !== 'read') return null;
  const chain = view.show.chain;
  return chain && awaitsApproval(chain) ? chain : null;
}

export function awaitsApproval(chain: ChainReading): boolean {
  return chain.verdict === 'PASS' && !chain.approved;
}
