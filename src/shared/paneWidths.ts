export const PANE_SIDES = ['sidebar', 'gate'] as const;
export type PaneSide = (typeof PANE_SIDES)[number];

export interface PaneLimits {
  min: number;
  max: number;
  default: number;
}

export const PANE_LIMITS: Readonly<Record<PaneSide, PaneLimits>> = {
  sidebar: { min: 210, max: 320, default: 248 },
  gate: { min: 248, max: 360, default: 288 },
};

export type StoredPaneWidths = Record<PaneSide, number | null>;

export const DEFAULT_PANE_WIDTHS: StoredPaneWidths = { sidebar: null, gate: null };

export function isPaneSide(value: unknown): value is PaneSide {
  return typeof value === 'string' && (PANE_SIDES as readonly string[]).includes(value);
}

export function isStoredPaneWidth(side: PaneSide, value: unknown): value is number | null {
  if (value === null) return true;
  const { min, max } = PANE_LIMITS[side];
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}
