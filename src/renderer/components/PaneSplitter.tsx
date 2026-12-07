import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { PANE_LIMITS, type PaneSide } from '../../shared/paneWidths.ts';
import { PaneSplitterControl, type SplitterInputs, type SplitterTimers } from '../state/paneSplitterControl.ts';

const LABELS: Record<PaneSide, string> = { sidebar: 'Resize sidebar', gate: 'Resize gate panel' };

const WINDOW_TIMERS: SplitterTimers = {
  set: (run, ms) => window.setTimeout(run, ms),
  clear: (handle) => window.clearTimeout(handle as number),
};

export function PaneSplitter(props: SplitterInputs) {
  const controlRef = useRef<PaneSplitterControl | null>(null);
  controlRef.current ??= new PaneSplitterControl(props, WINDOW_TIMERS);
  const control = controlRef.current;
  control.inputs = props;
  useEffect(() => () => control.flush(), [control]);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!control.pointerDown(event.clientX, event.button)) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => control.pointerMove(moveEvent.clientX);
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      control.pointerUp();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (control.keyDown(event.key)) event.preventDefault();
  };

  return (
    <div
      className={`pane-resize pane-resize-${props.side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={LABELS[props.side]}
      aria-valuemin={PANE_LIMITS[props.side].min}
      aria-valuemax={props.max}
      aria-valuenow={props.width}
      tabIndex={0}
      onPointerDown={startDrag}
      onKeyDown={resizeByKey}
      onKeyUp={(event) => control.keyUp(event.key)}
      onBlur={() => control.flush()}
      onDoubleClick={() => control.doubleClick()}
    />
  );
}
