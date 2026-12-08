import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AppStateStore, dataDirChanges, LEGACY_STATE_FILE, STATE_FILE } from '../src/main/appStateStore.ts';

function tempDir(t: test.TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-state-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the data directories are confirmed for the exact values the owner saw, and the choice persists', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  assert.deepEqual(store.load(), { ok: true });
  assert.equal(store.dataDirsConfirmedFor({}), false);
  store.confirmDataDirs({ KEEL_DATA_DIR: '/a' });
  assert.equal(store.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/a' }), true);

  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.equal(reloaded.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/a' }), true);
  assert.equal(reloaded.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/b' }), false);
  assert.equal(reloaded.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/a', CLAUDE_CONFIG_DIR: '/c' }), false);
  assert.equal(reloaded.dataDirsConfirmedFor({}), false);
  assert.equal(path.basename(reloaded.file), STATE_FILE);
});

test('spawn records in the stage 2 observed.json are still read, so earlier sessions can be reaped', (t) => {
  const dir = tempDir(t);
  const record = { pid: 4242, startedAt: 'Mon Dec 7 05:24:01 2026', sessionId: 's1' };
  writeFileSync(path.join(dir, LEGACY_STATE_FILE), JSON.stringify({ version: 1, dataDirsConfirmedAt: '2026-12-07T10:00:00.000Z', lastSeenDataDirs: {}, spawned: [record] }));
  const store = new AppStateStore(dir);
  assert.deepEqual(store.load(), { ok: true });
  assert.deepEqual(store.state().spawned, [record]);
  assert.equal(store.dataDirsConfirmedFor({}), false);
});

test('a changed data directory is reported once against the last seen values', (t) => {
  const dir = tempDir(t);
  const first = new AppStateStore(dir);
  first.load();
  assert.deepEqual(first.seeDataDirs({ KEEL_DATA_DIR: '/a' }), []);

  const second = new AppStateStore(dir);
  second.load();
  assert.deepEqual(second.seeDataDirs({ KEEL_DATA_DIR: '/b', CLAUDE_CONFIG_DIR: '/c' }), [
    { name: 'KEEL_DATA_DIR', previous: '/a', current: '/b' },
    { name: 'CLAUDE_CONFIG_DIR', previous: null, current: '/c' },
  ]);

  const third = new AppStateStore(dir);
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
  const store = new AppStateStore(tempDir(t));
  store.load();
  store.addSpawn({ pid: 10, startedAt: 'Mon Dec 7 05:24:01 2026', sessionId: 's1' });
  store.addSpawn({ pid: 11, startedAt: 'Mon Dec 7 05:24:02 2026', sessionId: 's2' });
  store.addSpawn({ pid: 10, startedAt: 'Mon Dec 7 05:25:00 2026', sessionId: 's3' });
  assert.deepEqual(store.state().spawned.map((record) => record.sessionId), ['s2', 's3']);
  store.removeSpawn(11);
  store.clearSpawns();
  assert.deepEqual(store.state().spawned, []);
});

test('the base a worktree was created from persists by worktree path and can be forgotten', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.equal(store.worktreeBase('/repos/web-app-feat'), null);
  store.recordWorktreeBase('/repos/web-app-feat', 'refs/remotes/origin/release');
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.equal(reloaded.worktreeBase('/repos/web-app-feat'), 'refs/remotes/origin/release');
  reloaded.forgetWorktreeBase('/repos/web-app-feat');
  assert.equal(reloaded.worktreeBase('/repos/web-app-feat'), null);
});

test('pane widths persist per side; a missing, out-of-range or non-integer stored width reads as the default', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.deepEqual(store.state().paneWidths, { sidebar: null, gate: null });
  store.setPaneWidth('sidebar', 300);
  store.setPaneWidth('gate', 340);
  store.setPaneWidth('gate', null);
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().paneWidths, { sidebar: 300, gate: null });

  const stored = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, paneWidths: { sidebar: 9999, gate: 300.5 } }));
  const tampered = new AppStateStore(dir);
  tampered.load();
  assert.deepEqual(tampered.state().paneWidths, { sidebar: null, gate: null });
});

