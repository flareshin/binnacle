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
