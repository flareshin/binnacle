import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isKeelMissing, keelChipText, keelLessBadge, KEEL_README_COMMANDS, type KeelCheckView, type KeelSetupView, type KeelUpdateView } from '../src/shared/keelSetup.ts';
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
import { claudeUserConfigDir, keelPluginDisabledIn, keelPluginEnabled, projectSettingsFiles } from '../src/main/settingsEnv.ts';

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
    openTerminal: ['/usr/bin/open', '-a', 'Terminal', '<bundled keel-install.command or keel-update.command>'],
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

async function linkReported(stdout: string, exitCode: number | null = 1): Promise<string[] | undefined> {
  const world = installedWorld();
  world.linkCheck = { exitCode, stdout };
  return (await detectKeel(probe(world).deps)).checks.find((check) => check.id === 'link')?.reported;
}

test('a drifted link check carries what bin/link printed, one line per problem and per pending change, and keeps its exit-code detail', async () => {
  const stdout =
    '{"actions":[{"op":"symlink","path":"/Users/owner/.claude/bin/keel"}],"problems":[{"kind":"settings-drift","path":"/Users/owner/.claude/settings.json","detail":"permissions.allow: live=3 merged=2 only_live=1 only_merged=0; permissions changed since the last --write (--force overwrites)"}]}\n';
  const world = installedWorld();
  world.linkCheck = { exitCode: 1, stdout };
  const link = (await detectKeel(probe(world).deps)).checks.find((check) => check.id === 'link')!;
  assert.equal(link.detail, 'exit 1 (drift)');
  assert.deepEqual(link.reported, [
    'settings-drift: /Users/owner/.claude/settings.json: permissions.allow: live=3 merged=2 only_live=1 only_merged=0; permissions changed since the last --write (--force overwrites)',
    'pending symlink: /Users/owner/.claude/bin/keel',
  ]);
});

test('output that is not the shape bin/link prints adds no line, and the check still reads as drift', async () => {
  for (const stdout of ['', 'not json', '[]', 'null', '{"problems":"x","actions":7}', '{"problems":[1,null,"x",{"kind":1,"path":"/p","detail":"d"},{"kind":"k","path":"/p"}],"actions":[{"op":"symlink"},{"path":"/p"}]}']) {
    assert.deepEqual(await linkReported(stdout), [], stdout);
  }
  const world = installedWorld();
  world.linkCheck = { exitCode: 1, stdout: 'not json' };
  const detection = await detectKeel(probe(world).deps);
  assert.equal(detection.status, 'link_drift');
  assert.equal(detection.checks.find((check) => check.id === 'link')!.detail, 'exit 1 (drift)');
});

