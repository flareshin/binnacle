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
