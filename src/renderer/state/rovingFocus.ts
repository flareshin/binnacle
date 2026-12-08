import type { KeyboardEvent } from 'react';

export type RovingAxis = 'horizontal' | 'vertical';

const STEP_KEYS: Record<RovingAxis, { next: string; previous: string }> = {
  horizontal: { next: 'ArrowRight', previous: 'ArrowLeft' },
  vertical: { next: 'ArrowDown', previous: 'ArrowUp' },
};

export function rovingTarget(key: string, current: number, count: number, axis: RovingAxis): number | null {
  if (count === 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const { next, previous } = STEP_KEYS[axis];
  if (key !== next && key !== previous) return null;
  return (current + (key === next ? 1 : -1) + count) % count;
}

export type MenuKeyAction = 'close-to-button' | 'close' | 'move';

export function menuKeyAction(key: string): MenuKeyAction {
  if (key === 'Escape') return 'close-to-button';
  if (key === 'Tab') return 'close';
  return 'move';
}

export function moveRovingFocus(event: KeyboardEvent<HTMLElement>, itemSelector: string, axis: RovingAxis): number | null {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(itemSelector)].filter((item) => !item.matches(':disabled'));
  const current = items.indexOf(event.target as HTMLElement);
  if (current === -1) return null;
  const target = rovingTarget(event.key, current, items.length, axis);
  if (target === null) return null;
  event.preventDefault();
  items[target]!.focus();
  return target;
}
