import type { SessionState, SettingsFinding, StartRefusal } from '../../shared/ipc.ts';
import type {
  ChatItemKind,
  DataDirEntry,
  GateBadge,
  GateStatus,
  MemoryReading,
  ReviewChain,
  TrustTier,
} from '../../shared/types.ts';

export function resolveGateBadge(gate: GateStatus): GateBadge {
  if (gate.check.kind === 'unknown') return 'unknown';
  if (!gate.gated) return 'ungated';
  const chain = gate.chain;
  if (chain?.headVerdict === 'NEEDS_FIXES') return 'NEEDS_FIXES';
  if (chain && needsOwnerApproval(gate, chain)) return 'needs approval';
  if (chain?.approved) return 'signed approved';
  if (chain?.headVerdict === 'PASS' && trustedAutoMerge(gate)) return 'auto-merge PASS*';
  if (gate.check.kind === 'ready') return 'push-ready*';
  return 'not ready';
}

export const GATE_BADGE_CODES: Record<GateBadge, string> = {
  unknown: '??',
  ungated: '--',
  NEEDS_FIXES: 'NF',
  'needs approval': 'NA',
  'signed approved': 'SA',
  'auto-merge PASS*': 'AM*',
  'push-ready*': 'PR*',
  'not ready': 'NR',
};

export function buildApprovalQueue(gates: readonly GateStatus[]): ReviewChain[] {
  const queue = new Map<string, ReviewChain>();
  for (const gate of gates) {
    const chain = gate.chain;
    if (chain && gate.gated && needsOwnerApproval(gate, chain)) queue.set(chain.id, chain);
  }
  return [...queue.values()];
}

function needsOwnerApproval(gate: GateStatus, chain: ReviewChain): boolean {
  return chain.headVerdict === 'PASS' && !chain.approved && !trustedAutoMerge(gate);
}

function trustedAutoMerge(gate: GateStatus): boolean {
  return gate.autoMergeRepo && !gate.registryChanged;
}

export type ActivityMark = { mark: '●'; label: 'waiting for your input' }
  | { mark: '▲'; label: 'a session failed' }
  | { mark: '◌'; label: 'working' }
  | { mark: ''; label: 'no session activity' };

export function worktreeActivityMark(states: readonly SessionState[]): ActivityMark {
  if (states.some((state) => state.phase === 'waiting')) return { mark: '●', label: 'waiting for your input' };
  if (states.some(isFailedSession)) return { mark: '▲', label: 'a session failed' };
  if (states.some((state) => state.phase === 'working' || state.phase === 'starting')) return { mark: '◌', label: 'working' };
  return { mark: '', label: 'no session activity' };
}

export function sessionTabMark(state: SessionState): { mark: string; label: string } {
  switch (state.phase) {
    case 'starting':
      return { mark: '', label: 'starting…' };
    case 'working':
      return { mark: '◌', label: 'working' };
    case 'waiting':
      return { mark: '●', label: 'waiting for input (estimated)' };
    case 'ended':
      return { mark: '■', label: `ended (exit ${state.exitCode})` };
    case 'error':
      return { mark: '▲', label: 'error' };
    case 'refused':
      return { mark: '▲', label: 'refused at start' };
    case 'stopped':
      return { mark: '▲', label: 'stopped by settings watcher' };
  }
}

export function isFailedSession(state: SessionState): boolean {
  return state.phase === 'error' || state.phase === 'refused' || state.phase === 'stopped';
}

export function isLiveSession(state: SessionState): boolean {
  return state.phase === 'starting' || state.phase === 'working' || state.phase === 'waiting';
}

export function settingsFindingText(finding: SettingsFinding): string {
  return finding.kind === 'forbidden_env'
    ? `${finding.variable} in ${finding.file}`
    : `${finding.file} could not be read (${finding.detail})`;
}

export function refusalText(refusal: StartRefusal): { title: string; detail: string } {
  if (refusal.kind === 'dev_build') {
    const gate = refusal.gate === 'gated' ? 'a gated repo' : `a repo whose gate is unknown (${refusal.detail})`;
    return { title: 'Dev build cannot host sessions on gated repos. Use the packaged build.', detail: `This worktree is in ${gate}.` };
  }
  const finding = refusal.finding;
  return finding.kind === 'forbidden_env'
    ? { title: `A settings file sets ${finding.variable}`, detail: `${finding.variable} in ${finding.file}` }
    : { title: 'A settings file could not be read', detail: settingsFindingText(finding) };
}

export const NO_RETRY_TEXT = 'No Retry and no automatic restart. After fixing the file, open a new session.';

export function canCreateSession(
  runningSessions: number,
  cap: number,
  isDevBuild: boolean,
  repoIsGated: boolean,
): { allowed: true } | { allowed: false; reason: string } {
  if (isDevBuild && repoIsGated) {
    return { allowed: false, reason: 'Dev build cannot host sessions on gated repos. Use the packaged build.' };
  }
  if (runningSessions >= cap) return { allowed: false, reason: `${runningSessions}/${cap} running` };
  return { allowed: true };
}

export function hasChangedDataDir(entries: readonly DataDirEntry[]): boolean {
  return entries.some((entry) => entry.previous !== undefined && entry.previous !== entry.current);
}

export function memoryStatusLevel(memory: MemoryReading): 'normal' | 'warning' {
  return memory.totalMb >= memory.warningThresholdMb ? 'warning' : 'normal';
}

export function classifyTrustTier(field: 'approval' | 'verdict' | 'readiness' | 'deny' | 'score' | 'count'): TrustTier {
  if (field === 'approval') return 'signed';
  if (field === 'score' || field === 'count') return 'unverified';
  return 'keel_judgment';
}

export function cardHasUserActions(kind: ChatItemKind): boolean {
  return kind === 'permission' || kind === 'question';
}
