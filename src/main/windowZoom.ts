import type { Logger } from './log.ts';

export const ZOOM_STEPS = ['reset', 'in', 'out'] as const;
export type ZoomStep = (typeof ZOOM_STEPS)[number];

export const ACTUAL_SIZE_LEVEL = 0;
export const MIN_ZOOM_LEVEL = -3;
export const MAX_ZOOM_LEVEL = 3;
const LEVEL_PER_STEP = 0.5;

export function zoomLevelAfter(current: number, step: ZoomStep): number {
  if (step === 'reset' || !Number.isFinite(current)) return ACTUAL_SIZE_LEVEL;
  const next = current + (step === 'in' ? LEVEL_PER_STEP : -LEVEL_PER_STEP);
  return Math.min(MAX_ZOOM_LEVEL, Math.max(MIN_ZOOM_LEVEL, next));
}

export interface ZoomableContents {
  getZoomLevel(): number;
  setZoomLevel(level: number): void;
  once(event: 'did-finish-load', listener: () => void): void;
}

export function zoomMainWindow(window: { webContents: Pick<ZoomableContents, 'getZoomLevel' | 'setZoomLevel'> } | null, step: ZoomStep, log: Logger): void {
  if (!window) return;
  const contents = window.webContents;
  const level = zoomLevelAfter(contents.getZoomLevel(), step);
  contents.setZoomLevel(level);
  log('window.zoom', { step, level });
}

export function resetZoomOnFirstLoad(contents: ZoomableContents): void {
  contents.once('did-finish-load', () => contents.setZoomLevel(ACTUAL_SIZE_LEVEL));
}
