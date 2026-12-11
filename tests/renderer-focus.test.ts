import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { KeyboardEvent } from 'react';
import { focusAfterTabsChanged, focusPlace, observeStripAndTabs } from '../src/renderer/state/tabFocus.ts';
import { menuKeyAction, moveRovingFocus } from '../src/renderer/state/rovingFocus.ts';
import { closedTabFocus, sessionReadyForFocus, tabCommandCarriesFocusIntoContent } from '../src/renderer/state/sessionList.ts';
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

test('closing the tab that held focus moves focus to the tab that becomes selected, or to the empty state when none is left', () => {
  assert.equal(focusAfterTabsChanged({ ids: ['s1', 's2'], selectedId: 's1' }, { ids: ['s2'], selectedId: 's1' }, 'lost'), 'selected-tab');
  assert.equal(focusAfterTabsChanged({ ids: ['s1'], selectedId: 's1' }, { ids: [], selectedId: 's1' }, 'lost'), 'empty-state');
  assert.equal(focusAfterTabsChanged({ ids: ['s1', 's2'], selectedId: 's1' }, { ids: ['s2'], selectedId: 's1' }, 'elsewhere'), null);
  assert.equal(focusAfterTabsChanged({ ids: ['s1'], selectedId: 's1' }, { ids: ['s1', 's2'], selectedId: 's2' }, 'lost'), null);
  assert.equal(focusAfterTabsChanged({ ids: ['s1', 's2'], selectedId: 's1' }, { ids: ['s3'], selectedId: 's3' }, 'lost'), null);
  assert.equal(focusAfterTabsChanged({ ids: ['s1'], selectedId: 's1' }, { ids: ['s1'], selectedId: 's1' }, 'lost'), null);
});

test('when the selected tab closes while focus sits on another, now stale, tab button, focus moves to the tab that becomes selected', () => {
  assert.equal(focusAfterTabsChanged({ ids: ['s1', 's2', 's3'], selectedId: 's2' }, { ids: ['s1', 's3'], selectedId: 's2' }, 'tab'), 'selected-tab');
});

test('a tab selected by Select Tab N, Next Tab or Previous Tab takes focus when focus was on a tab button or was lost, and never when it was elsewhere', () => {
  const before = { ids: ['s1', 's2', 's3'], selectedId: 's1' };
  const after = { ids: ['s1', 's2', 's3'], selectedId: 's3' };
  assert.equal(focusAfterTabsChanged(before, after, 'tab'), 'selected-tab');
  assert.equal(focusAfterTabsChanged(before, after, 'lost'), 'selected-tab');
  assert.equal(focusAfterTabsChanged(before, after, 'elsewhere'), null);
  assert.equal(focusAfterTabsChanged(before, before, 'tab'), null);
});

test('a selection that does not move from one listed tab to another moves no focus: the first selection at launch, a selected id not listed yet, a new tab', () => {
  assert.equal(focusAfterTabsChanged({ ids: ['s1', 's2'], selectedId: null }, { ids: ['s1', 's2'], selectedId: 's2' }, 'lost'), null);
  assert.equal(focusAfterTabsChanged({ ids: ['s1', 's2'], selectedId: 's1' }, { ids: ['s1', 's2'], selectedId: 's9' }, 'lost'), null);
  assert.equal(focusAfterTabsChanged({ ids: ['s1'], selectedId: 's1' }, { ids: ['s1', 's2'], selectedId: 's2' }, 'tab'), null);
});

test('focus is on a tab when it is on a tab button or its close button, lost when on nothing, the body or inside a hidden panel, and elsewhere otherwise', () => {
  const body = { closest: () => null };
  const asked: string[] = [];
  const element = (matching: string[]) => ({ closest: (selector: string) => (asked.push(selector), matching.includes(selector) ? ({} as Element) : null) });
  assert.equal(focusPlace(null, body), 'lost');
  assert.equal(focusPlace(body, body), 'lost');
  assert.equal(focusPlace(element(['[hidden]']), body), 'lost');
  assert.equal(focusPlace(element(['.session-tab']), body), 'tab');
  assert.equal(focusPlace(element([]), body), 'elsewhere');
  assert.deepEqual(asked, ['[hidden]', '[hidden]', '.session-tab', '[hidden]', '.session-tab']);
});

test('the tab bar decides focus on each change of its tabs or of the selected tab, from where focus is now', () => {
  const bar = readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.ok(bar.includes('  const previous = useRef<TabsSeen>(NO_TABS_SEEN);\n'));
  assert.ok(bar.includes('    const current: TabsSeen = { ids, selectedId: activeSessionId };\n'));
  assert.ok(bar.includes('    const target = focusAfterTabsChanged(previous.current, current, focusPlace(document.activeElement, document.body));\n'));
  assert.ok(bar.includes('    const selectedId = selectedTabAfter(previous.current.ids, ids, activeSessionId);\n'));
  assert.ok(bar.includes('    previous.current = current;\n'));
  assert.ok(bar.includes('  }, [idsKey, activeSessionId]);\n'));
});