test('reported lines are capped in number and length and carry no control character', async () => {
  const problems = Array.from({ length: 100 }, (_, index) => ({ kind: `k${index}`, path: '/p', detail: 'd' }));
  const many = await linkReported(JSON.stringify({ actions: [], problems }));
  assert.equal(many!.length, 7);
  assert.equal(many![0], 'k0: /p: d');
  assert.equal(many![6], 'and 94 more');
  const hostile = await linkReported(JSON.stringify({ actions: [], problems: [{ kind: 'a\u001b[31mb\nc', path: '/p\u0000q\u202e', detail: 'x'.repeat(5000) }] }));
  assert.equal(hostile!.length, 1);
  assert.equal(hostile![0]!.length, 300);
  assert.ok(hostile![0]!.startsWith('a [31mb c: /p q : xxx'), hostile![0]);
  assert.ok(hostile![0]!.endsWith('…'));
  assert.doesNotMatch(hostile![0]!, /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  const unseen = await linkReported(JSON.stringify({ actions: [], problems: [{ kind: 'k\u{e0041}', path: 'p\u00adq\u200dr', detail: 's\u2028t\u2029u\ufff9v\ud800w' }] }));
  assert.deepEqual(unseen, ['k : p q r: s t u v w']);
  const astral = await linkReported(JSON.stringify({ actions: [], problems: [{ kind: 'k', path: '/p', detail: '😀'.repeat(400) }] }));
  assert.equal([...astral![0]!].length, 300);
  assert.doesNotMatch(astral![0]!, /\p{Cs}/u);
});

test('only a finished run that exits 1 carries reported lines', async () => {
  const stdout = '{"actions":[],"problems":[{"kind":"k","path":"/p","detail":"d"}]}';
  assert.deepEqual(await linkReported(stdout, 1), ['k: /p: d']);
  for (const exitCode of [0, 2, 3, 70, null]) assert.equal(await linkReported(stdout, exitCode), undefined, String(exitCode));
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

test('the plugin check reads settings.json in the config dir sessions get: an absolute CLAUDE_CONFIG_DIR, else ~/.claude; KEEL_DATA_DIR plays no part', async () => {
  const cases: Array<[Record<string, string>, string]> = [
    [{ CLAUDE_CONFIG_DIR: '/x' }, '/x/settings.json'],
    [{ CLAUDE_CONFIG_DIR: '/x', KEEL_DATA_DIR: '/y' }, '/x/settings.json'],
    [{ KEEL_DATA_DIR: '/y' }, '/Users/owner/.claude/settings.json'],
    [{ CLAUDE_CONFIG_DIR: 'relative/dir' }, '/Users/owner/.claude/settings.json'],
    [{ CLAUDE_CONFIG_DIR: '' }, '/Users/owner/.claude/settings.json'],
  ];
  for (const [env, expected] of cases) {
    const { deps, settingsRead } = probe(installedWorld());
    await detectKeel({ ...deps, env: { HOME, PATH: '/usr/bin', ...env } });
    assert.deepEqual(settingsRead, [expected], JSON.stringify(env));
    assert.equal(claudeUserConfigDir(HOME, env), path.dirname(expected));
  }
});

test('CLAUDE_CONFIG_DIR=/x with no keel in /x counts as missing while ~/.claude enables keel', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const configDir = path.join(dir, 'x');
  mkdirSync(path.join(home, '.claude'), { recursive: true });
  mkdirSync(configDir);
  writeFileSync(path.join(home, '.claude', 'settings.json'), '{"enabledPlugins":{"keel@keel":true}}');
  const world = installedWorld();
  const { deps } = probe(world);
  const detection = await detectKeel({ ...deps, home, env: { HOME: home, PATH: '/usr/bin', CLAUDE_CONFIG_DIR: configDir }, pluginEnabled: (file) => keelPluginEnabled(file) });
  assert.equal(byId(detection.checks).plugin!.ok, false);
  assert.equal(byId(detection.checks).plugin!.detail, `not enabled in ${configDir}/settings.json`);
  assert.equal(detection.missing, true);
});

test('detection names its status: installed, not installed, or link drift only when the CLI and plugin pass and bin/link --check exits 1', async () => {
  const cases: Array<[string, (world: ProbeWorld) => void, string]> = [
    ['installed', () => {}, 'installed'],
    ['drift', (world) => (world.linkCheck = { exitCode: 1, stdout: '' }), 'link_drift'],
    ['drift with jq and the checkout absent', (world) => ((world.linkCheck = { exitCode: 1, stdout: '' }), world.executables.delete('/usr/bin/jq'), world.existing.clear()), 'link_drift'],
    ['refused', (world) => (world.linkCheck = { exitCode: 3, stdout: '' }), 'not_installed'],
    ['timeout', (world) => (world.linkCheck = { exitCode: null, stdout: '', failure: 'timed out' }), 'not_installed'],
    ['drift without plugin', (world) => ((world.linkCheck = { exitCode: 1, stdout: '' }), (world.pluginEnabled = false)), 'not_installed'],
    ['drift without CLI', (world) => ((world.linkCheck = { exitCode: 1, stdout: '' }), world.executables.delete('/Users/owner/.claude/bin/keel')), 'not_installed'],
  ];
  for (const [name, change, status] of cases) {
    const world = installedWorld();
    change(world);
    const detection = await detectKeel(probe(world).deps);
    assert.equal(detection.status, status, name);
    assert.equal(detection.missing, status !== 'installed', name);
  }
});

test('a project or local settings file disables keel with an own enabledPlugins["keel@keel"] that is not true, or an enabledPlugins that is not a plain object', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-project-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [project, local] = projectSettingsFiles(dir) as [string, string];
  assert.deepEqual([project, local], [path.join(dir, '.claude', 'settings.json'), path.join(dir, '.claude', 'settings.local.json')]);
  assert.equal(keelPluginDisabledIn([project, local]), null);
  mkdirSync(path.join(dir, '.claude'));
  const cases: Array<[string, boolean]> = [
    ['{"enabledPlugins":{"keel@keel":false}}', true],
    ['{"enabledPlugins":{"keel@keel":"false"}}', true],
    ['{"enabledPlugins":{"keel@keel":null}}', true],
    ['{"enabledPlugins":{"keel@keel":true}}', false],
    ['{"enabledPlugins":{"other@keel":false}}', false],
    ['{"enabledPlugins":[]}', true],
    ['{"enabledPlugins":null}', true],
    ['{"enabledPlugins":"keel@keel"}', true],
    ['{"enabledPlugins":3}', true],
    ['{"enabledPlugins":{}}', false],
    ['{}', false],
    ['not json', false],
  ];
  for (const [text, disabled] of cases) {
    writeFileSync(local, text);
    assert.equal(keelPluginDisabledIn([project, local]), disabled ? local : null, text);
  }
  writeFileSync(local, '{}');
  writeFileSync(project, '{"enabledPlugins":{"keel@keel":false}}');
  assert.equal(keelPluginDisabledIn([project, local]), project);
});

const readView = (status: 'installed' | 'not_installed' | 'link_drift', registry: Extract<KeelSetupView, { state: 'read' }>['registry']): KeelSetupView => ({
  state: 'read',
  checks: [],
  checkedAt: '2026-12-07T10:43:00.000Z',
  missing: status !== 'installed',
  status,
  registry,
  update: { kind: 'not_checked' },
  firstRun: false,
  dismissed: false,
  installAvailable: true,
  updateScriptAvailable: true,
});

test('an available update has its own chip, shown only when no missing-keel chip takes the place', () => {
  const withUpdate = (status: 'installed' | 'not_installed' | 'link_drift', update: KeelUpdateView) => ({ ...readView(status, { kind: 'none' }), update });
  const available: KeelUpdateView = { kind: 'available', head: 'a'.repeat(40), latest: 'b'.repeat(40) };
  assert.equal(keelChipText(withUpdate('installed', available)), 'keel: update available');
  assert.equal(keelChipText(withUpdate('not_installed', available)), 'keel: not installed');
  assert.equal(keelChipText(withUpdate('link_drift', available)), 'keel: link drift (run ~/git/keel/bin/link --check)');
  assert.equal(keelChipText(withUpdate('installed', { kind: 'current', head: 'a'.repeat(40) })), null);
  assert.equal(keelChipText(withUpdate('installed', { kind: 'unknown', detail: 'origin not reached' })), null);
});

test('link drift has its own chip and badge, distinct from not installed', () => {
  assert.equal(keelChipText(readView('installed', { kind: 'none' })), null);
  assert.equal(keelChipText(readView('not_installed', { kind: 'none' })), 'keel: not installed');
  assert.equal(keelChipText(readView('link_drift', { kind: 'none' })), 'keel: link drift (run ~/git/keel/bin/link --check)');
  assert.equal(keelChipText({ state: 'checking' }), null);
  assert.equal(keelLessBadge(readView('not_installed', { kind: 'none' })), 'ungated (keel not installed)');
  assert.equal(keelLessBadge(readView('link_drift', { kind: 'none' })), 'ungated (keel link drift)');
  assert.equal(keelLessBadge(readView('link_drift', { kind: 'rows', count: 1 })), null);
  assert.equal(keelLessBadge(readView('installed', { kind: 'none' })), null);
  assert.equal(keelLessBadge(undefined), null);
});
