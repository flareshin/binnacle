import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AppStateStore, dataDirChanges, openTabsIn, LEGACY_STATE_FILE, loggedDelayedSave, MAX_ARCHIVED_WORKTREES, SELECTION_SAVE_DELAY_MS, STATE_FILE, type SaveTimer } from '../src/main/appStateStore.ts';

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

test('the dragged diff drawer height persists; a stored height out of range is clamped and one that is not a number reads as unset', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.equal(store.state().diffDrawerHeight, null);
  store.setDiffDrawerHeight(480);
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.equal(reloaded.state().diffDrawerHeight, 480);

  const stored = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  const readBack = (value: unknown) => {
    writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, diffDrawerHeight: value }));
    const tampered = new AppStateStore(dir);
    tampered.load();
    return tampered.state().diffDrawerHeight;
  };
  assert.deepEqual([readBack(10), readBack(99999), readBack(300.6), readBack('480'), readBack(null), readBack(Number.POSITIVE_INFINITY)], [220, 4320, 301, null, null, null]);
});

test('collapsed projects persist by root; a stored entry that is not an absolute path is dropped and duplicates read once', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.deepEqual(store.state().collapsedProjects, []);
  store.setProjectCollapsed('/Users/owner/git/app', true);
  store.setProjectCollapsed('/Users/owner/git/lib', true);
  store.setProjectCollapsed('/Users/owner/git/app', true);
  store.setProjectCollapsed('/Users/owner/git/lib', false);
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().collapsedProjects, ['/Users/owner/git/app']);

  const stored = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, collapsedProjects: ['/a', 'relative', 7, null, '/a', '/b'] }));
  const tampered = new AppStateStore(dir);
  tampered.load();
  assert.deepEqual(tampered.state().collapsedProjects, ['/a', '/b']);

  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, collapsedProjects: { '/a': true } }));
  const notAList = new AppStateStore(dir);
  notAList.load();
  assert.deepEqual(notAList.state().collapsedProjects, []);
});

test('archived worktrees persist by absolute path, read once each, and are bounded keeping the newest', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.deepEqual(store.state().archivedWorktrees, []);
  store.setWorktreeArchived('/wt/a', true);
  store.setWorktreeArchived('/wt/b', true);
  store.setWorktreeArchived('/wt/a', true);
  store.setWorktreeArchived('/wt/b', false);
  store.setWorktreeArchived('/wt/never-listed', false);
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().archivedWorktrees, ['/wt/a']);

  for (let index = 0; index < MAX_ARCHIVED_WORKTREES + 5; index++) store.setWorktreeArchived(`/wt/many-${index}`, true);
  const kept = store.state().archivedWorktrees;
  assert.equal(kept.length, MAX_ARCHIVED_WORKTREES);
  assert.equal(kept.at(-1), `/wt/many-${MAX_ARCHIVED_WORKTREES + 4}`);
  assert.equal(kept.includes('/wt/a'), false);
});

test('a stored archived list that is not a list of absolute paths is read defensively', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  store.setWorktreeArchived('/wt/a', true);
  const stored = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  const readBack = (value: unknown) => {
    writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, archivedWorktrees: value }));
    const tampered = new AppStateStore(dir);
    tampered.load();
    return tampered.state().archivedWorktrees;
  };
  assert.deepEqual(readBack(['/a', 'relative', 7, null, '/a', '/b', { path: '/c' }]), ['/a', '/b']);
  assert.deepEqual(readBack({ '/a': true }), []);
  assert.deepEqual(readBack('/a'), []);
  assert.deepEqual(readBack(null), []);
  const oversized = Array.from({ length: MAX_ARCHIVED_WORKTREES + 3 }, (_, index) => `/wt/${index}`);
  assert.deepEqual(readBack(oversized), oversized.slice(-MAX_ARCHIVED_WORKTREES));
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify((({ archivedWorktrees: _omitted, ...rest }) => rest)(stored)));
  const older = new AppStateStore(dir);
  older.load();
  assert.deepEqual(older.state().archivedWorktrees, []);
});

