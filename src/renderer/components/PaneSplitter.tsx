import type { KeyboardEvent, PointerEvent } from 'react';
import { PANE_LIMITS, type PaneSide } from '../../shared/paneWidths.ts';
import { PANE_KEY_STEP_PX } from '../state/layout.ts';

const LABELS: Record<PaneSide, string> = { sidebar: 'Resize sidebar', gate: 'Resize gate panel' };
const GROW_KEYS: Record<PaneSide, string> = { sidebar: 'ArrowRight', gate: 'ArrowLeft' };
const SHRINK_KEYS: Record<PaneSide, string> = { sidebar: 'ArrowLeft', gate: 'ArrowRight' };

interface PaneSplitterProps {
  side: PaneSide;
  width: number;
  max: number;
  onResize: (requestedPx: number) => number;
  onCommit: (px: number) => void;
  onReset: () => void;
}

export function PaneSplitter({ side, width, max, onResize, onCommit, onReset }: PaneSplitterProps) {
  const growsRightward = side === 'sidebar' ? 1 : -1;

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = width;
    let latest: number | null = null;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => {
      latest = onResize(startWidth + growsRightward * (moveEvent.clientX - startX));
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      if (latest !== null) onCommit(latest);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const requested = keyTarget(event.key, side, width, max);
    if (requested === null) return;
    event.preventDefault();
    onCommit(onResize(requested));
  };

  return (
    <div
      className={`pane-resize pane-resize-${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={LABELS[side]}
      aria-valuemin={PANE_LIMITS[side].min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={startDrag}
      onKeyDown={resizeByKey}
      onDoubleClick={onReset}
    />
  );
}

function keyTarget(key: string, side: PaneSide, width: number, max: number): number | null {
  if (key === GROW_KEYS[side]) return width + PANE_KEY_STEP_PX;
  if (key === SHRINK_KEYS[side]) return width - PANE_KEY_STEP_PX;
  if (key === 'Home') return PANE_LIMITS[side].min;
  if (key === 'End') return max;
  return null;
}
