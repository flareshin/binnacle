import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isKeelMissing, KEEL_README_COMMANDS, type KeelCheckView } from '../src/shared/keelSetup.ts';
import {
  detectKeel,
  JQ_CANDIDATES,
  KEEL_SETUP_COMMANDS,
  LINK_CHECK_EXIT_MEANINGS,
  linkCheckArgv,
  nodeVersionArgv,
  openTerminalArgv,
  type CommandRun,
  type KeelProbeDeps,
} from '../src/main/keelSetup.ts';
import { keelPluginEnabled } from '../src/main/settingsEnv.ts';

const HOME = '/Users/owner';
const ENV = { HOME, PATH: '/opt/homebrew/bin:/usr/bin', KEEL_DATA_DIR: '/Users/owner/.claude', KEEL_OVERLAY_DIR: '/Users/owner/git/keel-overlay' };

interface ProbeWorld {
  executables: Set<string>;
  existing: Set<string>;
  pluginEnabled: boolean;
  linkCheck: CommandRun;
  nodeVersion: CommandRun;
}

function installedWorld(): ProbeWorld {
  return {
    executables: new Set(['/Users/owner/.claude/bin/keel', '/Users/owner/git/keel/bin/link', '/usr/bin/jq']),
    existing: new Set(['/Users/owner/git/keel/.git']),
    pluginEnabled: true,
    linkCheck: { exitCode: 0, stdout: '{"actions":[],"problems":[]}\n' },
    nodeVersion: { exitCode: 0, stdout: 'v26.12.1\n' },
  };
}

function probe(world: ProbeWorld) {
  const runs: Array<{ file: string; args: readonly string[]; env: Readonly<Record<string, string>> }> = [];
  const settingsRead: string[] = [];
  const deps: KeelProbeDeps = {
    home: HOME,
    env: ENV,
    nodePath: '/opt/homebrew/bin/node',
    isExecutable: async (file) => world.executables.has(file),
    pathExists: (file) => world.existing.has(file),
    pluginEnabled: (file) => {
      settingsRead.push(file);
      return world.pluginEnabled;
    },
    run: async (file, args, env) => {
      runs.push({ file, args, env });
      if (file.endsWith('/bin/link')) return world.linkCheck;
      return world.nodeVersion;
    },
  };
  return { deps, runs, settingsRead };
}

function byId(checks: KeelCheckView[]): Record<string, { ok: boolean; detail: string }> {
  return Object.fromEntries(checks.map((check) => [check.id, { ok: check.ok, detail: check.detail }]));
}

test('the setup command table is pinned: link --check from the fixed checkout, node --version, and open -a Terminal on the bundled script', () => {
  assert.deepEqual(KEEL_SETUP_COMMANDS, {
    linkCheck: ['<home>/git/keel/bin/link', '--check'],
    nodeVersion: ['<pinned node>', '--version'],
    openTerminal: ['/usr/bin/open', '-a', 'Terminal', '<bundled keel-install.command>'],
  });
  assert.deepEqual(linkCheckArgv(HOME), ['/Users/owner/git/keel/bin/link', '--check']);
  assert.deepEqual(nodeVersionArgv('/opt/homebrew/bin/node'), ['/opt/homebrew/bin/node', '--version']);
  assert.deepEqual(openTerminalArgv('/Applications/binnacle.app/Contents/Resources/keel-install.command'), [
    '/usr/bin/open',
    '-a',
    'Terminal',
    '/Applications/binnacle.app/Contents/Resources/keel-install.command',
  ]);
  assert.deepEqual(JQ_CANDIDATES, ['/opt/homebrew/bin/jq', '/usr/local/bin/jq', '/usr/bin/jq']);
  assert.deepEqual(LINK_CHECK_EXIT_MEANINGS, { 0: 'no drift', 1: 'drift', 2: 'usage error', 3: 'refused', 70: 'internal error' });
});

test('an installed keel passes all six checks in order and is not missing', async () => {
  const { deps, runs, settingsRead } = probe(installedWorld());
  const detection = await detectKeel(deps);
  assert.deepEqual(detection.checks.map((check) => check.id), ['checkout', 'cli', 'plugin', 'link', 'node', 'jq']);
  assert.deepEqual(
    detection.checks.map((check) => check.ok),
    [true, true, true, true, true, true],
  );
  assert.equal(detection.missing, false);
  assert.equal(detection.cliPath, '/Users/owner/.claude/bin/keel');
  assert.equal(byId(detection.checks).node!.detail, 'v26.12.1');
  assert.deepEqual(settingsRead, ['/Users/owner/.claude/settings.json']);
  const linkRun = runs.find((run) => run.file === '/Users/owner/git/keel/bin/link');
  assert.deepEqual(linkRun?.args, ['--check']);
  assert.equal(linkRun?.env, ENV);
});

