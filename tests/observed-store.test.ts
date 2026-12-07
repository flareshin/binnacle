import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dataDirChanges, ObservedStore } from '../src/main/observedStore.ts';

function tempDir(t: test.TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-observed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the first launch is unconfirmed until Use these, and the choice persists', (t) => {
  const dir = tempDir(t);
  const store = new ObservedStore(dir);
  assert.deepEqual(store.load(), { ok: true });
  assert.equal(store.state().dataDirsConfirmedAt, null);
  store.confirmDataDirs(new Date('2026-12-07T10:00:00Z'));
  const reloaded = new ObservedStore(dir);
  reloaded.load();
  assert.equal(reloaded.state().dataDirsConfirmedAt, '2026-12-07T10:00:00.000Z');
});

test('a changed data directory is reported once against the last seen values', (t) => {
  const dir = tempDir(t);
  const first = new ObservedStore(dir);
  first.load();
  assert.deepEqual(first.seeDataDirs({ KEEL_DATA_DIR: '/a' }), []);

  const second = new ObservedStore(dir);
  second.load();
  assert.deepEqual(second.seeDataDirs({ KEEL_DATA_DIR: '/b', CLAUDE_CONFIG_DIR: '/c' }), [
    { name: 'KEEL_DATA_DIR', previous: '/a', current: '/b' },
    { name: 'CLAUDE_CONFIG_DIR', previous: null, current: '/c' },
  ]);

  const third = new ObservedStore(dir);
  third.load();
  assert.deepEqual(third.seeDataDirs({ KEEL_DATA_DIR: '/b', CLAUDE_CONFIG_DIR: '/c' }), []);
  assert.deepEqual(third.seeDataDirs(null), []);
  assert.deepEqual(JSON.parse(readFileSync(third.file, 'utf8')).lastSeenDataDirs, { KEEL_DATA_DIR: '/b', CLAUDE_CONFIG_DIR: '/c' });
});

test('unset and unread values never count as a change', () => {
  assert.deepEqual(dataDirChanges(null, { KEEL_DATA_DIR: '/a' }), []);
  assert.deepEqual(dataDirChanges({}, {}), []);
});

test('spawn records are added, replaced by pid and removed', (t) => {
  const store = new ObservedStore(tempDir(t));
  store.load();
  store.addSpawn({ pid: 10, startedAt: 'Mon Dec 7 05:24:01 2026', sessionId: 's1' });
  store.addSpawn({ pid: 11, startedAt: 'Mon Dec 7 05:24:02 2026', sessionId: 's2' });
  store.addSpawn({ pid: 10, startedAt: 'Mon Dec 7 05:25:00 2026', sessionId: 's3' });
  assert.deepEqual(store.state().spawned.map((record) => record.sessionId), ['s2', 's3']);
  store.removeSpawn(11);
  store.clearSpawns();
  assert.deepEqual(store.state().spawned, []);
});