test('a stored credential helper pin with a bad digest, an unknown key or no file is dropped on load', (t) => {
  const dir = tempDir(t);
  const pinned = { file: '/Users/owner/.claude/settings.json', key: 'apiKeyHelper' as const, sha256: 'a'.repeat(64) };
  new AppStateStore(dir).pinCredentialHelper(pinned);
  const good = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8')).confirmedCredentialHelpers[0];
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
  assert.deepEqual(store.state().confirmedCredentialHelpers, [pinned]);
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
  assert.deepEqual(store.state().preferences, { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 5000, terminalScreenReader: false, checkForUpdates: true, noticeSound: true, editor: 'none' });
  store.confirmDataDirs({ KEEL_DATA_DIR: '/a' });
  store.setPreferences({ theme: 'dark', terminalFontFamily: 'JetBrains Mono', terminalFontSize: 16, terminalScrollback: 20_000, terminalScreenReader: true, checkForUpdates: false, noticeSound: true, editor: 'none' });
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().preferences, { theme: 'dark', terminalFontFamily: 'JetBrains Mono', terminalFontSize: 16, terminalScrollback: 20_000, terminalScreenReader: true, checkForUpdates: false, noticeSound: true, editor: 'none' });

  const stored = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  const tamperedPreferences = { theme: 'sepia', terminalFontFamily: 'Menlo"; } body { display: none', terminalFontSize: 16.5, terminalScrollback: 20_000, terminalScreenReader: 'on', checkForUpdates: 'no' };
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, preferences: tamperedPreferences }));
  const tampered = new AppStateStore(dir);
  assert.deepEqual(tampered.load(), { ok: true });
  assert.deepEqual(tampered.state().preferences, { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 20_000, terminalScreenReader: false, checkForUpdates: true, noticeSound: true, editor: 'none' });
  assert.equal(tampered.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/a' }), true);

  const { preferences: _absent, ...withoutPreferences } = stored;
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(withoutPreferences));
  const older = new AppStateStore(dir);
  assert.deepEqual(older.load(), { ok: true });
  assert.deepEqual(older.state().preferences, { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 5000, terminalScreenReader: false, checkForUpdates: true, noticeSound: true, editor: 'none' });
  assert.equal(older.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/a' }), true);
});

test('the last selection persists by worktree path and session id; a stored value of the wrong shape reads as none', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.equal(store.state().selection, null);
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId: '0f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10' });
  store.flush();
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

class FakeSaveTimer implements SaveTimer {
  scheduled: Array<{ run: () => void; delayMs: number; cleared: boolean }> = [];
  set(run: () => void, delayMs: number): unknown {
    const entry = { run, delayMs, cleared: false };
    this.scheduled.push(entry);
    return entry;
  }
  clear(handle: unknown): void {
    (handle as { cleared: boolean }).cleared = true;
  }
  live() {
    return this.scheduled.filter((entry) => !entry.cleared);
  }
  fire(): void {
    for (const entry of this.live()) {
      entry.cleared = true;
      entry.run();
    }
  }
}

function storedSelection(dir: string): unknown {
  try {
    return JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8')).selection;
  } catch {
    return undefined;
  }
}

test('a run of selection changes writes the file once, after a quiet delay, with the last selection', (t) => {
  const dir = tempDir(t);
  const timer = new FakeSaveTimer();
  const store = new AppStateStore(dir, { timer, failed: () => assert.fail('no write should fail') });
  store.load();
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId: null });
  store.setSelection({ worktreePath: '/Users/owner/git/lib', sessionId: null });
  assert.equal(storedSelection(dir), undefined);
  assert.equal(store.state().selection?.worktreePath, '/Users/owner/git/lib');
  assert.deepEqual(timer.live().map((entry) => entry.delayMs), [SELECTION_SAVE_DELAY_MS]);
  timer.fire();
  assert.deepEqual(storedSelection(dir), { worktreePath: '/Users/owner/git/lib', sessionId: null });
});

test('the same selection again schedules no write', (t) => {
  const dir = tempDir(t);
  const timer = new FakeSaveTimer();
  const store = new AppStateStore(dir, { timer, failed: () => assert.fail('no write should fail') });
  store.load();
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId: null });
  timer.fire();
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId: null });
  assert.equal(timer.live().length, 0);
});

