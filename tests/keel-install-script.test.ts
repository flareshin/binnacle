import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const SCRIPT = path.join(import.meta.dirname, '../resources/keel-install.command');

interface Sandbox {
  home: string;
  bin: string;
  calls: string;
  run(args: string[]): { status: number | null; stdout: string };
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
    run: (args) => {
      const result = spawnSync('/bin/bash', [SCRIPT, ...args], { env: { HOME: home, PATH: `${bin}:/bin` }, encoding: 'utf8' });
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

test('a dry run skips steps already done, and runs bin/link only as --check', (t) => {
  const box = sandbox(t, { jq: 'exit 0' });
  const keel = path.join(box.home, 'git', 'keel');
  mkdirSync(path.join(keel, '.git'), { recursive: true });
  mkdirSync(path.join(keel, 'bin'));
  const linkCalls = path.join(box.home, 'link-calls.log');
  writeFileSync(path.join(keel, 'bin', 'link'), `#!/bin/bash\nprintf '%s\\n' "$*" >> "${linkCalls}"\n[ "$1" = --check ]\n`);
  chmodSync(path.join(keel, 'bin', 'link'), 0o755);
  mkdirSync(path.join(box.home, '.claude', 'plugins'), { recursive: true });
  writeFileSync(path.join(box.home, '.claude', 'plugins', 'known_marketplaces.json'), '{"keel":{}}');
  writeFileSync(path.join(box.home, '.claude', 'settings.json'), '{"enabledPlugins":{"keel@keel":true}}');

  const { status, stdout } = box.run(['--dry-run']);
  assert.equal(status, 0, stdout);
  for (const step of ['clone keel', 'add the keel marketplace', 'install the keel plugin', 'link dry run', 'link']) {
    assert.ok(stdout.includes(`skip: ${step} (already done)\n`), step);
  }
  assert.ok(stdout.includes(`would run: + ${keel}/bin/link --check`));
  assert.deepEqual(readFileSync(linkCalls, 'utf8').trim().split('\n'), ['--check', '--check']);
  assert.equal(box.called().some((call) => call.startsWith('git ') || call.startsWith('claude ')), false);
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
