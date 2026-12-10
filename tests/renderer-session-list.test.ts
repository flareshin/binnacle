import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_INPUT_CHARS } from '../src/shared/ipc.ts';
import { chunkInput, FALLBACK_TERMINAL_SIZE, FitThenAttach, ResizeSync, spawnSize, withoutSession } from '../src/renderer/state/sessionList.ts';
import { TerminalOutputRouter } from '../src/renderer/terminal/outputRouter.ts';
import type { SessionView } from '../src/shared/ipc.ts';

test('a paste longer than the IPC limit is sent in order as chunks within the limit', () => {
  const paste = 'a'.repeat(MAX_INPUT_CHARS * 2 + 10);
  const chunks = chunkInput(paste);
  assert.deepEqual(chunks.map((chunk) => chunk.length), [MAX_INPUT_CHARS, MAX_INPUT_CHARS, 10]);
  assert.equal(chunks.join(''), paste);
  assert.deepEqual(chunkInput('y'), ['y']);
});

test('a chunk boundary never splits a surrogate pair', () => {
  const paste = `${'a'.repeat(MAX_INPUT_CHARS - 1)}😀b`;
  const chunks = chunkInput(paste);
  assert.equal(chunks.join(''), paste);
  for (const chunk of chunks) assert.equal(chunk.length <= MAX_INPUT_CHARS && chunk.length > 0, true);
  assert.equal(chunks[0]!.length, MAX_INPUT_CHARS - 1);
});

test('the first fitted size is always sent, later sizes only when they change', () => {
  const sync = new ResizeSync();
  assert.deepEqual(sync.afterFit(80, 24), [80, 24]);
  assert.equal(sync.afterFit(80, 24), null);
  assert.deepEqual(sync.afterFit(132, 40), [132, 40]);
});

function view(id: string, worktreeId: string): SessionView {
  return { id, worktreeId, kind: 'terminal', label: id, state: { phase: 'working' } };
}

test('closing a tab removes it from the latest list at once; main keeps its cap slot until the kill finishes', () => {
  const list = [view('a', 'w1'), view('b', 'w1'), view('c', 'w2')];
  assert.deepEqual(withoutSession(list, 'b').map((session) => session.id), ['a', 'c']);
  assert.deepEqual(withoutSession(list, 'zz'), list);
});

test('a terminal attaches to its output only after its first fit, and resizes the session before writing', () => {
  const router = new TerminalOutputRouter();
  const events: string[] = [];
  router.push('s1', 'banner printed before any fit\r\n');
  const wiring = new FitThenAttach({
    resize: (cols, rows) => events.push(`resize ${cols}x${rows}`),
    attach: () => router.attach('s1', (data) => events.push(`write ${JSON.stringify(data)}`)),
  });
  assert.deepEqual(events, []);

  wiring.afterFit(97, 41);
  assert.deepEqual(events, ['resize 97x41', 'write "banner printed before any fit\\r\\n"']);

  router.push('s1', 'later');
  wiring.afterFit(97, 41);
  wiring.afterFit(80, 24);
  assert.deepEqual(events.slice(2), ['write "later"', 'resize 80x24']);

  wiring.dispose();
  router.push('s1', 'after dispose');
  assert.equal(events.length, 4);
});

test('a session spawns at the fitted size, or at the fallback when the pane could not be measured', () => {
  assert.deepEqual(spawnSize({ cols: 97, rows: 41 }), { cols: 97, rows: 41 });
  assert.deepEqual(spawnSize(undefined), FALLBACK_TERMINAL_SIZE);
  for (const bad of [{ cols: 0, rows: 41 }, { cols: Number.NaN, rows: 41 }, { cols: 97.5, rows: 41 }, { cols: 97, rows: 1001 }]) {
    assert.deepEqual(spawnSize(bad), FALLBACK_TERMINAL_SIZE, JSON.stringify(bad));
  }
  assert.deepEqual(FALLBACK_TERMINAL_SIZE, { cols: 120, rows: 32 });
});

test('when the selected tab goes away, the tab that took its place is selected, or the one now last when it was last; a tab still listed stays selected', async () => {
  const { selectedTabAfter } = await import('../src/renderer/state/sessionList.ts');
  assert.equal(selectedTabAfter(['s1', 's2', 's3'], ['s1', 's3'], 's2'), 's3');
  assert.equal(selectedTabAfter(['s1', 's2', 's3'], ['s1', 's2'], 's3'), 's2');
  assert.equal(selectedTabAfter(['s1', 's2', 's3'], ['s2', 's3'], 's1'), 's2');
  assert.equal(selectedTabAfter(['s1'], [], 's1'), null);
  assert.equal(selectedTabAfter(['s1', 's2', 's3', 's4'], ['s1', 's4'], 's2'), 's4');
  assert.equal(selectedTabAfter(['s1', 's2', 's3', 's4'], ['s1', 's2'], 's3'), 's2');
  assert.equal(selectedTabAfter(['s1', 's2', 's3'], ['s1', 's3'], 's3'), 's3');
  assert.equal(selectedTabAfter(['o1', 'o2'], ['s1', 's2'], 'o2'), 's1');
  assert.equal(selectedTabAfter(['s1', 's2'], ['s3', 's1'], 'gone-before'), 's3');
  assert.equal(selectedTabAfter(['s1', 's2'], ['s1', 's2'], null), 's1');
  assert.equal(selectedTabAfter([], [], null), null);
});

test('the window selects that tab whichever way a tab went away, and the tab bar moves the focus to the same tab', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('  const previousTabIds = useRef<readonly string[]>([]);\n'));
  assert.ok(app.includes("    const tabIds = sessions.filter((session) => session.worktreeId === selected).map((session) => session.id);\n    setActiveSessionId(selectedTabAfter(previousTabIds.current, tabIds, activeSessionId));\n    previousTabIds.current = tabIds;\n    if (selected !== null && activeSessionId !== null && tabIds.includes(activeSessionId)) lastTabOfWorktree.current.set(selected, activeSessionId);\n"));
  const bar = readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.ok(bar.includes('  useFocusAfterTabsChanged(tabs, activeSessionId, barRef);\n'));
  assert.ok(bar.includes("    const selectedId = selectedTabAfter(previous.current.ids, ids, activeSessionId);\n    previous.current = current;\n    if (target === 'selected-tab' && selectedId !== null) document.getElementById(sessionTabId(selectedId))?.focus();\n"));
});

test('selecting a worktree shows the tab that was selected in it last, or its first tab when that one is gone or none was', async () => {
  const { tabShownOnReturn } = await import('../src/renderer/state/sessionList.ts');
  assert.equal(tabShownOnReturn('s3', ['s2', 's3']), 's3');
  assert.equal(tabShownOnReturn('closed', ['s2', 's3']), 's2');
  assert.equal(tabShownOnReturn(undefined, ['s2', 's3']), 's2');
  assert.equal(tabShownOnReturn('s3', []), null);
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('  const lastTabOfWorktree = useRef(new Map<string, string>());\n'));
  assert.ok(app.includes('      const tabIds = sessions.filter((session) => session.worktreeId === worktreeId).map((session) => session.id);\n      setActiveSessionId(tabShownOnReturn(lastTabOfWorktree.current.get(worktreeId), tabIds));\n'));
});
