import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_INPUT_CHARS } from '../src/shared/ipc.ts';
import { chunkInput, ResizeSync, withoutSession } from '../src/renderer/state/sessionList.ts';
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
  return { id, worktreeId, label: id, state: { phase: 'working' } };
}

test('closing a tab removes it from the latest list at once; main keeps its cap slot until the kill finishes', () => {
  const list = [view('a', 'w1'), view('b', 'w1'), view('c', 'w2')];
  assert.deepEqual(withoutSession(list, 'b').map((session) => session.id), ['a', 'c']);
  assert.deepEqual(withoutSession(list, 'zz'), list);
});
