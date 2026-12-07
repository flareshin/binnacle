export const GATE_RAIL_BELOW_PX = 1100;
export const SIDEBAR_RAIL_BELOW_PX = 900;
export const DRAWER_MIN_PX = 220;
export const DRAWER_MAX_SHARE = 0.45;
export const DRAWER_KEY_STEP_PX = 24;

export type LayoutMode = 'full' | 'gate-rail' | 'compact';

export function layoutMode(windowWidth: number): LayoutMode {
  if (windowWidth < SIDEBAR_RAIL_BELOW_PX) return 'compact';
  if (windowWidth < GATE_RAIL_BELOW_PX) return 'gate-rail';
  return 'full';
}

export function drawerMaxPx(containerHeight: number): number {
  return Math.max(DRAWER_MIN_PX, Math.floor(containerHeight * DRAWER_MAX_SHARE));
}

export function clampDrawerHeight(requestedPx: number, containerHeight: number): number {
  return Math.min(drawerMaxPx(containerHeight), Math.max(DRAWER_MIN_PX, Math.round(requestedPx)));
}

export function neighborId(ids: readonly string[], current: string | null, step: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const index = current === null ? -1 : ids.indexOf(current);
  if (index === -1) return ids[step === 1 ? 0 : ids.length - 1]!;
  return ids[(index + step + ids.length) % ids.length]!;
}
