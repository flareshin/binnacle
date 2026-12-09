export const DRAWER_MIN_PX = 220;
export const DRAWER_MAX_STORED_PX = 4320;

export function isStoredDrawerHeight(value: unknown): value is number | null {
  if (value === null) return true;
  return Number.isInteger(value) && (value as number) >= DRAWER_MIN_PX && (value as number) <= DRAWER_MAX_STORED_PX;
}

export function storedDrawerHeight(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(DRAWER_MAX_STORED_PX, Math.max(DRAWER_MIN_PX, Math.round(value)));
}
