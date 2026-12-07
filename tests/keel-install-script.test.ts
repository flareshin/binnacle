import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const SCRIPT = path.join(import.meta.dirname, '../resources/keel-install.command');

interface Sandbox {
  home: string;
  bin: string;
  calls: string;
  run(args: string[], env?: Record<string, string>): { status: number | null; stdout: string };
  called(): string[];
}

function sandbox(t: test.TestContext, stubs: Record<string, string> = {}): Sandbox {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const bin = path.join(dir, 'bin');
  const calls = path.join(dir, 'calls.log');
  mkdirSync(home);
  mkdirSync(bin);
  const recordingStub = (name: string, body: string) => {
    const file = path.join(bin, name);
    writeFileSync(file, `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> "${calls}"\n${body}\n`);
    chmodSync(file, 0o755);
  };
  const defaults: Record<string, string> = {
    git: 'exit 0',
    claude: 'exit 0',
    jq: 'exit 1',
    node: 'case "$1" in -p) echo 26 ;; --version) echo v26.0.0 ;; esac',
  };
  for (const [name, body] of Object.entries({ ...defaults, ...stubs })) recordingStub(name, body);
  return {
    home,
    bin,
    calls,
    run: (args, env = {}) => {
      const result = spawnSync('/bin/bash', [SCRIPT, ...args], { env: { HOME: home, PATH: `${bin}:/bin`, ...env }, encoding: 'utf8' });
      return { status: result.status, stdout: result.stdout + result.stderr };
    },
    called: () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []),
  };
}

