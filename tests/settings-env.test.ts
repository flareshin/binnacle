import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { SettingsFinding } from '../src/shared/ipc.ts';
import { isForbiddenEnvName, scanSettings, settingsSources, watchSettings } from '../src/main/settingsEnv.ts';

function tempLayout(t: test.TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const userDir = path.join(dir, 'home', '.claude');
  const worktree = path.join(dir, 'worktree');
  mkdirSync(userDir, { recursive: true });
  mkdirSync(worktree);
  const files = settingsSources([userDir], worktree);
  const write = (file: string, settings: unknown) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof settings === 'string' ? settings : JSON.stringify(settings));
  };
  return { userDir, worktree, files, write, local: path.join(worktree, '.claude', 'settings.local.json') };
}

test('the forbidden names are NODE_OPTIONS, PATH, KEEL_*, KEEL_TEST_* and DYLD_*', () => {
  for (const name of ['NODE_OPTIONS', 'PATH', 'KEEL_DATA_DIR', 'KEEL_TEST_ALLOW', 'DYLD_INSERT_LIBRARIES', 'node_options', 'Path']) {
    assert.equal(isForbiddenEnvName(name), true, name);
  }
  for (const name of ['CLAUDE_CODE_PLUGIN_DIRS', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'NODE_ENV', 'MYPATH', 'KEELX']) {
    assert.equal(isForbiddenEnvName(name), false, name);
  }
});

test('the sources are user, project and local settings, in that order', () => {
  assert.deepEqual(settingsSources(['/Users/o/.claude', '/cfg'], '/repos/wt'), [
    '/Users/o/.claude/settings.json',
    '/cfg/settings.json',
    '/repos/wt/.claude/settings.json',
    '/repos/wt/.claude/settings.local.json',
  ]);
});

test('missing files and allowed env names pass the scan', (t) => {
  const layout = tempLayout(t);
  assert.equal(scanSettings(layout.files), null);
  layout.write(path.join(layout.userDir, 'settings.json'), { env: { CLAUDE_CODE_PLUGIN_DIRS: '/x' }, model: 'opus' });
  layout.write(path.join(layout.worktree, '.claude', 'settings.json'), { permissions: {} });
  assert.equal(scanSettings(layout.files), null);
});

test('a forbidden env in any source refuses with its file and variable', (t) => {
  const layout = tempLayout(t);
  layout.write(layout.local, { env: { FOO: '1', NODE_OPTIONS: '--require /tmp/x.js' } });
  assert.deepEqual(scanSettings(layout.files), { kind: 'forbidden_env', file: layout.local, variable: 'NODE_OPTIONS' });

  const user = path.join(layout.userDir, 'settings.json');
  layout.write(user, { env: { DYLD_INSERT_LIBRARIES: '/tmp/x.dylib' } });
  assert.deepEqual(scanSettings(layout.files), { kind: 'forbidden_env', file: user, variable: 'DYLD_INSERT_LIBRARIES' });
});

test('an unparseable settings file fails closed', (t) => {
  const layout = tempLayout(t);
  layout.write(layout.local, '{ "env": { "PATH": ');
  assert.deepEqual(scanSettings(layout.files), { kind: 'unreadable', file: layout.local, detail: 'not valid JSON' });
  layout.write(layout.local, { env: ['PATH'] });
  assert.deepEqual(scanSettings(layout.files), { kind: 'unreadable', file: layout.local, detail: 'env is not an object' });
});

function waitForFinding(): { promise: Promise<SettingsFinding>; onFinding: (finding: SettingsFinding) => void } {
  let onFinding!: (finding: SettingsFinding) => void;
  const promise = new Promise<SettingsFinding>((resolve) => (onFinding = resolve));
  return { promise, onFinding };
}

test('the watcher reports a forbidden env written after it starts, then stops watching', async (t) => {
  const layout = tempLayout(t);
  const found = waitForFinding();
  let calls = 0;
  const dispose = watchSettings(layout.files, (finding) => {
    calls++;
    found.onFinding(finding);
  }, { intervalMs: 20 });
  t.after(dispose);
  layout.write(layout.local, { env: { KEEL_TEST_BYPASS: '1' } });
  assert.deepEqual(await found.promise, { kind: 'forbidden_env', file: layout.local, variable: 'KEEL_TEST_BYPASS' });
  layout.write(layout.local, { env: { PATH: '/evil' } });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(calls, 1);
});

test('the watcher reports a forbidden env already present at start on its first tick', async (t) => {
  const layout = tempLayout(t);
  layout.write(layout.local, { env: { PATH: '/evil' } });
  let finding: SettingsFinding | null = null;
  const dispose = watchSettings(layout.files, (found) => (finding = found), { intervalMs: 10_000 });
  t.after(dispose);
  assert.deepEqual(finding, { kind: 'forbidden_env', file: layout.local, variable: 'PATH' });
});

test('the watcher ignores allowed changes and tolerates one half-written tick', async (t) => {
  const layout = tempLayout(t);
  const findings: SettingsFinding[] = [];
  let reads = 0;
  const texts = ['{"env":', '{"env":{"FOO":"1"}}'];
  const dispose = watchSettings([layout.local], (finding) => findings.push(finding), {
    intervalMs: 10,
    read: () => texts[Math.min(reads++, texts.length - 1)]!,
    signature: () => String(reads),
  });
  t.after(dispose);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(findings, []);
});

test('the watcher stops the session when a file stays unparseable', async (t) => {
  const layout = tempLayout(t);
  const found = waitForFinding();
  const dispose = watchSettings(layout.files, found.onFinding, { intervalMs: 20 });
  t.after(dispose);
  layout.write(layout.local, 'not json');
  assert.deepEqual(await found.promise, { kind: 'unreadable', file: layout.local, detail: 'not valid JSON' });
});
