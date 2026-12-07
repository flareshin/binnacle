import assert from 'node:assert/strict';
import test from 'node:test';
import { TIP_HOVER_DELAY_MS, TooltipControl, type TooltipSurface } from '../src/renderer/state/tooltipControl.ts';

interface FakeTrigger {
  tip: string;
  attached: boolean;
  children: unknown[];
}

class FakeClock {
  #next = 1;
  readonly pending = new Map<number, { run: () => void; ms: number }>();
  set(run: () => void, ms: number): number {
    this.pending.set(this.#next, { run, ms });
    return this.#next++;
  }
  clear(handle: unknown): void {
    this.pending.delete(handle as number);
  }
  fire(): void {
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const { run } of due) run();
  }
}

const TOOLTIP_BODY = 'tooltip-body';

function tooltip() {
  const events: string[] = [];
  const clock = new FakeClock();
  const surface: TooltipSurface<FakeTrigger> = {
    triggerAt: (target) => (typeof target === 'object' && target !== null ? (target as FakeTrigger) : null),
    tipText: (trigger) => trigger.tip,
    isAttached: (trigger) => trigger.attached,
    isInsideTipOrTrigger: (trigger, target) => target === trigger || target === TOOLTIP_BODY || trigger.children.includes(target),
    open: (_trigger, text) => events.push(`open ${text}`),
    close: () => events.push('close'),
  };
  return { control: new TooltipControl(surface, clock), clock, events };
}

function trigger(tip: string, children: unknown[] = []): FakeTrigger {
  return { tip, attached: true, children };
}

test('a tip opens only after the pointer has rested on its trigger for 500 ms', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Add project'));
  assert.equal(TIP_HOVER_DELAY_MS, 500);
  assert.deepEqual([...clock.pending.values()].map((timer) => timer.ms), [500]);
  assert.deepEqual(events, []);
  clock.fire();
  assert.deepEqual(events, ['open Add project']);
});

test('leaving before the delay opens nothing', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Close'));
  control.pointerOut('elsewhere');
  assert.equal(clock.pending.size, 0);
  clock.fire();
  assert.deepEqual(events, []);
});

test('an open tip stays while the pointer moves inside its trigger or onto the tip, and closes when it leaves both', () => {
  const { control, clock, events } = tooltip();
  const row = trigger('/repos/web-app', ['row-name']);
  control.pointerOver(row);
  clock.fire();
  control.pointerOut('row-name');
  control.pointerOver('row-name');
  control.pointerOut(TOOLTIP_BODY);
  assert.deepEqual(events, ['open /repos/web-app']);
  control.pointerOut('elsewhere');
  assert.deepEqual(events, ['open /repos/web-app', 'close']);
});

test('moving onto a trigger nested in the open one replaces the tip after the delay', () => {
  const { control, clock, events } = tooltip();
  const title = trigger('keel update');
  const row = trigger('/repos/web-app', [title]);
  control.pointerOver(row);
  clock.fire();
  control.pointerOver(title);
  assert.deepEqual(events, ['open /repos/web-app']);
  clock.fire();
  assert.deepEqual(events, ['open /repos/web-app', 'close', 'open keel update']);
});

test('a tip whose trigger was removed closes on the next pointer move, even onto something with no tip', () => {
  const { control, clock, events } = tooltip();
  const star = trigger('merge readiness is not checked by keel yet');
  control.pointerOver(star);
  clock.fire();
  star.attached = false;
  control.pointerOver('plain badge');
  assert.deepEqual(events, ['open merge readiness is not checked by keel yet', 'close']);
});

test('a trigger removed during the delay, or one with an empty tip, opens nothing', () => {
  const { control, clock, events } = tooltip();
  const removed = trigger('Remove worktree');
  control.pointerOver(removed);
  removed.attached = false;
  clock.fire();
  control.pointerOver(trigger(''));
  clock.fire();
  assert.deepEqual(events, []);
});

test('keyboard focus opens the tip at once; pointer focus does not', () => {
  const { control, clock, events } = tooltip();
  control.focusIn(trigger('New session'), false);
  assert.deepEqual(events, []);
  control.focusIn(trigger('New session'), true);
  assert.deepEqual(events, ['open New session']);
  assert.equal(clock.pending.size, 0);
});

test('dismiss closes an open tip once and cancels a pending one', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Close'));
  control.dismiss();
  assert.equal(clock.pending.size, 0);
  control.focusIn(trigger('Close'), true);
  control.dismiss();
  control.dismiss();
  assert.deepEqual(events, ['open Close', 'close']);
});
