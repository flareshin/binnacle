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

function tooltip() {
  const events: string[] = [];
  const clock = new FakeClock();
  const surface: TooltipSurface<FakeTrigger> = {
    triggerAt: (target) => (typeof target === 'object' && target !== null ? (target as FakeTrigger) : null),
    tipText: (trigger) => trigger.tip,
    isAttached: (trigger) => trigger.attached,
    isInsideTrigger: (trigger, target) => target === trigger || trigger.children.includes(target),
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

test('an open tip stays while the pointer moves inside its trigger, and closes when it leaves', () => {
  const { control, clock, events } = tooltip();
  const row = trigger('/repos/web-app', ['row-name']);
  control.pointerOver(row);
  clock.fire();
  control.pointerOut('row-name');
  control.pointerOver('row-name');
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

const pressed = (key: string, modifiers: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...modifiers });

test('focus that follows Tab or an arrow key opens the tip at once; pointer focus and focus a command moved do not', () => {
  const { control, clock, events } = tooltip();
  control.keyDown(pressed('Tab'));
  control.focusIn(trigger('New session'), false);
  assert.deepEqual(events, []);
  control.focusIn(trigger('New session'), true);
  assert.deepEqual(events, [], 'the Tab press covers one focus move only');
  control.keyDown(pressed('Tab'));
  control.focusIn(trigger('New session'), true);
  assert.deepEqual(events, ['open New session']);
  assert.equal(clock.pending.size, 0);
  control.keyDown(pressed('Tab'));
  control.focusIn('an element with no tip', true);
  assert.deepEqual(events, ['open New session'], 'focus on an element with no tip leaves the open tip to focusout');
  control.keyDown(pressed('Enter'));
  control.focusIn(trigger('Archive'), true);
  control.keyDown(pressed('ArrowDown'));
  control.keyDown(pressed(']', { metaKey: true }));
  control.focusIn(trigger('Archive'), true);
  control.keyDown(pressed('Tab'));
  control.pointerDown();
  control.focusIn(trigger('Archive'), true);
  control.keyDown(pressed('ArrowDown'));
  control.keyUp();
  control.focusIn(trigger('Archive'), true);
  assert.deepEqual(events, ['open New session', 'close'], 'a navigation key already released did not move this focus');
  control.keyDown(pressed('ArrowDown'));
  control.focusIn(trigger('Archive'), true);
  assert.deepEqual(events, ['open New session', 'close', 'open Archive']);
});

test('after a key press a resting pointer opens no tip, whatever comes to lie under it; the first pointer move opens the tip of what it is over', () => {
  const { control, clock, events } = tooltip();
  const row = trigger('m1');
  control.keyDown(pressed('Enter'));
  control.pointerOver(row);
  assert.equal(clock.pending.size, 0);
  control.pointerMove(row);
  assert.equal(clock.pending.size, 1);
  clock.fire();
  assert.deepEqual(events, ['open m1']);
  control.pointerOver(row);
  assert.equal(clock.pending.size, 0, 'the row whose tip is shown starts no second timer');
  row.children.push('a part of the row the surface maps to no trigger');
  control.pointerOver(row.children[0]);
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(events, ['open m1']);
  control.pointerOver('an element with no tip');
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(events, ['open m1', 'close']);
  control.pointerMove(trigger('late'));
  assert.equal(clock.pending.size, 0, 'a move after the first one starts nothing: pointerover does');
  control.pointerOver(trigger('late'));
  assert.equal(clock.pending.size, 1);
  control.keyDown(pressed('a'));
  control.pointerMove('an element with no tip');
  control.pointerOver(trigger('many'));
  assert.equal(clock.pending.size, 1);
});

test('after a click a control that slides under the resting pointer opens no tip, a move over it opens none either, and entering a control afterwards opens its tip', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Archive late'));
  clock.fire();
  control.pointerDown();
  assert.deepEqual(events, ['open Archive late', 'close']);
  control.pointerOver(trigger('Archive many'));
  assert.equal(clock.pending.size, 0, 'the layout moved the control under the pointer; the pointer did not move');
  control.pointerMove(trigger('Archive many'));
  assert.equal(clock.pending.size, 0, 'a move after a click starts no tip on what the click left under the pointer');
  control.pointerOver(trigger('Remove many'));
  assert.equal(clock.pending.size, 1);
  clock.fire();
  assert.deepEqual(events, ['open Archive late', 'close', 'open Remove many']);
  control.pointerDown();
  control.keyDown(pressed('a'));
  control.pointerMove(trigger('Archive many'));
  assert.equal(clock.pending.size, 1, 'a key after the click brings back the rule for keys: the first move starts the tip under the pointer');
});

test('the first pointer move after Tab keeps the tip Tab opened when the pointer is over nothing with a tip; leaving for another element still closes it', () => {
  const { control, clock, events } = tooltip();
  control.keyDown(pressed('Tab'));
  control.focusIn(trigger('Add project'), true);
  control.pointerMove('an element with no tip');
  assert.deepEqual(events, ['open Add project']);
  assert.equal(clock.pending.size, 0);
  control.pointerOver('another element with no tip');
  assert.deepEqual(events, ['open Add project', 'close']);
  control.keyDown(pressed('Tab'));
  control.focusIn(trigger('Add project'), true);
  control.pointerMove(trigger('m1'));
  assert.equal(clock.pending.size, 0, 'the first move inside the element the pointer rests on starts no hover while the tip Tab opened is shown');
  assert.deepEqual(events, ['open Add project', 'close', 'open Add project']);
  control.pointerOver(trigger('n3'));
  assert.equal(clock.pending.size, 1);
  clock.fire();
  assert.deepEqual(events, ['open Add project', 'close', 'open Add project', 'close', 'open n3']);
});

test('with no tip shown, the first pointer move after a key starts the hover of the element the pointer rests on', () => {
  const { control, clock, events } = tooltip();
  control.keyDown(pressed('a'));
  control.pointerMove(trigger('m1'));
  assert.equal(clock.pending.size, 1);
  clock.fire();
  assert.deepEqual(events, ['open m1']);
});

test('Tab, the arrows, Home and End are the keys that move focus by navigation, and only without Control, Command or Option', async () => {
  const { movesFocusByNavigation } = await import('../src/renderer/state/tooltipControl.ts');
  for (const key of ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) assert.equal(movesFocusByNavigation(pressed(key)), true, key);
  for (const key of ['Enter', ' ', 'Escape', 'a', ']']) assert.equal(movesFocusByNavigation(pressed(key)), false, key);
  assert.equal(movesFocusByNavigation({ ...pressed('Tab'), shiftKey: true } as ReturnType<typeof pressed>), true);
  assert.equal(movesFocusByNavigation(pressed('Tab', { ctrlKey: true })), false);
  assert.equal(movesFocusByNavigation(pressed('ArrowDown', { metaKey: true })), false);
  assert.equal(movesFocusByNavigation(pressed('ArrowLeft', { altKey: true })), false);
  const layer = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/Tooltip.tsx', import.meta.url), 'utf8');
  assert.ok(layer.includes("    const onPointerMove = (event: PointerEvent) => control.pointerMove(event.target);\n"));
  assert.ok(layer.includes("    document.addEventListener('pointermove', onPointerMove);\n"));
  assert.ok(layer.includes("      document.removeEventListener('pointermove', onPointerMove);\n"));
  assert.ok(layer.includes("    const onKeyDown = (event: KeyboardEvent) => control.keyDown(event);\n    const onPointerDown = () => control.pointerDown();\n    const onKeyUp = () => control.keyUp();\n"));
  assert.ok(layer.includes("    document.addEventListener('pointerdown', onPointerDown);\n    document.addEventListener('keydown', onKeyDown, true);\n    document.addEventListener('keyup', onKeyUp, true);\n"));
  assert.ok(layer.includes("      document.removeEventListener('pointerdown', onPointerDown);\n      document.removeEventListener('keydown', onKeyDown, true);\n      document.removeEventListener('keyup', onKeyUp, true);\n"));
});

test('dismiss closes an open tip once and cancels a pending one', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Close'));
  control.dismiss();
  assert.equal(clock.pending.size, 0);
  control.keyDown(pressed('Tab'));
  control.focusIn(trigger('Close'), true);
  control.dismiss();
  control.dismiss();
  assert.deepEqual(events, ['open Close', 'close']);
});
