import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const RESOURCES = path.join(import.meta.dirname, '../resources');
const SCRIPT = path.join(RESOURCES, 'keel-update.command');
const ORIGIN = 'https://github.com/flareshin/keel.git';

interface Keel {
  home: string;
  checkout: string;
  run(args: string[]): { status: number | null; stdout: string };
  calls(): string[];
}

interface KeelOptions {
  origin?: string;
  linkMode?: string | null;
  keelCli?: string | null;
  link?: string;
}

function installedKeel(t: test.TestContext, options: KeelOptions = {}): Keel {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-update-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const checkout = path.join(home, 'git', 'keel');
  const callLog = path.join(dir, 'calls.log');
  mkdirSync(path.join(checkout, 'bin'), { recursive: true });
  const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { cwd: checkout, env: { HOME: home, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' });
  git('init', '-q');
  git('remote', 'add', 'origin', options.origin ?? ORIGIN);
  mkdirSync(path.join(checkout, '.git', 'info'), { recursive: true });
  writeFileSync(path.join(checkout, '.git', 'info', 'exclude'), 'bin/\n');
  const recordingTool = (name: string, body: string) => {
    const file = path.join(checkout, 'bin', name);
    writeFileSync(file, `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> "${callLog}"\n${body}\n`);
    chmodSync(file, 0o755);
  };
  if (options.keelCli !== null) recordingTool('keel', options.keelCli ?? 'exit 0');
  recordingTool('link', options.link ?? '[ "$1" = --check ]');
  const linkMode = options.linkMode === undefined ? 'plugin' : options.linkMode;
  if (linkMode !== null) {
    mkdirSync(path.join(home, '.claude', 'state', 'keel'), { recursive: true });
    writeFileSync(path.join(home, '.claude', 'state', 'keel', 'link-state.json'), JSON.stringify({ mode: linkMode }));
  }
  return {
    home,
    checkout,
    run: (args) => {
      const result = spawnSync('/bin/bash', [SCRIPT, ...args], { env: { HOME: home, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` }, encoding: 'utf8' });
      return { status: result.status, stdout: result.stdout + result.stderr };
    },
    calls: () => (existsSync(callLog) ? readFileSync(callLog, 'utf8').trim().split('\n') : []),
  };
}

test('the update script and the shared library parse, and the script is executable and stops at the first failure', () => {
  assert.equal(spawnSync('/bin/bash', ['-n', SCRIPT]).status, 0);
  assert.equal(spawnSync('/bin/bash', ['-n', path.join(RESOURCES, 'keel-setup-lib.sh')]).status, 0);
  assert.notEqual(statSync(SCRIPT).mode & 0o111, 0);
  assert.match(readFileSync(SCRIPT, 'utf8'), /^#!\/bin\/bash\nset -euo pipefail\n/);
});

test("its commands are keel's documented update and the link steps, and never --adopt or --force", () => {
  const steps = readFileSync(SCRIPT, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('run_step '));
  assert.deepEqual(
    steps.map((line) => line.replace(/^run_step "[^"]*" \w+ /, '')),
    ['"$KEEL_DIR/bin/keel" update', '"$KEEL_DIR/bin/link" --plugin', '"$KEEL_DIR/bin/link" --write --plugin', '"$KEEL_DIR/bin/link" --check'],
  );
  for (const file of [SCRIPT, path.join(RESOURCES, 'keel-setup-lib.sh')]) {
    const commands = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => !/^\s*say /.test(line));
    for (const line of commands) assert.doesNotMatch(line, /--adopt|--force|--accept-drops|\breset\b|\bpush\b/, line);
  }
});

test('with the links current after the pull, a run pulls through keel, skips the link writes and ends on the check', (t) => {
  const keel = installedKeel(t);
  const { status, stdout } = keel.run([]);
  assert.equal(status, 0, stdout);
  assert.deepEqual(keel.calls(), ['keel update', 'link --check', 'link --check', 'link --check']);
  assert.ok(stdout.includes(`+ ${keel.checkout}/bin/keel update\n`), stdout);
  assert.ok(stdout.includes('skip: link (already done)\n'));
  assert.match(stdout, /start new sessions/);
});

test('when the pull leaves the links drifted, the run previews, writes in plugin mode and checks again', (t) => {
  const keel = installedKeel(t, {
    link: 'case "$1" in --check) [ -f "$HOME/linked" ] ;; --write) touch "$HOME/linked" ;; esac',
  });
  const { status, stdout } = keel.run([]);
  assert.equal(status, 0, stdout);
  assert.deepEqual(keel.calls(), ['keel update', 'link --check', 'link --plugin', 'link --check', 'link --write --plugin', 'link --check']);
});

test('a refused pull stops the run before any link command and names the old-checkout way out', (t) => {
  const keel = installedKeel(t, { keelCli: 'exit 3' });
  const { status, stdout } = keel.run([]);
  assert.equal(status, 3, stdout);
  assert.deepEqual(keel.calls(), ['keel update']);
  assert.ok(stdout.includes('Stopped: the command above failed (exit 3)'));
  assert.ok(stdout.includes(`git -C ${keel.checkout} pull --ff-only`));
});

test('a link step that fails after a good pull stops the run without the pull hint', (t) => {
  const keel = installedKeel(t, { link: 'case "$1" in --check) exit 1 ;; --write) exit 3 ;; esac' });
  const { status, stdout } = keel.run([]);
  assert.equal(status, 3, stdout);
  assert.deepEqual(keel.calls(), ['keel update', 'link --check', 'link --plugin', 'link --check', 'link --write --plugin']);
  assert.ok(stdout.includes('Stopped: the command above failed (exit 3)'));
  assert.doesNotMatch(stdout, /pull --ff-only/);
});

test('a dry run prints the pull and runs only the read-only link check', (t) => {
  const keel = installedKeel(t);
  const { status, stdout } = keel.run(['--dry-run']);
  assert.equal(status, 0, stdout);
  assert.ok(stdout.includes(`would run: + ${keel.checkout}/bin/keel update\n`), stdout);
  assert.deepEqual(keel.calls(), ['link --check', 'link --check']);
});

test('it runs nothing on a foreign origin, a dirty tree, a non-plugin link mode or a keel that was never installed', (t) => {
  const refused: Array<[string, KeelOptions, (keel: Keel) => void, RegExp]> = [
    ['another origin', { origin: 'https://github.com/someone/keel.git' }, () => {}, /origin is https:\/\/github\.com\/someone\/keel\.git/],
    ['a dirty tree', {}, (keel) => writeFileSync(path.join(keel.checkout, 'stray.txt'), 'x'), /uncommitted changes/],
    ['full link mode', { linkMode: 'full' }, () => {}, /linked in full mode/],
    ['never linked', { linkMode: null }, () => {}, /never been linked/],
    ['no keel CLI', { keelCli: null }, () => {}, /keel is not installed at/],
  ];
  for (const [name, options, arrange, message] of refused) {
    const keel = installedKeel(t, options);
    arrange(keel);
    const { status, stdout } = keel.run([]);
    assert.equal(status, 1, `${name}\n${stdout}`);
    assert.match(stdout, message, name);
    assert.match(stdout, /Nothing was run/, name);
    assert.deepEqual(keel.calls(), [], name);
  }
});

test('an unknown argument is refused', (t) => {
  assert.equal(installedKeel(t).run(['--write']).status, 2);
});
