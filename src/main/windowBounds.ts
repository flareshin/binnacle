import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from './jsonFile.ts';

export const WINDOW_BOUNDS_FILE = 'window.json';
export const DEFAULT_WINDOW_SIZE = { width: 1440, height: 900 } as const;
export const MIN_WINDOW_SIZE = { width: 640, height: 560 } as const;
const SAVE_DELAY_MS = 400;
const MIN_VISIBLE_WIDTH = 120;
const MIN_VISIBLE_TITLE_BAR = 36;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type WindowPlacement = Rect | { width: number; height: number };

export interface BoundedWindow {
  getNormalBounds(): Rect;
  isDestroyed(): boolean;
  on(event: 'resize' | 'move' | 'close', listener: () => void): unknown;
}

export interface FrontableWindow {
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
}

export interface BoundsTimer {
  set(run: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

export function windowBoundsFile(dataDir: string): string {
  return path.join(dataDir, WINDOW_BOUNDS_FILE);
}

export function restoredPlacement(stored: unknown, workAreas: readonly Rect[]): WindowPlacement {
  if (!isRect(stored)) return { ...DEFAULT_WINDOW_SIZE };
  if (stored.width < MIN_WINDOW_SIZE.width || stored.height < MIN_WINDOW_SIZE.height) return { ...DEFAULT_WINDOW_SIZE };
  if (!workAreas.some((area) => titleBarIsReachable(stored, area))) return { width: stored.width, height: stored.height };
  return { x: stored.x, y: stored.y, width: stored.width, height: stored.height };
}

export function readStoredBounds(file: string): unknown {
  try {
    return readJsonFile(file);
  } catch {
    return undefined;
  }
}

export function keepWindowBounds(window: BoundedWindow, save: (bounds: Rect) => void, timer: BoundsTimer): void {
  let pending: unknown = null;
  const saveNow = () => {
    if (pending !== null) timer.clear(pending);
    pending = null;
    if (!window.isDestroyed()) save(window.getNormalBounds());
  };
  const saveSoon = () => {
    if (pending !== null) timer.clear(pending);
    pending = timer.set(saveNow, SAVE_DELAY_MS);
  };
  window.on('resize', saveSoon);
  window.on('move', saveSoon);
  window.on('close', saveNow);
}

export function bringToFront(window: FrontableWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

export function writeStoredBounds(file: string, bounds: Rect): void {
  writeJsonFileAtomic(file, { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
}

function titleBarIsReachable(bounds: Rect, area: Rect): boolean {
  const visibleWidth = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
  const titleBarBottom = bounds.y + MIN_VISIBLE_TITLE_BAR;
  return visibleWidth >= MIN_VISIBLE_WIDTH && bounds.y >= area.y && titleBarBottom <= area.y + area.height;
}

function isRect(value: unknown): value is Rect {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return ['x', 'y', 'width', 'height'].every((key) => Number.isSafeInteger(candidate[key]));
}
