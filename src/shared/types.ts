export type TrustTier = 'signed' | 'keel_judgment' | 'unverified';

export const GATE_BADGES = [
  'unknown',
  'ungated',
  'NEEDS_FIXES',
  'needs approval',
  'signed approved',
  'auto-merge PASS*',
  'push-ready*',
  'not ready',
] as const;

export type GateBadge = (typeof GATE_BADGES)[number];

export type CheckOutcome =
  | { kind: 'ready' }
  | { kind: 'not_ready'; reasons: string[] }
  | { kind: 'unknown'; detail: string };

export interface ReviewChain {
  id: string;
  repo: string;
  headVerdict: 'PASS' | 'NEEDS_FIXES';
  links: number;
  approved: boolean;
}

export interface GateStatus {
  check: CheckOutcome;
  gated: boolean;
  chain: ReviewChain | null;
  autoMergeRepo: boolean;
  registryChanged: boolean;
}

export interface DataDirEntry {
  name: 'KEEL_DATA_DIR' | 'KEEL_OVERLAY_DIR' | 'CLAUDE_CONFIG_DIR';
  current: string | null;
  previous?: string | null;
}

export interface MemoryReading {
  totalMb: number;
  warningThresholdMb: number;
}

export type ChatItemKind = 'message' | 'tool_call' | 'permission' | 'blocked' | 'question';
