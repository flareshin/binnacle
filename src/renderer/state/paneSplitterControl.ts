import { PANE_LIMITS, type PaneSide } from '../../shared/paneWidths.ts';
import { PANE_KEY_STEP_PX } from './layout.ts';

export const KEY_COMMIT_DELAY_MS = 400;

const GROW_KEYS: Record<PaneSide, string> = { sidebar: 'ArrowRight', gate: 'ArrowLeft' };
const SHRINK_KEYS: Record<PaneSide, string> = { sidebar: 'ArrowLeft', gate: 'ArrowRight' };

export interface SplitterInputs {
  side: PaneSide;
  width: number;
  max: number;
  onResize: (requestedPx: number) => number;
  onCommit: (px: number) => void;
  onReset: () => void;
}

export interface SplitterTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export class PaneSplitterControl {
  inputs: SplitterInputs;
  readonly #timers: SplitterTimers;
  #drag: { startX: number; startWidth: number } | null = null;
  #unsaved: number | null = null;
  #timer: unknown = null;

  constructor(inputs: SplitterInputs, timers: SplitterTimers) {
    this.inputs = inputs;
    this.#timers = timers;
  }

  pointerDown(clientX: number, button: number): boolean {
    if (button !== 0) return false;
    this.#drag = { startX: clientX, startWidth: this.inputs.width };
    return true;
  }

  pointerMove(clientX: number): void {
    if (this.#drag === null) return;
    const growsRightward = this.inputs.side === 'sidebar' ? 1 : -1;
    this.#unsaved = this.inputs.onResize(this.#drag.startWidth + growsRightward * (clientX - this.#drag.startX));
  }

  pointerUp(): void {
    if (this.#drag === null) return;
    this.#drag = null;
    this.flush();
  }

  keyDown(key: string): boolean {
    const requested = keyTarget(key, this.inputs.side, this.#unsaved ?? this.inputs.width, this.inputs.max);
    if (requested === null) return false;
    this.#unsaved = this.inputs.onResize(requested);
    this.#cancelTimer();
    this.#timer = this.#timers.set(() => this.flush(), KEY_COMMIT_DELAY_MS);
    return true;
  }

  keyUp(key: string): void {
    if (keyTarget(key, this.inputs.side, 0, 0) !== null) this.flush();
  }

  doubleClick(): void {
    this.#cancelTimer();
    this.#unsaved = null;
    this.inputs.onReset();
  }

  flush(): void {
    this.#cancelTimer();
    if (this.#unsaved === null) return;
    const px = this.#unsaved;
    this.#unsaved = null;
    this.inputs.onCommit(px);
  }

  #cancelTimer(): void {
    if (this.#timer === null) return;
    this.#timers.clear(this.#timer);
    this.#timer = null;
  }
}

function keyTarget(key: string, side: PaneSide, width: number, max: number): number | null {
  if (key === GROW_KEYS[side]) return width + PANE_KEY_STEP_PX;
  if (key === SHRINK_KEYS[side]) return width - PANE_KEY_STEP_PX;
  if (key === 'Home') return PANE_LIMITS[side].min;
  if (key === 'End') return max;
  return null;
}