test('a new session in the same worktree schedules a write of that session', (t) => {
  const dir = tempDir(t);
  const timer = new FakeSaveTimer();
  const store = new AppStateStore(dir, { timer, failed: () => assert.fail('no write should fail') });
  store.load();
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId: null });
  timer.fire();
  const sessionId = '0f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10';
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId });
  assert.equal(timer.live().length, 1);
  timer.fire();
  assert.deepEqual(storedSelection(dir), { worktreePath: '/Users/owner/git/app', sessionId });
});

test('a waiting selection is written at once by a flush at quit, and by any other change, and not again afterwards', (t) => {
  const dir = tempDir(t);
  const timer = new FakeSaveTimer();
  const store = new AppStateStore(dir, { timer, failed: () => assert.fail('no write should fail') });
  store.load();
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId: null });
  store.flush();
  assert.deepEqual(storedSelection(dir), { worktreePath: '/Users/owner/git/app', sessionId: null });
  assert.equal(timer.live().length, 0);

  store.setSelection({ worktreePath: '/Users/owner/git/lib', sessionId: null });
  store.markKeelSetupSeen();
  assert.deepEqual(storedSelection(dir), { worktreePath: '/Users/owner/git/lib', sessionId: null });
  assert.equal(timer.live().length, 0);
  rmSync(path.join(dir, STATE_FILE));
  store.flush();
  assert.equal(storedSelection(dir), undefined);
});

test('a delayed selection write that fails is reported, not thrown from the timer or from the flush at quit', (t) => {
  const dir = tempDir(t);
  const timer = new FakeSaveTimer();
  const failures: string[] = [];
  writeFileSync(path.join(dir, 'a-file'), '');
  const store = new AppStateStore(path.join(dir, 'a-file', 'deeper'), { timer, failed: (message) => failures.push(message) });
  store.setSelection({ worktreePath: '/Users/owner/git/app', sessionId: null });
  assert.doesNotThrow(() => timer.fire());
  assert.equal(failures.length, 1);
  assert.match(failures[0]!, /ENOTDIR|EEXIST/);
  store.setSelection({ worktreePath: '/Users/owner/git/lib', sessionId: null });
  assert.doesNotThrow(() => store.flush());
  assert.equal(failures.length, 2);
});

test('the app logs a failed delayed write and flushes the waiting selection after sessions close at quit, before the update step', () => {
  const index = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(index, /new AppStateStore\(dataDir, loggedDelayedSave\(log, path\.join\(dataDir, STATE_FILE\)\)\)/);
  assert.match(index, /beforeExit: async \(sessionsClosed\) => \{\n\s+flushState\(\);\n\s+await started\.finishConfirmationSave\(\);\n\s+const outcome = await installOnExit\(/);
  assert.match(index, /flushState: \(\) => appState\.flush\(\)/);
});

test('the logged delayed save names the state file and the failure', () => {
  const logged: Array<[string, unknown]> = [];
  loggedDelayedSave((event, fields) => logged.push([event, fields]), '/data/state.json').failed('EACCES');
  assert.deepEqual(logged, [['state.save_failed', { file: '/data/state.json', message: 'EACCES' }]]);
});

const CODEX_THREAD = '01a26d9e-9e66-7263-a188-580142d3960d';
const CODEX_TAB = '44444444-4444-4444-8444-444444444444';

function openSessionsLoaded(dir: string, openSessions: unknown[]): unknown[] {
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ version: 1, openSessions }));
  const store = new AppStateStore(dir);
  store.load();
  return store.state().openSessions;
}

test('an open Codex tab is kept with its thread id across a load, and the state file holds the id and no message text', (t) => {
  const dir = tempDir(t);
  const record = { sessionId: CODEX_TAB, worktreePath: '/Users/owner/git/app', kind: 'codex' as const, label: 'Codex 1', codexThreadId: CODEX_THREAD };
  const store = new AppStateStore(dir);
  store.load();
  store.rememberOpenSession(record);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8')).openSessions, [
    { sessionId: CODEX_TAB, worktreePath: '/Users/owner/git/app', kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD },
  ]);

  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().openSessions, [record]);
});

