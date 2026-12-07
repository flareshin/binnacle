import { useEffect, useRef } from 'react';

const TIP_SELECTOR = '[data-tip]';
const HOVER_DELAY_MS = 500;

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
    let shownFor: HTMLElement | null = null;
    let hoverTimer: number | undefined;

    const hide = () => {
      window.clearTimeout(hoverTimer);
      shownFor = null;
      if (tooltip.matches(':popover-open')) tooltip.hidePopover();
    };
    const show = (trigger: HTMLElement) => {
      const text = trigger.dataset.tip ?? '';
      if (text === '' || !trigger.isConnected) return;
      hide();
      tooltip.textContent = text;
      (tooltip.showPopover as (options: { source: HTMLElement }) => void)({ source: trigger });
      shownFor = trigger;
    };
    const triggerOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>(TIP_SELECTOR) : null);
    const staysInside = (target: EventTarget | null) => target instanceof Node && (tooltip.contains(target) || shownFor?.contains(target) === true);

    const onPointerOver = (event: PointerEvent) => {
      const trigger = triggerOf(event.target);
      if (trigger === null || trigger === shownFor) return;
      window.clearTimeout(hoverTimer);
      hoverTimer = window.setTimeout(() => show(trigger), HOVER_DELAY_MS);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (staysInside(event.relatedTarget)) return;
      hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      const trigger = triggerOf(event.target);
      if (trigger !== null && trigger.matches(':focus-visible')) show(trigger);
    };

    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('scroll', hide, true);
    return () => {
      hide();
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('scroll', hide, true);
    };
  }, []);

  return <div ref={ref} className="tooltip" role="tooltip" aria-hidden="true" {...({ popover: 'hint' } as Record<string, string>)} />;
}
