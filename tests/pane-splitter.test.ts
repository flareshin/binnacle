import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTsx } from './helpers/renderTsx.ts';

const { PaneSplitter } = await importTsx<{ PaneSplitter: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/PaneSplitter.tsx');

function render(side: 'sidebar' | 'gate', width: number, max: number): string {
  return renderToStaticMarkup(createElement(PaneSplitter, { side, width, max, onResize: (px: number) => px, onCommit: () => {}, onReset: () => {} }));
}

test('a pane splitter is a focusable vertical separator that reports its width, minimum and maximum', () => {
  const sidebar = render('sidebar', 260, 300);
  assert.match(sidebar, /role="separator"/);
  assert.match(sidebar, /aria-orientation="vertical"/);
  assert.match(sidebar, /aria-label="Resize sidebar"/);
  assert.match(sidebar, /aria-valuemin="210"/);
  assert.match(sidebar, /aria-valuemax="300"/);
  assert.match(sidebar, /aria-valuenow="260"/);
  assert.match(sidebar, /tabindex="0"/);
  assert.match(render('gate', 288, 360), /aria-label="Resize gate panel"[^>]*aria-valuemin="248"/);
});

test('the splitters sit on the pane edges like the diff drawer handle and share its hover and focus colour', async () => {
  const css = await readFile(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.pane-resize \{[^}]*position: absolute;[^}]*cursor: col-resize;[^}]*touch-action: none;/);
  assert.match(css, /\.pane-resize-sidebar \{[^}]*left: calc\(var\(--sidebar-width\) - 4px\)/);
  assert.match(css, /\.pane-resize-gate \{[^}]*right: calc\(var\(--gate-width\) - 4px\)/);
  assert.match(css, /\.pane-resize:hover,\s*\.pane-resize:focus-visible \{[^}]*var\(--border-strong\)/);
});

const { PaneSplitterControl, KEY_COMMIT_DELAY_MS } = await import('../src/renderer/state/paneSplitterControl.ts');
const { paneWidthActions } = await import('../src/renderer/state/paneWidthActions.ts');
const { ElementWidthTracker } = await import('../src/renderer/state/elementWidth.ts');

function fakeTimers() {
  const pending = new Map<number, { run: () => void; ms: number }>();
  let next = 0;
  return {
    pending,
    timers: {
      set: (run: () => void, ms: number) => {
        next += 1;
        pending.set(next, { run, ms });
        return next;
      },
      clear: (id: unknown) => void pending.delete(id as number),
    },
    fire: () => {
      for (const [id, timer] of [...pending]) {
        pending.delete(id);
        timer.run();
      }
    },
  };
}

function splitter(side: 'sidebar' | 'gate', width: number, max = side === 'sidebar' ? 320 : 360) {
  const resized: number[] = [];
  const committed: number[] = [];
  let resets = 0;
  const clock = fakeTimers();
  const min = side === 'sidebar' ? 210 : 248;
  const control = new PaneSplitterControl(
    {
      side,
      width,
      max,
      onResize: (px: number) => {
        const clamped = Math.min(max, Math.max(min, px));
        resized.push(clamped);
        return clamped;
      },
      onCommit: (px: number) => void committed.push(px),
      onReset: () => void (resets += 1),
    },
    clock.timers,
  );
  return { control, resized, committed, clock, resets: () => resets };
}

test('dragging the sidebar splitter right grows the sidebar; dragging the gate splitter left grows the gate panel; release commits the last width once', () => {
  const sidebar = splitter('sidebar', 248);
  assert.equal(sidebar.control.pointerDown(100, 0), true);
  sidebar.control.pointerMove(130);
  sidebar.control.pointerMove(150);
  assert.deepEqual(sidebar.resized, [278, 298]);
  assert.deepEqual(sidebar.committed, []);
  sidebar.control.pointerUp();
  sidebar.control.pointerUp();
  assert.deepEqual(sidebar.committed, [298]);

  const gate = splitter('gate', 288);
  gate.control.pointerDown(1000, 0);
  gate.control.pointerMove(960);
  gate.control.pointerMove(400);
  gate.control.pointerUp();
  assert.deepEqual(gate.resized, [328, 360]);
  assert.deepEqual(gate.committed, [360]);
});

test('a right-button press or a release with no move does not resize or commit', () => {
  const { control, resized, committed } = splitter('sidebar', 248);
  assert.equal(control.pointerDown(100, 2), false);
  control.pointerMove(200);
  control.pointerUp();
  control.pointerDown(100, 0);
  control.pointerUp();
  assert.deepEqual(resized, []);
  assert.deepEqual(committed, []);
});