test('the script parses with bash -n, is executable and stops at the first failure', () => {
  assert.equal(spawnSync('/bin/bash', ['-n', SCRIPT]).status, 0);
  assert.notEqual(statSync(SCRIPT).mode & 0o111, 0);
  assert.match(readFileSync(SCRIPT, 'utf8'), /^#!\/bin\/bash\nset -euo pipefail\n/);
});

test('its commands are the README steps in order and never pass --adopt or --force', () => {
  const steps = readFileSync(SCRIPT, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('run_step '));
  assert.deepEqual(
    steps.map((line) => line.replace(/^run_step "[^"]*" \w+ /, '')),
    [
      'git clone "$KEEL_REPO_URL" "$KEEL_DIR"',
      'claude plugin marketplace add "$KEEL_DIR"',
      'claude plugin install keel@keel',
      '"$KEEL_DIR/bin/link" --plugin',
      '"$KEEL_DIR/bin/link" --write --plugin',
      '"$KEEL_DIR/bin/link" --check',
    ],
  );
  for (const line of steps) assert.doesNotMatch(line, /--adopt|--force|--accept-drops/);
});

test('a dry run on a machine without keel prints every step and executes none of them', (t) => {
  const box = sandbox(t);
  const { status, stdout } = box.run(['--dry-run']);
  assert.equal(status, 0, stdout);
  const wouldRun = stdout.split('\n').filter((line) => line.startsWith('would run: '));
  assert.deepEqual(wouldRun, [
    `would run: + git clone https://github.com/flareshin/keel ${box.home}/git/keel`,
    `would run: + claude plugin marketplace add ${box.home}/git/keel`,
    'would run: + claude plugin install keel@keel',
    `would run: + ${box.home}/git/keel/bin/link --plugin`,
    `would run: + ${box.home}/git/keel/bin/link --write --plugin`,
    `would run: + ${box.home}/git/keel/bin/link --check`,
  ]);
  assert.deepEqual(box.called(), ['node -p process.versions.node.split(".")[0]']);
  assert.deepEqual(readdirSync(box.home), []);
});

const REAL_GIT = 'exec /usr/bin/git "$@"';
const REAL_JQ = 'exec /usr/bin/jq "$@"';

function keelCheckout(box: Sandbox, origin: string | null, linkBody = '[ "$1" = --check ]'): string {
  const keel = path.join(box.home, 'git', 'keel');
  mkdirSync(keel, { recursive: true });
  const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { cwd: keel, env: { HOME: box.home, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' });
  git('init', '-q');
  if (origin !== null) git('remote', 'add', 'origin', origin);
  mkdirSync(path.join(keel, '.git', 'info'), { recursive: true });
  writeFileSync(path.join(keel, '.git', 'info', 'exclude'), 'bin/\n');
  mkdirSync(path.join(keel, 'bin'));
  writeFileSync(path.join(keel, 'bin', 'link'), `#!/bin/bash\nprintf '%s\\n' "$*" >> "${path.join(box.home, 'link-calls.log')}"\n${linkBody}\n`);
  chmodSync(path.join(keel, 'bin', 'link'), 0o755);
  return keel;
}

function keelInstalledIn(configDir: string): void {
  mkdirSync(path.join(configDir, 'plugins'), { recursive: true });
  writeFileSync(path.join(configDir, 'plugins', 'known_marketplaces.json'), '{"keel":{}}');
  writeFileSync(path.join(configDir, 'settings.json'), '{"enabledPlugins":{"keel@keel":true}}');
}

const linkCalls = (box: Sandbox) => readFileSync(path.join(box.home, 'link-calls.log'), 'utf8').trim().split('\n');

test('a dry run skips steps already done, and runs bin/link only as --check', (t) => {
  const box = sandbox(t, { git: REAL_GIT, jq: REAL_JQ });
  const keel = keelCheckout(box, 'https://github.com/flareshin/keel.git');
  keelInstalledIn(path.join(box.home, '.claude'));

  const { status, stdout } = box.run(['--dry-run']);
  assert.equal(status, 0, stdout);
  for (const step of ['clone keel', 'add the keel marketplace', 'install the keel plugin', 'link dry run', 'link']) {
    assert.ok(stdout.includes(`skip: ${step} (already done)\n`), step);
  }
  assert.ok(stdout.includes(`would run: + ${keel}/bin/link --check`));
  assert.deepEqual(linkCalls(box), ['--check', '--check']);
  assert.equal(box.called().some((call) => call.startsWith('git clone') || call.startsWith('claude ')), false);
});

test('the marketplace and plugin checks read CLAUDE_CONFIG_DIR, or ~/.claude when it is unset, never KEEL_DATA_DIR', (t) => {
  const box = sandbox(t, { git: REAL_GIT, jq: REAL_JQ });
  keelCheckout(box, 'https://github.com/flareshin/keel');
  const configDir = path.join(box.home, 'config');
  const dataDir = path.join(box.home, 'data');
  mkdirSync(configDir);
  keelInstalledIn(path.join(box.home, '.claude'));
  keelInstalledIn(dataDir);

  const elsewhere = box.run(['--dry-run'], { CLAUDE_CONFIG_DIR: configDir, KEEL_DATA_DIR: dataDir });
  assert.equal(elsewhere.status, 0, elsewhere.stdout);
  assert.ok(elsewhere.stdout.includes(`would run: + claude plugin marketplace add ${box.home}/git/keel\n`), elsewhere.stdout);
  assert.ok(elsewhere.stdout.includes('would run: + claude plugin install keel@keel\n'));

  keelInstalledIn(configDir);
  const there = box.run(['--dry-run'], { CLAUDE_CONFIG_DIR: configDir, KEEL_DATA_DIR: path.join(box.home, 'empty') });
  assert.ok(there.stdout.includes('skip: add the keel marketplace (already done)\n'), there.stdout);
  assert.ok(there.stdout.includes('skip: install the keel plugin (already done)\n'));
  assert.doesNotMatch(readFileSync(SCRIPT, 'utf8'), /KEEL_DATA_DIR[^\n]*settings\.json/);
});

test('an existing ~/git/keel is used only when its origin is flareshin/keel and its tree is clean', (t) => {
  const accepted = [
    'https://github.com/flareshin/keel',
    'https://github.com/flareshin/keel.git',
    'git@github.com:flareshin/keel.git',
    'git@github.com:flareshin/keel',
    'ssh://git@github.com/flareshin/keel.git',
  ];
  for (const origin of accepted) {
    const box = sandbox(t, { git: REAL_GIT, jq: REAL_JQ });
    keelCheckout(box, origin);
    const { status, stdout } = box.run(['--dry-run']);
    assert.equal(status, 0, `${origin}\n${stdout}`);
    assert.ok(stdout.includes('skip: clone keel (already done)\n'), origin);
    assert.doesNotMatch(stdout, /a real run would stop here/, origin);
  }

  const refused: Array<[string, (box: Sandbox) => void, RegExp]> = [
    ['another origin', (box) => keelCheckout(box, 'https://github.com/someone/keel.git'), /origin is https:\/\/github\.com\/someone\/keel\.git/],
    ['a lookalike origin', (box) => keelCheckout(box, 'https://github.com/flareshin/keel-fork'), /origin is https:\/\/github\.com\/flareshin\/keel-fork/],
    ['no origin', (box) => keelCheckout(box, null), /origin is \(none\)/],
    ['a dirty tree', (box) => writeFileSync(path.join(keelCheckout(box, 'https://github.com/flareshin/keel'), 'stray.txt'), 'x'), /uncommitted changes/],
    ['not a checkout', (box) => mkdirSync(path.join(box.home, 'git', 'keel'), { recursive: true }), /not a git checkout/],
  ];
  for (const [name, arrange, message] of refused) {
    const box = sandbox(t, { git: REAL_GIT, jq: REAL_JQ });
    arrange(box);
    const real = box.run([]);
    assert.equal(real.status, 1, `${name}\n${real.stdout}`);
    assert.match(real.stdout, message, name);
    assert.match(real.stdout, /Nothing was run/, name);
    assert.equal(box.called().some((call) => call.startsWith('claude ') || call.startsWith('git clone')), false, name);
    assert.equal(existsSync(path.join(box.home, 'link-calls.log')) && linkCalls(box).some((call) => call !== '--check'), false, name);
    const dry = box.run(['--dry-run']);
    assert.equal(dry.status, 0, name);
    assert.match(dry.stdout, /a real run would stop here/, name);
  }
});

test('an existing install recorded in full link mode stops with the README guidance and is never converted', (t) => {
  const states: Array<[string, string | null, boolean]> = [
    ['mode full', '{"mode":"full"}', true],
    ['mode absent', '{}', true],
    ['mode plugin', '{"mode":"plugin"}', false],
    ['no link state', null, false],
  ];
  for (const [name, state, stops] of states) {
    for (const dataDir of [null, 'data']) {
      const box = sandbox(t, { git: REAL_GIT, jq: REAL_JQ });
      keelCheckout(box, 'https://github.com/flareshin/keel', 'exit 1');
      const stateDir = path.join(dataDir === null ? path.join(box.home, '.claude') : path.join(box.home, dataDir), 'state', 'keel');
      if (state !== null) {
        mkdirSync(stateDir, { recursive: true });
        writeFileSync(path.join(stateDir, 'link-state.json'), state);
      }
      const env: Record<string, string> = dataDir === null ? {} : { KEEL_DATA_DIR: path.join(box.home, dataDir) };
      const real = box.run([], env);
      const label = `${name} data=${dataDir}`;
      if (stops) {
        assert.equal(real.status, 1, `${label}\n${real.stdout}`);
        assert.match(real.stdout, /linked in full mode/, label);
        assert.match(real.stdout, /docs\/install\.md/, label);
        assert.equal(box.called().some((call) => call.startsWith('claude ')), false, label);
        assert.equal(existsSync(path.join(box.home, 'link-calls.log')) && linkCalls(box).some((call) => call.includes('--plugin')), false, label);
      } else {
        assert.doesNotMatch(real.stdout, /linked in full mode/, label);
        assert.ok(box.called().some((call) => call.startsWith('claude plugin')), label);
      }
    }
  }
});

test('a run prints each command before it and stops at the first failure', (t) => {
  const box = sandbox(t, { git: 'exit 7' });
  const { status, stdout } = box.run([]);
  assert.equal(status, 7, stdout);
  assert.ok(stdout.includes(`+ git clone https://github.com/flareshin/keel ${box.home}/git/keel\n`));
  assert.ok(stdout.includes('Stopped: the command above failed (exit 7)'));
  assert.equal(box.called().some((call) => call.startsWith('claude ')), false);
});

test('a missing requirement stops a real run before any step and is only reported in a dry run', (t) => {
  const box = sandbox(t);
  rmSync(path.join(box.bin, 'jq'));
  const real = box.run([]);
  assert.equal(real.status, 1);
  assert.ok(real.stdout.includes('missing requirement: jq'));
  assert.equal(box.called().some((call) => call.startsWith('git ')), false);
  const dry = box.run(['--dry-run']);
  assert.equal(dry.status, 0);
  assert.ok(dry.stdout.includes('a real run would stop here'));
});

test('an unknown argument is refused', (t) => {
  assert.equal(sandbox(t).run(['--write']).status, 2);
});
