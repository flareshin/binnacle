import { useEffect, useRef } from 'react';
import { TooltipControl, type PointerPosition } from '../state/tooltipControl.ts';

const TIP_SELECTOR = '[data-tip]';

export function tip(text: string): { 'data-tip': string } {
  return { 'data-tip': text };
}

export function describedTip(text: string): { 'data-tip': string; 'aria-description': string } {
  return { 'data-tip': text, 'aria-description': text };
}

export function TooltipLayer() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tooltip = ref.current;
    if (!tooltip) return;
    const control = new TooltipControl<HTMLElement>(
      {
        triggerAt: (target) => (target instanceof Element ? target.closest<HTMLElement>(TIP_SELECTOR) : null),
        tipText: (trigger) => trigger.dataset.tip ?? '',
        isAttached: (trigger) => trigger.isConnected,
        isInsideTrigger: (trigger, target) => target instanceof Node && trigger.contains(target),
        scrollsWith: (scroller, target) => scroller instanceof Node && target instanceof Node && scroller.contains(target),
        open: (trigger, text) => {
          tooltip.textContent = text;
          (tooltip.showPopover as (options: { source: HTMLElement }) => void)({ source: trigger });
        },
        close: () => {
          if (tooltip.matches(':popover-open')) tooltip.hidePopover();
        },
      },
      { set: (run, ms) => window.setTimeout(run, ms), clear: (handle) => window.clearTimeout(handle as number) },
    );
    const onPointerOver = (event: PointerEvent) => control.pointerOver(event.target, positionOf(event));
    const onPointerOut = (event: PointerEvent) => control.pointerOut(event.relatedTarget);
    const onPointerMove = (event: PointerEvent) => control.pointerMove(event.target, positionOf(event));
    const onFocusIn = (event: FocusEvent) => control.focusIn(event.target, event.target instanceof Element && event.target.matches(':focus-visible'));
    const dismiss = () => control.dismiss();
    const onKeyDown = (event: KeyboardEvent) => control.keyDown(event);
    const onPointerDown = (event: PointerEvent) => control.pointerDown(positionOf(event));
    const onKeyUp = () => control.keyUp();
    const onScroll = (event: Event) => control.scrolled(event.target);

    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', dismiss);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      control.dismiss();
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', dismiss);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, []);

  return <div ref={ref} className="tooltip" role="tooltip" aria-hidden="true" {...({ popover: 'hint' } as Record<string, string>)} />;
}

function positionOf(event: PointerEvent): PointerPosition {
  return { x: event.clientX, y: event.clientY };
}