test('the tab strip watches its own box and each tab, so a tab whose label grows refreshes the edge fade', () => {
  const observed: unknown[] = [];
  const strip = { children: ['tab 1', 'tab 2'] } as unknown as HTMLElement;
  observeStripAndTabs(strip, { observe: (target: unknown) => void observed.push(target) } as unknown as ResizeObserver);
  assert.deepEqual(observed, [strip, 'tab 1', 'tab 2']);
  const bar = readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.ok(bar.includes('    observeStripAndTabs(element, observer);'));
  assert.ok(bar.includes("useScrollEdges<HTMLDivElement>(tabs.map((session) => session.id).join('\\n'), revealSelectedTab)"));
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
  assert.equal(sessionReadyForFocus('s2', 's2', ['s1', 's2']), true);
  assert.equal(sessionReadyForFocus('s2', 's1', ['s1', 's2']), false);
  assert.equal(sessionReadyForFocus('s2', 's2', ['s1']), false);
  assert.equal(sessionReadyForFocus(null, 's2', ['s2']), false);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /if \(!sessionReadyForFocus\(sessionToFocus, activeSessionId, sessions\.map\(\(session\) => session\.id\)\)\) return;\n\s+setSessionToFocus\(null\);\n\s+setFocusSignal\(\(count\) => count \+ 1\);/);
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.equal(area.split('onCreate={create}').length - 1, 2, 'the tab bar menu and the empty session area both start a session that takes focus');
  assert.ok(area.includes('    props.onCreateSession(kind, spawnSize(measured));\n'));
  assert.ok(area.includes('        {(!worktreeSelected || tabs.length === 0) && (\n          <SessionEmptyState '), 'the empty session area is drawn only with no worktree or no tab');
  assert.ok(app.includes('    setActiveSessionId(result.session.id);\n    setSessionToFocus(result.session.id);\n'));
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

test('a tab closed with focus inside its content hands focus to the content of the tab selected next, once that tab is the selected one; with no tab left nothing is focused', () => {
  assert.equal(closedTabFocus('s1', 's1', ['s1', 's2']), 'pending');
  assert.equal(closedTabFocus('s1', 's1', ['s2']), 'pending');
  assert.equal(closedTabFocus('s1', 's2', ['s1', 's2']), 'pending');
  assert.equal(closedTabFocus('s1', 's2', ['s2']), 'content');
  assert.equal(closedTabFocus('s1', null, ['s2']), 'none');
  assert.equal(closedTabFocus('s1', null, []), 'none');
  assert.equal(closedTabFocus('s1', 's3', ['s2']), 'none');
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("    if (closedFromContent === null) return;\n    const focus = closedTabFocus(closedFromContent, activeSessionId, sessions.map((session) => session.id));\n    if (focus === 'pending') return;\n    setClosedFromContent(null);\n    if (focus === 'content') setFocusSignal((count) => count + 1);\n  }, [closedFromContent, activeSessionId, sessions]);\n"));
  assert.ok(app.includes('    async (sessionId: string, fromContent = false) => {\n      if (fromContent) setClosedFromContent(sessionId);\n      forgetSession(sessionId);\n'));
});

test('a command palette entry that names a tab hands focus to that tab', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('  const showSessionForUse = (worktreeId: string, sessionId: string) => {\n    setSessionToFocus(sessionId);\n    showSession(worktreeId, sessionId);\n  };\n'));
  assert.ok(app.includes("    else if (action.kind === 'session') showSessionForUse(action.worktreeId, action.sessionId);\n"), 'a palette entry that names a tab puts focus inside it, also when it is the tab already shown or one in another worktree');
});

test('Select Tab N, Show Next Tab and Show Previous Tab hand focus to the tab they show when focus was inside the content of the tab they hide', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("  const focusIsInContentOf = (sessionId: string | null) => sessionId !== null && (document.getElementById(sessionPanelId(sessionId))?.contains(document.activeElement) ?? false);\n"));
  assert.ok(app.includes('  const selectTabByCommand = (sessionId: string) => {\n    if (tabCommandCarriesFocusIntoContent(sessionId, activeSessionId, focusIsInContentOf(activeSessionId))) setSessionToFocus(sessionId);\n    setActiveSessionId(sessionId);\n  };\n'));
  assert.equal(tabCommandCarriesFocusIntoContent('s2', 's1', true), true);
  assert.equal(tabCommandCarriesFocusIntoContent('s2', 's1', false), false, 'focus on a tab button or elsewhere is not carried');
  assert.equal(tabCommandCarriesFocusIntoContent('s1', 's1', true), false, 'a command that selects the tab already shown hides nothing, so focus stays in its find bar or chat controls');
  assert.equal(tabCommandCarriesFocusIntoContent('s1', null, false), false);
  assert.ok(app.includes('      if (tab) selectTabByCommand(tab.id);\n'));
  assert.ok(app.includes('      if (next !== null) selectTabByCommand(next);\n'));
  assert.ok(app.includes('    const fromContent = focusIsInContentOf(session.id);\n'), 'Close Tab reads focus with the same check');
});
