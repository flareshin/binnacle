export type TrustTier = 'signed' | 'keel_judgment' | 'unverified';

export const GATE_BADGES = [
  'unknown',
  'ungated',
  'NEEDS_FIXES',
  'needs approval',
  'approval recorded',
  'auto-merge PASS*',
  'push-ready*',
  'not ready',
  'ungated (keel not installed)',
  'ungated (keel link drift)',
] as const;

export type GateBadge = (typeof GATE_BADGES)[number];

export interface DataDirEntry {
  name: 'KEEL_DATA_DIR' | 'KEEL_OVERLAY_DIR' | 'CLAUDE_CONFIG_DIR';
  current: string | null;
  previous?: string | null;
}
