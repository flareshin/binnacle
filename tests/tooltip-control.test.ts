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

const LIST = 'the list that scrolls';

function tooltip() {
  const events: string[] = [];
  const clock = new FakeClock();
  const surface: TooltipSurface<FakeTrigger> = {
    triggerAt: (target) => (typeof target === 'object' && target !== null ? (target as FakeTrigger) : null),
    tipText: (trigger) => trigger.tip,
    isAttached: (trigger) => trigger.attached,
    isInsideTrigger: (trigger, target) => target === trigger || trigger.children.includes(target),
    scrollsWith: (scroller, target) => scroller === LIST && target !== 'outside the list',
    open: (_trigger, text) => events.push(`open ${text}`),
    close: () => events.push('close'),
  };
  return { control: new TooltipControl(surface, clock), clock, events };
}

let spots = 0;

function spot(): { x: number; y: number } {
  spots += 1;
  return { x: spots, y: 0 };
}

function trigger(tip: string, children: unknown[] = []): FakeTrigger {
  return { tip, attached: true, children };
}

test('a tip opens only after the pointer has rested on its trigger for 500 ms', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Add project'), spot());
  assert.equal(TIP_HOVER_DELAY_MS, 500);
  assert.deepEqual([...clock.pending.values()].map((timer) => timer.ms), [500]);
  assert.deepEqual(events, []);
  clock.fire();
  assert.deepEqual(events, ['open Add project']);
});

test('leaving before the delay opens nothing', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Close'), spot());
  control.pointerOut('elsewhere');
  assert.equal(clock.pending.size, 0);
  clock.fire();
  assert.deepEqual(events, []);
});

test('an open tip stays while the pointer moves inside its trigger, and closes when it leaves', () => {
  const { control, clock, events } = tooltip();
  const row = trigger('/repos/web-app', ['row-name']);
  control.pointerOver(row, spot());
  clock.fire();
  control.pointerOut('row-name');
  control.pointerOver('row-name', spot());
  assert.deepEqual(events, ['open /repos/web-app']);
  control.pointerOut('elsewhere');
  assert.deepEqual(events, ['open /repos/web-app', 'close']);
});

test('moving onto a trigger nested in the open one replaces the tip after the delay', () => {
  const { control, clock, events } = tooltip();
  const title = trigger('keel update');
  const row = trigger('/repos/web-app', [title]);
  control.pointerOver(row, spot());
  clock.fire();
  control.pointerOver(title, spot());
  assert.deepEqual(events, ['open /repos/web-app']);
  clock.fire();
  assert.deepEqual(events, ['open /repos/web-app', 'close', 'open keel update']);
});

test('a tip whose trigger was removed closes on the next pointer move, even onto something with no tip', () => {
  const { control, clock, events } = tooltip();
  const star = trigger('merge readiness is not checked by keel yet');
  control.pointerOver(star, spot());
  clock.fire();
  star.attached = false;
  control.pointerOver('plain badge', spot());
  assert.deepEqual(events, ['open merge readiness is not checked by keel yet', 'close']);
});

test('a trigger removed during the delay, or one with an empty tip, opens nothing', () => {
  const { control, clock, events } = tooltip();
  const removed = trigger('Remove worktree');
  control.pointerOver(removed, spot());
  removed.attached = false;
  clock.fire();
  control.pointerOver(trigger(''), spot());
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
  control.pointerDown(spot());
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
  control.pointerOver(row, spot());
  assert.equal(clock.pending.size, 0);
  control.pointerMove(row, spot());
  assert.equal(clock.pending.size, 1);
  clock.fire();
  assert.deepEqual(events, ['open m1']);
  control.pointerOver(row, spot());
  assert.equal(clock.pending.size, 0, 'the row whose tip is shown starts no second timer');
  row.children.push('a part of the row the surface maps to no trigger');
  control.pointerOver(row.children[0], spot());
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(events, ['open m1']);
  control.pointerOver('an element with no tip', spot());
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(events, ['open m1', 'close']);
  control.pointerMove(trigger('late'), spot());
  assert.equal(clock.pending.size, 0, 'a move after the first one starts nothing: pointerover does');
  control.pointerOver(trigger('late'), spot());
  assert.equal(clock.pending.size, 1);
  control.keyDown(pressed('a'));
  control.pointerMove('an element with no tip', spot());
  control.pointerOver(trigger('many'), spot());
  assert.equal(clock.pending.size, 1);
});

