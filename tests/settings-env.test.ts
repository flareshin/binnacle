import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { SettingsFinding } from '../src/shared/ipc.ts';
import { ALLOWED_SETTINGS_ENV_NAMES, isAllowedSettingsEnvName, PLUGIN_DIRS_NAME, scanSettings, settingsSources, watchSettings, type SettingsPolicy } from '../src/main/settingsEnv.ts';

const KEEL_HOOK_ENVIRONMENT_NAME = /^(?:NODE_OPTIONS|PATH|KEEL_[A-Z0-9_]*|DYLD_[A-Z0-9_]*)$/;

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
  const user = path.join(userDir, 'settings.json');
  const policy = (confirmedPluginDirs: string | null = null): SettingsPolicy => ({ userFiles: [user], confirmedPluginDirs });
  return { userDir, worktree, files, write, user, policy, local: path.join(worktree, '.claude', 'settings.local.json') };
}

test('the settings env allowlist is exact, case-sensitive and has no prefixes', () => {
  assert.deepEqual(ALLOWED_SETTINGS_ENV_NAMES, [
    'ANTHROPIC_DEFAULT_SONNET_MODEL',
    'ANTHROPIC_DEFAULT_OPUS_MODEL',
    'ANTHROPIC_DEFAULT_HAIKU_MODEL',
    'ANTHROPIC_MODEL',
    'CLAUDE_CODE_DISABLE_SHELL_HEAD_START',
    'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE',
    'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH',
    'CLAUDE_CODE_PLUGIN_DIRS',
    'CLAUDE_CODE_PLUGIN_DIR_WATCH',
    'CLAUDE_CODE_STRICT_INLINE_SHELL_RM_PROMPT',
  ]);
  for (const name of ['HOME', 'NODE_OPTIONS', 'PATH', 'KEEL_DATA_DIR', 'DYLD_INSERT_LIBRARIES', 'anthropic_model', 'ANTHROPIC_MODEL_X', 'ANTHROPIC_', 'NODE_ENV', 'FOO']) {
    assert.equal(isAllowedSettingsEnvName(name), false, name);
  }
});