test('keel is missing when the CLI, the plugin or bin/link --check fails, and only then', async () => {
  const failures: Array<[string, (world: ProbeWorld) => void]> = [
    ['cli', (world) => world.executables.delete('/Users/owner/.claude/bin/keel')],
    ['plugin', (world) => (world.pluginEnabled = false)],
    ['link', (world) => (world.linkCheck = { exitCode: 1, stdout: '{"actions":[],"problems":[{"kind":"settings-drift"}]}' })],
    ['link', (world) => (world.linkCheck = { exitCode: 3, stdout: '' })],
    ['link', (world) => (world.linkCheck = { exitCode: null, stdout: '', failure: 'keel call timed out' })],
  ];
  for (const [id, fail] of failures) {
    const world = installedWorld();
    fail(world);
    const detection = await detectKeel(probe(world).deps);
    assert.equal(detection.missing, true, id);
    assert.equal(byId(detection.checks)[id]!.ok, false, id);
  }

  const displayOnly: Array<[string, (world: ProbeWorld) => void]> = [
    ['node', (world) => (world.nodeVersion = { exitCode: 0, stdout: 'v22.11.0\n' })],
    ['node', (world) => (world.nodeVersion = { exitCode: null, stdout: '', failure: 'ENOENT' })],
    ['jq', (world) => world.executables.delete('/usr/bin/jq')],
  ];
  for (const [id, fail] of displayOnly) {
    const world = installedWorld();
    fail(world);
    const detection = await detectKeel(probe(world).deps);
    assert.equal(byId(detection.checks)[id]!.ok, false, id);
    assert.equal(detection.missing, false, `${id} is shown but does not make keel missing`);
  }
});

test('without a checkout, bin/link is not run and both the checkout and link checks are missing', async () => {
  const world = installedWorld();
  world.existing.clear();
  world.executables.delete('/Users/owner/git/keel/bin/link');
  const { deps, runs } = probe(world);
  const detection = await detectKeel(deps);
  assert.equal(runs.some((run) => run.file.endsWith('/bin/link')), false);
  assert.deepEqual(byId(detection.checks).checkout, { ok: false, detail: 'not found at /Users/owner/git/keel' });
  assert.equal(byId(detection.checks).link!.ok, false);
  assert.equal(detection.missing, true);
});

test('the link check names its exit code; node and jq name what they found', async () => {
  const world = installedWorld();
  world.linkCheck = { exitCode: 1, stdout: '' };
  world.nodeVersion = { exitCode: 0, stdout: 'v23.9.0\n' };
  world.executables.delete('/usr/bin/jq');
  const checks = byId((await detectKeel(probe(world).deps)).checks);
  assert.equal(checks.link!.detail, 'exit 1 (drift)');
  assert.equal(checks.node!.detail, 'v23.9.0 (needs 24 or newer)');
  assert.equal(checks.jq!.detail, `not found in ${JQ_CANDIDATES.join(', ')}`);
});

test('isKeelMissing reads only the CLI, plugin and link checks', () => {
  const checks = (ok: Record<string, boolean>): KeelCheckView[] =>
    ['checkout', 'cli', 'plugin', 'link', 'node', 'jq'].map((id) => ({ id: id as KeelCheckView['id'], label: id, ok: ok[id] ?? true, detail: '' }));
  assert.equal(isKeelMissing(checks({})), false);
  assert.equal(isKeelMissing(checks({ checkout: false, node: false, jq: false })), false);
  for (const id of ['cli', 'plugin', 'link']) assert.equal(isKeelMissing(checks({ [id]: false })), true, id);
  assert.equal(isKeelMissing([]), true);
});

test('the plugin check is exactly enabledPlugins["keel@keel"] === true, and an unreadable file counts as not enabled', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-plugin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'settings.json');
  assert.equal(keelPluginEnabled(file), false);
  const cases: Array<[string, boolean]> = [
    ['{"enabledPlugins":{"keel@keel":true}}', true],
    ['{"enabledPlugins":{"keel@keel":"true"}}', false],
    ['{"enabledPlugins":{"keel@keel":false}}', false],
    ['{"enabledPlugins":{"other@keel":true}}', false],
    ['{"enabledPlugins":[]}', false],
    ['{}', false],
    ['not json', false],
    ['', false],
  ];
  for (const [text, expected] of cases) {
    writeFileSync(file, text);
    assert.equal(keelPluginEnabled(file), expected, text);
  }
  mkdirSync(path.join(dir, 'folder.json'));
  assert.equal(keelPluginEnabled(path.join(dir, 'folder.json')), false);
});

test('the copied commands are the README install commands', () => {
  assert.equal(
    KEEL_README_COMMANDS,
    'git clone https://github.com/flareshin/keel ~/git/keel\ncd ~/git/keel\nclaude plugin marketplace add ~/git/keel\nclaude plugin install keel@keel\nbin/link --plugin\nbin/link --write --plugin\nbin/link --check',
  );
});