test('after a click the control that slides under the pointer opens no tip, whether the pointer moved a little during the click or moves on it afterwards', () => {
  const { control, clock, events } = tooltip();
  control.pointerMove('the row', { x: 40, y: 10 });
  control.pointerOver(trigger('Archive late'), { x: 41, y: 10 });
  control.pointerMove(trigger('Archive late'), { x: 41, y: 10 });
  clock.fire();
  control.pointerDown({ x: 41, y: 10 });
  control.pointerMove(trigger('Archive late'), { x: 42, y: 10 });
  assert.deepEqual(events, ['open Archive late', 'close']);
  control.pointerOver(trigger('Archive many'), { x: 42, y: 10 });
  assert.equal(clock.pending.size, 0, 'the layout moved the control under the pointer; the pointer did not move');
  control.pointerMove(trigger('Archive many'), { x: 43, y: 10 });
  assert.equal(clock.pending.size, 0, 'a move on the control the click left under the pointer starts no tip');
  control.pointerOver(trigger('Remove many'), { x: 60, y: 10 });
  assert.equal(clock.pending.size, 1, 'entering another control does');
});

test('a button that row hover reveals under the pointer, once clicked, leaves the click rule in force for what slides under next', () => {
  const { control, clock } = tooltip();
  control.pointerOver('the row', { x: 204, y: 210 });
  control.pointerMove('the row', { x: 204, y: 210 });
  control.pointerOver(trigger('Archive late'), { x: 204, y: 210 });
  control.pointerDown({ x: 204, y: 210 });
  control.pointerOver(trigger('Archive many'), { x: 204, y: 210 });
  control.pointerMove(trigger('Archive many'), { x: 206, y: 210 });
  assert.equal(clock.pending.size, 0);
});

test('a scroll after a click ends the click rule: the row that scrolls under the pointer opens its tip on the first move', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('row 1'), { x: 40, y: 10 });
  control.pointerMove(trigger('row 1'), { x: 40, y: 10 });
  clock.fire();
  control.pointerDown({ x: 40, y: 10 });
  control.pointerOver(trigger('row 5'), { x: 40, y: 10 });
  control.scrolled(LIST);
  assert.deepEqual(events, ['open row 1', 'close']);
  assert.equal(clock.pending.size, 0);
  control.pointerMove(trigger('row 5'), { x: 41, y: 10 });
  assert.equal(clock.pending.size, 1, 'the row arrived under the pointer before the scroll event was heard');
  clock.fire();
  control.scrolled(LIST);
  control.pointerMove(trigger('row 5'), { x: 42, y: 10 });
  assert.equal(clock.pending.size, 1, 'a scroll closes the tip; the next move starts it again');
});

test('a scroll somewhere else closes the tip and leaves the click rule in force', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Archive late'), { x: 40, y: 10 });
  control.pointerMove(trigger('Archive late'), { x: 40, y: 10 });
  control.pointerDown({ x: 40, y: 10 });
  control.pointerOver(trigger('Archive many'), { x: 40, y: 10 });
  control.scrolled('the chat that scrolls as it streams');
  control.pointerMove(trigger('Archive many'), { x: 41, y: 10 });
  assert.equal(clock.pending.size, 0);
  control.pointerOver(trigger('Remove many'), { x: 60, y: 10 });
  control.pointerMove(trigger('Remove many'), { x: 60, y: 10 });
  clock.fire();
  control.scrolled('the chat that scrolls as it streams');
  assert.deepEqual(events, ['open Remove many', 'close']);
  control.pointerMove(trigger('Remove many'), { x: 61, y: 10 });
  assert.equal(clock.pending.size, 0, 'the pointer does not rest for a scroll that moved nothing under it');
});

test('with no click, what comes under a still pointer opens no tip until the pointer moves; a move event at the same place is no move', () => {
  const { control, clock, events } = tooltip();
  control.pointerMove('the list', { x: 40, y: 10 });
  control.pointerOver(trigger('row 7'), { x: 40, y: 10 });
  assert.equal(clock.pending.size, 0, 'the list scrolled under the pointer');
  control.pointerMove(trigger('row 7'), { x: 40, y: 10 });
  assert.equal(clock.pending.size, 0);
  control.pointerMove(trigger('row 7'), { x: 41, y: 10 });
  assert.equal(clock.pending.size, 1, 'the first real move starts the tip of what lies under the pointer');
  clock.fire();
  assert.deepEqual(events, ['open row 7']);
  control.pointerOver(trigger('row 8'), { x: 41, y: 30 });
  assert.equal(clock.pending.size, 1, 'straight down onto the next row is a move');
  control.pointerMove(trigger('row 8'), { x: 41, y: 30 });
  control.pointerOver(trigger('row 9'), { x: 60, y: 30 });
  assert.equal(clock.pending.size, 1, 'straight across is a move too');
});