test('a Codex record without a usable thread id is dropped on load, and so is a chat or terminal record that carries one', (t) => {
  const dir = tempDir(t);
  const codex = { sessionId: CODEX_TAB, worktreePath: '/Users/owner/git/app', kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD };
  const claudeTab = { sessionId: '55555555-5555-4555-8555-555555555555', worktreePath: '/Users/owner/git/app', label: 'Chat 1' };
  const { codexThreadId: _id, ...withoutId } = codex;
  const dropped = [
    withoutId,
    { ...codex, codexThreadId: '' },
    { ...codex, codexThreadId: 'thread-9' },
    { ...codex, codexThreadId: '01A26D9E-9E66-7263-A188-580142D3960D' },
    { ...codex, codexThreadId: `-${CODEX_THREAD.slice(1)}` },
    { ...codex, codexThreadId: '--last' },
    { ...codex, codexThreadId: 42 },
    { ...codex, byTool: 'yes' },
    { ...claudeTab, kind: 'chat', byTool: true },
    { ...claudeTab, kind: 'chat', codexThreadId: CODEX_THREAD },
    { ...claudeTab, kind: 'terminal', codexThreadId: CODEX_THREAD },
  ];
  assert.deepEqual(openSessionsLoaded(dir, dropped), []);
  assert.deepEqual(openSessionsLoaded(dir, [...dropped, { ...codex, byTool: true }, { ...claudeTab, kind: 'chat' }]), [{ ...codex, byTool: true }, { ...claudeTab, kind: 'chat' }]);
});

test('an open-session record of any kind needs a label of 1 to 80 characters, and a terminal and a chat record are both kept', (t) => {
  const dir = tempDir(t);
  const codex = { sessionId: CODEX_TAB, worktreePath: '/Users/owner/git/app', kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD };
  const terminal = { sessionId: '55555555-5555-4555-8555-555555555555', worktreePath: '/Users/owner/git/app', kind: 'terminal', label: 'Agent terminal 1' };
  const chat = { sessionId: '77777777-7777-4777-8777-777777777777', worktreePath: '/Users/owner/git/app', kind: 'chat', label: 'x'.repeat(80) };
  const dropped = [
    { ...codex, label: '' },
    { ...codex, label: 'x'.repeat(81) },
    { ...codex, label: 7 },
    { ...terminal, label: '' },
    { ...chat, label: 'x'.repeat(81) },
    { ...chat, label: null },
    { ...chat, kind: 'shell' },
  ];
  assert.deepEqual(openSessionsLoaded(dir, dropped), []);
  assert.deepEqual(openSessionsLoaded(dir, [...dropped, terminal, chat, { ...codex, label: 'y'.repeat(80) }]), [terminal, chat, { ...codex, label: 'y'.repeat(80) }]);
});

test('the tab list hands a Codex tab to the state file with its thread id, and a chat without one', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  const tabs = openTabsIn(store);
  tabs.opened({ sessionId: CODEX_TAB, cwd: '/Users/owner/git/app', kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD });
  tabs.opened({ sessionId: '55555555-5555-4555-8555-555555555555', cwd: '/Users/owner/git/app', kind: 'chat', label: 'Chat 1' });
  assert.deepEqual(store.state().openSessions, [
    { sessionId: CODEX_TAB, worktreePath: '/Users/owner/git/app', kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD },
    { sessionId: '55555555-5555-4555-8555-555555555555', worktreePath: '/Users/owner/git/app', kind: 'chat', label: 'Chat 1' },
  ]);
  tabs.closed(CODEX_TAB);
  assert.deepEqual(store.state().openSessions.map((record) => record.sessionId), ['55555555-5555-4555-8555-555555555555']);
});

test('the registry rows binnacle last saw persist, and a stored value of another shape reads as never seen', (t) => {
  const dir = tempDir(t);
  const store = new AppStateStore(dir);
  store.load();
  assert.equal(store.state().lastSeenRegistryRows, null);
  store.rememberRegistryRows({ 'acme/web-app': { gate: 'code', auto_merge: 'false' } });
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().lastSeenRegistryRows, { 'acme/web-app': { gate: 'code', auto_merge: 'false' } });

  const stored = JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ ...stored, lastSeenRegistryRows: ['acme/web-app'] }));
  const tampered = new AppStateStore(dir);
  tampered.load();
  assert.equal(tampered.state().lastSeenRegistryRows, null);
});