test('every allowed name fails keel hook-environment regex, and every name keel refuses binnacle refuses too', () => {
  for (const name of ALLOWED_SETTINGS_ENV_NAMES) assert.doesNotMatch(name, KEEL_HOOK_ENVIRONMENT_NAME, name);
  for (const name of ['NODE_OPTIONS', 'PATH', 'KEEL_', 'KEEL_DATA_DIR', 'KEEL_TEST_APPROVER_KEY', 'DYLD_INSERT_LIBRARIES']) {
    assert.match(name, KEEL_HOOK_ENVIRONMENT_NAME);
    assert.equal(isAllowedSettingsEnvName(name), false, name);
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
  assert.equal(scanSettings(layout.files, layout.policy()), null);
  layout.write(layout.user, { env: { ANTHROPIC_MODEL: 'opus', CLAUDE_CODE_PLUGIN_DIR_WATCH: '1' }, model: 'opus' });
  layout.write(path.join(layout.worktree, '.claude', 'settings.json'), { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' }, permissions: {} });
  assert.equal(scanSettings(layout.files, layout.policy()), null);
});

test('any name outside the allowlist refuses with its file and variable, HOME included', (t) => {
  const layout = tempLayout(t);
  layout.write(layout.local, { env: { ANTHROPIC_MODEL: 'opus', FOO: '1' } });
  assert.deepEqual(scanSettings(layout.files, layout.policy()), { kind: 'forbidden_env', file: layout.local, variable: 'FOO' });
  layout.write(layout.local, { env: { anthropic_model: 'opus' } });
  assert.deepEqual(scanSettings(layout.files, layout.policy()), { kind: 'forbidden_env', file: layout.local, variable: 'anthropic_model' });

  layout.write(layout.user, { env: { HOME: '/tmp/fake-home' } });
  assert.deepEqual(scanSettings(layout.files, layout.policy()), { kind: 'forbidden_env', file: layout.user, variable: 'HOME' });
});

test('CLAUDE_CODE_PLUGIN_DIRS is refused in a project or local file', (t) => {
  const layout = tempLayout(t);
  const project = path.join(layout.worktree, '.claude', 'settings.json');
  layout.write(project, { env: { [PLUGIN_DIRS_NAME]: '/agent/plugins' } });
  assert.deepEqual(scanSettings(layout.files, layout.policy('/agent/plugins')), { kind: 'forbidden_env', file: project, variable: PLUGIN_DIRS_NAME });
});

test('CLAUDE_CODE_PLUGIN_DIRS in the user file must equal the last owner-confirmed value', (t) => {
  const layout = tempLayout(t);
  layout.write(layout.user, { env: { [PLUGIN_DIRS_NAME]: '/Users/o/plugins' } });
  assert.equal(scanSettings(layout.files, layout.policy('/Users/o/plugins')), null);
  assert.deepEqual(scanSettings(layout.files, layout.policy(null)), { kind: 'plugin_dirs_unconfirmed', file: layout.user, value: '/Users/o/plugins' });
  assert.deepEqual(scanSettings(layout.files, layout.policy('/Users/o/other')), { kind: 'plugin_dirs_unconfirmed', file: layout.user, value: '/Users/o/plugins' });
  layout.write(layout.user, { env: { [PLUGIN_DIRS_NAME]: ['/a'] } });
  assert.deepEqual(scanSettings(layout.files, layout.policy('/a')), { kind: 'unreadable', file: layout.user, detail: `${PLUGIN_DIRS_NAME} is not a string` });
});

test('an unparseable settings file fails closed', (t) => {
  const layout = tempLayout(t);
  layout.write(layout.local, '{ "env": { "PATH": ');
  assert.deepEqual(scanSettings(layout.files, layout.policy()), { kind: 'unreadable', file: layout.local, detail: 'not valid JSON' });
  layout.write(layout.local, { env: ['PATH'] });
  assert.deepEqual(scanSettings(layout.files, layout.policy()), { kind: 'unreadable', file: layout.local, detail: 'env is not an object' });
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
  const dispose = watchSettings(layout.files, layout.policy, (finding) => {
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
  const dispose = watchSettings(layout.files, layout.policy, (found) => (finding = found), { intervalMs: 10_000 });
  t.after(dispose);
  assert.deepEqual(finding, { kind: 'forbidden_env', file: layout.local, variable: 'PATH' });
});

test('the watcher ignores allowed changes and tolerates one half-written tick', async (t) => {
  const layout = tempLayout(t);
  const findings: SettingsFinding[] = [];
  let reads = 0;
  const texts = ['{"env":', '{"env":{"ANTHROPIC_MODEL":"opus"}}'];
  const dispose = watchSettings([layout.local], layout.policy, (finding) => findings.push(finding), {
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
  const dispose = watchSettings(layout.files, layout.policy, found.onFinding, { intervalMs: 20 });
  t.after(dispose);
  layout.write(layout.local, 'not json');
  assert.deepEqual(await found.promise, { kind: 'unreadable', file: layout.local, detail: 'not valid JSON' });
});

test('the watcher stops a session when HOME appears in a settings file', async (t) => {
  const layout = tempLayout(t);
  const found = waitForFinding();
  const dispose = watchSettings(layout.files, layout.policy, found.onFinding, { intervalMs: 20 });
  t.after(dispose);
  layout.write(layout.local, { env: { HOME: '/tmp/agent-home' } });
  assert.deepEqual(await found.promise, { kind: 'forbidden_env', file: layout.local, variable: 'HOME' });
});

test('the watcher stops a session when the user plugin dirs change from the confirmed value', async (t) => {
  const layout = tempLayout(t);
  layout.write(layout.user, { env: { [PLUGIN_DIRS_NAME]: '/Users/o/plugins' } });
  const found = waitForFinding();
  const dispose = watchSettings(layout.files, () => layout.policy('/Users/o/plugins'), found.onFinding, { intervalMs: 20 });
  t.after(dispose);
  layout.write(layout.user, { env: { [PLUGIN_DIRS_NAME]: '/tmp/agent-plugins' } });
  assert.deepEqual(await found.promise, { kind: 'plugin_dirs_unconfirmed', file: layout.user, value: '/tmp/agent-plugins' });
});