test('a stored credential helper pin with a bad digest, an unknown key or no file is dropped on load', (t) => {
  const dir = tempDir(t);
  const good = { file: '/Users/owner/.claude/settings.json', key: 'apiKeyHelper', sha256: 'a'.repeat(64) };
  writeFileSync(
    path.join(dir, STATE_FILE),
    JSON.stringify({
      version: 1,
      confirmedCredentialHelpers: [
        good,
        { ...good, sha256: 'A'.repeat(64) },
        { ...good, sha256: 'a'.repeat(63) },
        { ...good, sha256: 'g'.repeat(64) },
        { ...good, key: 'policyHelper' },
        { ...good, key: 'headersHelper' },
        { key: 'awsAuthRefresh', sha256: 'b'.repeat(64) },
        'apiKeyHelper',
        null,
      ],
    }),
  );
  const store = new AppStateStore(dir);
  store.load();
  assert.deepEqual(store.state().confirmedCredentialHelpers, [good]);
});

test('the keel setup sheet is marked seen once and survives a reload; only a stored true counts', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.equal(store.state().keelSetupSeen, false);
  store.markKeelSetupSeen();
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.equal(reloaded.state().keelSetupSeen, true);

  const stored = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, keelSetupSeen: 'yes' }));
  const tampered = new AppStateStore(dir);
  tampered.load();
  assert.equal(tampered.state().keelSetupSeen, false);
});

test('preferences persist; each missing or out-of-range stored field reads as its default without losing the others', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.deepEqual(store.state().preferences, { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 5000, checkForUpdates: true });
  store.confirmDataDirs({ KEEL_DATA_DIR: '/a' });
  store.setPreferences({ theme: 'dark', terminalFontFamily: 'JetBrains Mono', terminalFontSize: 16, terminalScrollback: 20_000, checkForUpdates: false });
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().preferences, { theme: 'dark', terminalFontFamily: 'JetBrains Mono', terminalFontSize: 16, terminalScrollback: 20_000, checkForUpdates: false });

  const stored = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  const tamperedPreferences = { theme: 'sepia', terminalFontFamily: 'Menlo"; } body { display: none', terminalFontSize: 16.5, terminalScrollback: 20_000, checkForUpdates: 'no' };
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, preferences: tamperedPreferences }));
  const tampered = new AppStateStore(dir);
  assert.deepEqual(tampered.load(), { ok: true });
  assert.deepEqual(tampered.state().preferences, { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 20_000, checkForUpdates: true });
  assert.equal(tampered.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/a' }), true);

  const { preferences: _absent, ...withoutPreferences } = stored;
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(withoutPreferences));
  const older = new AppStateStore(dir);
  assert.deepEqual(older.load(), { ok: true });
  assert.deepEqual(older.state().preferences, { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 5000, checkForUpdates: true });
  assert.equal(older.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/a' }), true);
});

test('the last selection persists by worktree path and session id; a stored value of the wrong shape reads as none', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.equal(store.state().selection, null);
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId: '0f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10' });
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().selection, { worktreePath: '/Users/owner/git/app', sessionId: '0f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10' });

  const file = path.join(dir, STATE_FILE);
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  for (const selection of [
    { worktreePath: 'relative/app', sessionId: null },
    { worktreePath: '/Users/owner/git/app', sessionId: '../../etc' },
    { worktreePath: 42, sessionId: null },
    'w1',
  ]) {
    writeFileSync(file, JSON.stringify({ ...stored, selection }));
    const bad = new AppStateStore(dir);
    bad.load();
    assert.equal(bad.state().selection, null, JSON.stringify(selection));
    assert.equal(bad.state().keelSetupSeen, stored.keelSetupSeen);
  }
  writeFileSync(file, JSON.stringify({ ...stored, selection: { worktreePath: '/Users/owner/git/app', sessionId: null } }));
  const noTab = new AppStateStore(dir);
  noTab.load();
  assert.deepEqual(noTab.state().selection, { worktreePath: '/Users/owner/git/app', sessionId: null });
});