test('arrow keys step 16 px toward the pane they grow: ArrowRight grows the sidebar, ArrowLeft grows the gate panel; other keys are not handled', () => {
  const cases: Array<['sidebar' | 'gate', string, number]> = [
    ['sidebar', 'ArrowRight', 264],
    ['sidebar', 'ArrowLeft', 232],
    ['gate', 'ArrowLeft', 304],
    ['gate', 'ArrowRight', 272],
  ];
  for (const [side, key, expected] of cases) {
    const { control, resized } = splitter(side, side === 'sidebar' ? 248 : 288);
    assert.equal(control.keyDown(key), true, `${side} ${key}`);
    assert.deepEqual(resized, [expected], `${side} ${key}`);
  }
  const { control, resized } = splitter('sidebar', 248);
  for (const key of ['ArrowUp', 'ArrowDown', 'Enter', 'a']) assert.equal(control.keyDown(key), false, key);
  assert.deepEqual(resized, []);
});

test('Home goes to the pane minimum and End to the current maximum', () => {
  const sidebar = splitter('sidebar', 260, 300);
  sidebar.control.keyDown('Home');
  sidebar.control.keyDown('End');
  assert.deepEqual(sidebar.resized, [210, 300]);
  const gate = splitter('gate', 300, 340);
  gate.control.keyDown('Home');
  gate.control.keyDown('End');
  assert.deepEqual(gate.resized, [248, 340]);
});

test('a burst of key presses steps from the latest width, not the width of the last render', () => {
  const { control, resized } = splitter('gate', 288);
  control.keyDown('ArrowLeft');
  control.keyDown('ArrowLeft');
  control.keyDown('ArrowLeft');
  assert.deepEqual(resized, [304, 320, 336]);
});

test('key presses persist once on keyup with the latest width, not on every press', () => {
  const { control, committed, clock } = splitter('gate', 288);
  control.keyDown('ArrowLeft');
  control.keyDown('ArrowLeft');
  assert.deepEqual(committed, []);
  control.keyUp('ArrowLeft');
  assert.deepEqual(committed, [320]);
  control.keyUp('ArrowLeft');
  clock.fire();
  assert.deepEqual(committed, [320]);
});

test('with no keyup, the latest width persists after a short delay or when the splitter loses focus', () => {
  const delayed = splitter('sidebar', 248);
  delayed.control.keyDown('ArrowRight');
  delayed.control.keyDown('ArrowRight');
  assert.deepEqual([...delayed.clock.pending.values()].map((timer) => timer.ms), [KEY_COMMIT_DELAY_MS]);
  delayed.clock.fire();
  assert.deepEqual(delayed.committed, [280]);

  const blurred = splitter('sidebar', 248);
  blurred.control.keyDown('End');
  blurred.control.flush();
  assert.deepEqual(blurred.committed, [320]);
  assert.equal(blurred.clock.pending.size, 0);
});

test('double-click resets the pane and drops a width not yet persisted', () => {
  const { control, committed, clock, resets } = splitter('sidebar', 248);
  control.keyDown('ArrowRight');
  control.doubleClick();
  assert.equal(resets(), 1);
  control.keyUp('ArrowRight');
  clock.fire();
  assert.deepEqual(committed, []);
});

test('App pane actions: resize clamps and shows the width without persisting, commit persists, reset shows and persists the default', () => {
  let stored = { sidebar: 300 as number | null, gate: null as number | null };
  const persisted: Array<[string, number | null]> = [];
  const actions = paneWidthActions({
    workspaceWidth: 1200,
    tracks: { sidebar: 300, gate: 288 },
    update: (change) => void (stored = change(stored)),
    persist: (side, px) => void persisted.push([side, px]),
  });
  assert.equal(actions.max('gate'), 360);
  assert.equal(actions.max('sidebar'), 320);
  assert.equal(actions.resize('gate', 999), 360);
  assert.equal(actions.resize('sidebar', 100), 210);
  assert.deepEqual(stored, { sidebar: 210, gate: 360 });
  assert.deepEqual(persisted, []);
  actions.commit('gate', 360);
  assert.deepEqual(persisted, [['gate', 360]]);
  actions.reset('sidebar');
  assert.deepEqual(stored, { sidebar: null, gate: 360 });
  assert.deepEqual(persisted, [['gate', 360], ['sidebar', null]]);
});

test('the workspace width follows whichever element is attached, so a remounted workspace is observed again', () => {
  const observers: Array<{ observed: unknown[]; disconnected: boolean; report: (width: number) => void }> = [];
  const widths: number[] = [];
  const tracker = new ElementWidthTracker((report: (width: number) => void) => {
    const observer = { observed: [] as unknown[], disconnected: false, report };
    observers.push(observer);
    return { observe: (element: unknown) => void observer.observed.push(element), disconnect: () => void (observer.disconnected = true) };
  }, (width: number) => void widths.push(width));
  const first = { name: 'first' };
  const second = { name: 'second' };
  tracker.attach(first as unknown as Element);
  tracker.attach(first as unknown as Element);
  assert.equal(observers.length, 1);
  observers[0]!.report(1400);
  tracker.attach(null);
  assert.equal(observers[0]!.disconnected, true);
  tracker.attach(second as unknown as Element);
  assert.equal(observers.length, 2);
  assert.deepEqual(observers[1]!.observed, [second]);
  observers[1]!.report(1920);
  assert.deepEqual(widths, [1400, 1920]);
});