test('after a click the first pointer event may already lie on another control: that control opens its tip', () => {
  const { control, clock, events } = tooltip();
  control.pointerMove('the row', { x: 40, y: 10 });
  control.pointerDown({ x: 40, y: 10 });
  control.pointerOver(trigger('Remove many'), { x: 90, y: 10 });
  control.pointerMove(trigger('Remove many'), { x: 90, y: 10 });
  assert.equal(clock.pending.size, 1);
  clock.fire();
  assert.deepEqual(events, ['open Remove many']);
});

test('the first pointer move after Tab keeps the tip Tab opened when the pointer is over nothing with a tip; leaving for another element still closes it', () => {
  const { control, clock, events } = tooltip();
  control.keyDown(pressed('Tab'));
  control.focusIn(trigger('Add project'), true);
  control.pointerMove('an element with no tip', spot());
  assert.deepEqual(events, ['open Add project']);
  assert.equal(clock.pending.size, 0);
  control.pointerOver('another element with no tip', spot());
  assert.deepEqual(events, ['open Add project', 'close']);
  control.keyDown(pressed('Tab'));
  control.focusIn(trigger('Add project'), true);
  control.pointerMove(trigger('m1'), spot());
  assert.equal(clock.pending.size, 0, 'the first move inside the element the pointer rests on starts no hover while the tip Tab opened is shown');
  assert.deepEqual(events, ['open Add project', 'close', 'open Add project']);
  control.pointerOver(trigger('n3'), spot());
  assert.equal(clock.pending.size, 1);
  clock.fire();
  assert.deepEqual(events, ['open Add project', 'close', 'open Add project', 'close', 'open n3']);
});

test('with no tip shown, the first pointer move after a key starts the hover of the element the pointer rests on', () => {
  const { control, clock, events } = tooltip();
  control.keyDown(pressed('a'));
  control.pointerMove(trigger('m1'), spot());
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
  assert.ok(layer.includes("    const onPointerMove = (event: PointerEvent) => control.pointerMove(event.target, positionOf(event));\n"));
  assert.ok(layer.includes("    const onPointerOver = (event: PointerEvent) => control.pointerOver(event.target, positionOf(event));\n"));
  assert.ok(layer.includes("    const onScroll = (event: Event) => control.scrolled(event.target);\n"));
  assert.ok(layer.includes("        scrollsWith: (scroller, target) => scroller instanceof Node && target instanceof Node && scroller.contains(target),\n"));
  assert.ok(layer.includes("    document.addEventListener('scroll', onScroll, true);\n"));
  assert.ok(layer.includes("      document.removeEventListener('scroll', onScroll, true);\n"));
  assert.ok(layer.includes("function positionOf(event: PointerEvent): PointerPosition {\n  return { x: event.clientX, y: event.clientY };\n}\n"));
  assert.ok(layer.includes("    document.addEventListener('pointermove', onPointerMove);\n"));
  assert.ok(layer.includes("      document.removeEventListener('pointermove', onPointerMove);\n"));
  assert.ok(layer.includes("    const onKeyDown = (event: KeyboardEvent) => control.keyDown(event);\n    const onPointerDown = (event: PointerEvent) => control.pointerDown(positionOf(event));\n    const onKeyUp = () => control.keyUp();\n"));
  assert.ok(layer.includes("    document.addEventListener('pointerdown', onPointerDown);\n    document.addEventListener('keydown', onKeyDown, true);\n    document.addEventListener('keyup', onKeyUp, true);\n"));
  assert.ok(layer.includes("      document.removeEventListener('pointerdown', onPointerDown);\n      document.removeEventListener('keydown', onKeyDown, true);\n      document.removeEventListener('keyup', onKeyUp, true);\n"));
});

test('dismiss closes an open tip once and cancels a pending one', () => {
  const { control, clock, events } = tooltip();
  control.pointerOver(trigger('Close'), spot());
  control.dismiss();
  assert.equal(clock.pending.size, 0);
  control.keyDown(pressed('Tab'));
  control.focusIn(trigger('Close'), true);
  control.dismiss();
  control.dismiss();
  assert.deepEqual(events, ['open Close', 'close']);
});
