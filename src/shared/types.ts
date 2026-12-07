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
