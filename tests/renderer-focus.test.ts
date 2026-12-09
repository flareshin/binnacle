import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { KeyboardEvent } from 'react';
import { focusAfterTabsChanged, observeStripAndTabs } from '../src/renderer/state/tabFocus.ts';
import { menuKeyAction, moveRovingFocus } from '../src/renderer/state/rovingFocus.ts';
import { createdSessionToFocus } from '../src/renderer/state/sessionList.ts';
import { startTicking, type TickTimer } from '../src/renderer/chat/chatView.ts';

interface FakeItem {
  name: string;
  disabled: boolean;
  focused: number;
  matches(selector: string): boolean;
  focus(): void;
}

function item(name: string, disabled = false): FakeItem {
  return {
    name,
    disabled,
    focused: 0,
    matches(selector) {
      return selector === ':disabled' && this.disabled;
    },
    focus() {
      this.focused++;
    },
  };
}

function keyOn(items: FakeItem[], target: unknown, key: string) {
  let prevented = 0;
  const event = {
    key,
    target,
    currentTarget: { querySelectorAll: (selector: string) => (selector === '[role="tab"]' ? items : []) },
    preventDefault: () => prevented++,
  } as unknown as KeyboardEvent<HTMLElement>;
  const index = moveRovingFocus(event, '[role="tab"]', 'horizontal');
  return { index, prevented, focused: items.filter((candidate) => candidate.focused > 0).map((candidate) => candidate.name) };
}

test('an arrow, Home or End on an item moves focus to the item it names, wraps at the ends, skips disabled items and stops the page from scrolling', () => {
  const tabs = () => [item('a'), item('b'), item('c')];
  let list = tabs();
  assert.deepEqual(keyOn(list, list[0], 'ArrowRight'), { index: 1, prevented: 1, focused: ['b'] });
  list = tabs();
  assert.deepEqual(keyOn(list, list[2], 'ArrowRight'), { index: 0, prevented: 1, focused: ['a'] });
  list = tabs();
  assert.deepEqual(keyOn(list, list[0], 'ArrowLeft'), { index: 2, prevented: 1, focused: ['c'] });
  list = tabs();
  assert.deepEqual(keyOn(list, list[1], 'Home'), { index: 0, prevented: 1, focused: ['a'] });
  list = tabs();
  assert.deepEqual(keyOn(list, list[0], 'End'), { index: 2, prevented: 1, focused: ['c'] });
  list = [item('a'), item('b', true), item('c')];
  assert.deepEqual(keyOn(list, list[0], 'ArrowRight'), { index: 1, prevented: 1, focused: ['c'] });
});

test('a key that is not a step, or a key on something that is not one of the items, moves nothing and leaves the key alone', () => {
  let list = [item('a'), item('b')];
  assert.deepEqual(keyOn(list, list[0], 'ArrowDown'), { index: null, prevented: 0, focused: [] });
  list = [item('a'), item('b')];
  assert.deepEqual(keyOn(list, list[0], 'Enter'), { index: null, prevented: 0, focused: [] });
  list = [item('a'), item('b')];
  assert.deepEqual(keyOn(list, item('close button'), 'ArrowRight'), { index: null, prevented: 0, focused: [] });
});

test('closing the tab that held focus moves focus to the tab that becomes selected, or to the first empty-state button when none is left', () => {
  assert.equal(focusAfterTabsChanged(['s1', 's2'], ['s2'], true), 'selected-tab');
  assert.equal(focusAfterTabsChanged(['s1'], [], true), 'empty-state-action');
  assert.equal(focusAfterTabsChanged(['s1', 's2'], ['s2'], false), null);
  assert.equal(focusAfterTabsChanged(['s1'], ['s1', 's2'], true), null);
  assert.equal(focusAfterTabsChanged(['s1', 's2'], ['s3'], true), null);
  assert.equal(focusAfterTabsChanged(['s1'], ['s1'], true), null);
});

test('the tab strip watches its own box and each tab, so a tab whose label grows refreshes the edge fade', () => {
  const observed: unknown[] = [];
  const strip = { children: ['tab 1', 'tab 2'] } as unknown as HTMLElement;
  observeStripAndTabs(strip, { observe: (target: unknown) => void observed.push(target) } as unknown as ResizeObserver);
  assert.deepEqual(observed, [strip, 'tab 1', 'tab 2']);
  const bar = readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.ok(bar.includes('    observeStripAndTabs(element, observer);'));
  assert.ok(bar.includes("useScrollEdges<HTMLDivElement>(tabs.map((session) => session.id).join('\\n'))"));
});

test('Escape in the new session menu closes it back to its button, Tab closes it and lets focus move on, and the arrows move inside it', () => {
  assert.equal(menuKeyAction('Escape'), 'close-to-button');
  assert.equal(menuKeyAction('Tab'), 'close');
  assert.equal(menuKeyAction('ArrowDown'), 'move');
  assert.equal(menuKeyAction('a'), 'move');
  const menu = readFileSync(new URL('../src/renderer/components/NewSessionMenu.tsx', import.meta.url), 'utf8');
  assert.match(menu, /const action = menuKeyAction\(event\.key\);\n\s+if \(action === 'close-to-button'\) \{\n\s+event\.preventDefault\(\);\n\s+closeToButton\(\);\n\s+return;\n\s+\}\n\s+if \(action === 'close'\) \{\n\s+menuRef\.current\?\.hidePopover\?\.\(\);\n\s+return;\n\s+\}/);
});

test('a session made from the empty state gets focus once it is the selected, rendered one, through the existing focus signal', () => {
  assert.equal(createdSessionToFocus('s2', 's2', ['s1', 's2']), true);
  assert.equal(createdSessionToFocus('s2', 's1', ['s1', 's2']), false);
  assert.equal(createdSessionToFocus('s2', 's2', ['s1']), false);
  assert.equal(createdSessionToFocus(null, 's2', ['s2']), false);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /if \(!createdSessionToFocus\(focusCreated, activeSessionId, sessions\.map\(\(session\) => session\.id\)\)\) return;\n\s+setFocusCreated\(null\);\n\s+setFocusSignal\(\(count\) => count \+ 1\);/);
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.ok(area.includes('onCreate={(kind) => create(kind, FOCUS_CREATED)}'));
});

test('the working clock ticks on an interval and its stop clears exactly that interval', () => {
  const set: Array<{ run: () => void; ms: number }> = [];
  const cleared: unknown[] = [];
  const timer: TickTimer = {
    set: (run, ms) => set.push({ run, ms }),
    clear: (handle) => void cleared.push(handle),
  };
  let ticks = 0;
  const stop = startTicking(() => ticks++, 1000, timer);
  assert.deepEqual(set.map((entry) => entry.ms), [1000]);
  set[0]!.run();
  assert.equal(ticks, 1);
  assert.deepEqual(cleared, []);
  stop();
  assert.deepEqual(cleared, [1]);
  const view = readFileSync(new URL('../src/renderer/chat/ChatView.tsx', import.meta.url), 'utf8');
  assert.ok(view.includes('  useEffect(() => startTicking(() => setNow(Date.now()), WORKING_TICK_MS), []);'));
});
