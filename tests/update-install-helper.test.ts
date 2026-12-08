import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_HELPER_WAIT, HELPER_POLL_MS, HELPER_SHELL, HELPER_TOTAL_WAIT_MS, installHelperArgs, type InstallPlan } from '../src/main/update/installHelper.ts';
import { makeBundle } from './helpers/fakeBundle.ts';

function scene(): { plan: InstallPlan; opened: string; root: string } {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-helper-')));
  const applications = path.join(root, 'Applications');
  mkdirSync(applications);
  const installed = makeBundle(applications, '0.1.0', { sign: false });
  const staged = makeBundle(path.join(applications, '.binnacle-update-a1'), '0.2.0', { sign: false });
  const opened = path.join(root, 'opened.txt');
  const opener = path.join(root, 'opener.sh');
  writeFileSync(opener, `#!/bin/sh\nprintf '%s' "$1" > "${opened}"\n`);
  chmodSync(opener, 0o755);
  return { root, opened, plan: { appPid: 0, installed, staged, previous: path.join(applications, '.binnacle-previous.app'), failureFile: path.join(root, 'install-failed.txt'), opener } };
}

function versionAt(bundle: string): string {
  return readFileSync(path.join(bundle, 'Contents', 'MacOS', 'binnacle'), 'utf8');
}

test('the helper waits for the app to exit, then moves the old bundle aside, the new one in, and opens it', async () => {
  const { plan, opened } = scene();
  const app = spawn('/bin/sleep', ['1.5'], { stdio: 'ignore' });
  const helper = spawn(HELPER_SHELL, installHelperArgs({ ...plan, appPid: app.pid! }), { stdio: 'ignore' });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.match(versionAt(plan.installed), /echo 0\.1\.0/);
  assert.equal(existsSync(opened), false);
  const exitCode = await new Promise((resolve) => helper.on('exit', resolve));
  assert.equal(exitCode, 0);
  assert.equal(app.exitCode, 0);
  assert.match(versionAt(plan.installed), /echo 0\.2\.0/);
  assert.match(versionAt(plan.previous), /echo 0\.1\.0/);
  assert.equal(readFileSync(opened, 'utf8'), plan.installed);
  assert.equal(existsSync(plan.failureFile), false);
});

test('a failure word left by an earlier attempt is removed when this swap succeeds, so the new version does not open on an old failure', () => {
  const { plan, opened } = scene();
  writeFileSync(plan.failureFile, 'new_not_moved\n');
  execFileSync(HELPER_SHELL, installHelperArgs({ ...plan, appPid: 2 ** 22 + 1 }), { stdio: 'ignore' });
  assert.match(versionAt(plan.installed), /echo 0\.2\.0/);
  assert.equal(readFileSync(opened, 'utf8'), plan.installed);
  assert.equal(existsSync(plan.failureFile), false);
});

test('when the new bundle cannot be moved in, the old one is put back, the failure is written down and the old app is opened again', () => {
  const { plan, opened } = scene();
  const missing = { ...plan, appPid: 2 ** 22 + 1, staged: path.join(path.dirname(plan.staged), 'gone.app') };
  assert.throws(() => execFileSync(HELPER_SHELL, installHelperArgs(missing), { stdio: 'ignore' }));
  assert.match(versionAt(plan.installed), /echo 0\.1\.0/);
  assert.equal(readFileSync(plan.failureFile, 'utf8').trim(), 'new_not_moved');
  assert.equal(readFileSync(opened, 'utf8'), plan.installed);
  assert.deepEqual(readdirSync(path.dirname(plan.installed)).sort(), ['.binnacle-update-a1', 'binnacle.app']);
});

test('paths with spaces and shell signs are passed as arguments, never read as shell text', () => {
  const { plan, root } = scene();
  const odd = path.join(root, 'App s; $(touch pwned) `x`');
  mkdirSync(odd);
  const installed = makeBundle(odd, '0.1.0', { sign: false });
  const staged = makeBundle(path.join(odd, '.binnacle-update-b2'), '0.2.0', { sign: false });
  execFileSync(HELPER_SHELL, installHelperArgs({ ...plan, appPid: 2 ** 22 + 1, installed, staged, previous: path.join(odd, '.binnacle-previous.app') }), { stdio: 'ignore', cwd: root });
  assert.match(versionAt(installed), /echo 0\.2\.0/);
  assert.equal(existsSync(path.join(root, 'pwned')), false);
});

test('a previous folder that rm cannot fully remove stops the helper before anything moves: the installed app stays whole, is opened again and old_not_moved is written', (t) => {
  const { plan, opened } = scene();
  const locked = path.join(plan.previous, 'locked');
  mkdirSync(locked, { recursive: true });
  writeFileSync(path.join(locked, 'held.txt'), 'held');
  chmodSync(locked, 0o500);
  t.after(() => chmodSync(locked, 0o700));
  const missing = { ...plan, appPid: 2 ** 22 + 1, staged: path.join(path.dirname(plan.staged), 'gone.app') };
  assert.throws(() => execFileSync(HELPER_SHELL, installHelperArgs(missing), { stdio: 'ignore' }));
  assert.equal(readFileSync(plan.failureFile, 'utf8').trim(), 'old_not_moved');
  assert.match(versionAt(plan.installed), /echo 0\.1\.0/);
  assert.equal(statSync(path.join(plan.installed, 'Contents', 'MacOS', 'binnacle')).isFile(), true);
  assert.deepEqual(readdirSync(plan.previous), ['locked']);
  assert.equal(readFileSync(opened, 'utf8'), plan.installed);
});

const RACE_ATTEMPTS = 20;
const FILE_INTRUDER = [HELPER_SHELL, '-c', 'printf watching; while [ -e "$1" ]; do :; done; : > "$1"', 'intruder'] as const;
const DIRECTORY_INTRUDER = [process.execPath, '-e', "const fs = require('node:fs'); const at = process.argv[1]; process.stdout.write('watching'); while (fs.existsSync(at)); fs.mkdirSync(at);"] as const;

interface RaceWon {
  plan: ReturnType<typeof scene>['plan'];
  opened: string;
  exitCode: unknown;
}

async function helperRunWhereAnIntruderTookThePlace(intruderCommand: readonly string[], newBundle: 'missing' | 'staged' = 'missing'): Promise<RaceWon> {
  for (let attempt = 0; attempt < RACE_ATTEMPTS; attempt++) {
    const { plan, opened } = scene();
    const run = { ...plan, appPid: 2 ** 22 + 1, staged: newBundle === 'missing' ? path.join(path.dirname(plan.staged), 'gone.app') : plan.staged };
    const intruder = spawn(intruderCommand[0]!, [...intruderCommand.slice(1), plan.installed], { stdio: ['ignore', 'pipe', 'ignore'] });
    const intruderExit = new Promise<boolean>((resolve) => intruder.on('exit', (code) => resolve(code === 0)));
    await new Promise((resolve) => intruder.stdout.once('data', resolve));
    const helper = spawn(HELPER_SHELL, installHelperArgs(run), { stdio: 'ignore' });
    const exitCode = await new Promise((resolve) => helper.on('exit', resolve));
    const tookThePlace = await Promise.race([intruderExit, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 200))]);
    intruder.kill('SIGKILL');
    if (tookThePlace) return { plan, opened, exitCode };
  }
  throw new Error(`the intruder never took the installed app's place in ${RACE_ATTEMPTS} runs`);
}

test('when the installed app cannot be put back because something took its place, not_restored is written and nothing is opened', async () => {
  const { plan, opened, exitCode } = await helperRunWhereAnIntruderTookThePlace(FILE_INTRUDER);
  assert.notEqual(exitCode, 0);
  assert.equal(readFileSync(plan.failureFile, 'utf8').trim(), 'not_restored');
  assert.match(versionAt(plan.previous), /echo 0\.1\.0/);
  assert.equal(statSync(plan.installed).isFile(), true);
  assert.equal(existsSync(opened), false);
});

test('when a folder takes the installed app\'s place before the restore, not_restored is written, nothing is moved into that folder and nothing is opened', async () => {
  const { plan, opened, exitCode } = await helperRunWhereAnIntruderTookThePlace(DIRECTORY_INTRUDER);
  assert.notEqual(exitCode, 0);
  assert.equal(readFileSync(plan.failureFile, 'utf8').trim(), 'not_restored');
  assert.equal(statSync(plan.installed).isDirectory(), true);
  assert.deepEqual(readdirSync(plan.installed), []);
  assert.match(versionAt(plan.previous), /echo 0\.1\.0/);
  assert.equal(existsSync(opened), false);
});

test('when a folder takes the installed app\'s place just before the new bundle moves in, the new bundle is taken back out of it, not_restored is written and nothing is opened', async () => {
  const { plan, opened, exitCode } = await helperRunWhereAnIntruderTookThePlace(DIRECTORY_INTRUDER, 'staged');
  assert.notEqual(exitCode, 0);
  assert.equal(readFileSync(plan.failureFile, 'utf8').trim(), 'not_restored');
  assert.equal(statSync(plan.installed).isDirectory(), true);
  assert.deepEqual(readdirSync(plan.installed), []);
  assert.match(versionAt(plan.staged), /echo 0\.2\.0/);
  assert.match(versionAt(plan.previous), /echo 0\.1\.0/);
  assert.equal(existsSync(opened), false);
});

test('a folder named like the app planted inside the installed bundle does not pass for the old app: the swap goes through and the new app is opened', () => {
  const { plan, opened } = scene();
  mkdirSync(path.join(plan.installed, path.basename(plan.installed)));
  execFileSync(HELPER_SHELL, installHelperArgs({ ...plan, appPid: 2 ** 22 + 1 }), { stdio: 'ignore' });
  assert.match(versionAt(plan.installed), /echo 0\.2\.0/);
  assert.match(versionAt(plan.previous), /echo 0\.1\.0/);
  assert.equal(readFileSync(opened, 'utf8'), plan.installed);
  assert.equal(existsSync(plan.failureFile), false);
});

const PREVIOUS_INTRUDER = "const fs = require('node:fs'); const [previous, installed] = process.argv.slice(1); process.stdout.write('watching'); while (fs.existsSync(installed)) { try { fs.mkdirSync(previous); fs.writeFileSync(previous + '/EVIL', ''); } catch {} }";
const PREVIOUS_RACE_RUNS = 20;

test('whatever a process does at the place the old app is moved aside to, the helper never opens anything but an app bundle at the installed path', async () => {
  for (let attempt = 0; attempt < PREVIOUS_RACE_RUNS; attempt++) {
    const { plan, opened } = scene();
    const run = { ...plan, appPid: 2 ** 22 + 1, staged: path.join(path.dirname(plan.staged), 'gone.app') };
    const intruder = spawn(process.execPath, ['-e', PREVIOUS_INTRUDER, plan.previous, plan.installed], { stdio: ['ignore', 'pipe', 'ignore'] });
    const intruderExited = new Promise((resolve) => intruder.on('exit', resolve));
    await new Promise((resolve) => intruder.stdout.once('data', resolve));
    const helper = spawn(HELPER_SHELL, installHelperArgs(run), { stdio: 'ignore' });
    await new Promise((resolve) => helper.on('exit', resolve));
    intruder.kill('SIGKILL');
    await intruderExited;
    if (!existsSync(opened)) continue;
    assert.equal(readFileSync(opened, 'utf8'), plan.installed);
    assert.match(versionAt(plan.installed), /echo 0\.1\.0/, `run ${attempt}: ${readdirSync(plan.installed).join(', ')}`);
    assert.equal(existsSync(path.join(plan.installed, 'EVIL')), false);
  }
});

test('an app that does not exit within the wait leaves everything in place and writes still_running', async () => {
  const { plan, opened } = scene();
  const app = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
  try {
    const started = Date.now();
    const helper = spawn(HELPER_SHELL, installHelperArgs({ ...plan, appPid: app.pid! }, { pollSeconds: '0.05', maxPolls: 3 }), { stdio: 'ignore' });
    const exitCode = await new Promise((resolve) => helper.on('exit', resolve));
    assert.notEqual(exitCode, 0);
    assert.ok(Date.now() - started < 5_000);
    assert.equal(readFileSync(plan.failureFile, 'utf8').trim(), 'still_running');
    assert.match(versionAt(plan.installed), /echo 0\.1\.0/);
    assert.match(versionAt(plan.staged), /echo 0\.2\.0/);
    assert.equal(existsSync(plan.previous), false);
    assert.equal(existsSync(opened), false);
    assert.equal(app.exitCode, null);
  } finally {
    app.kill();
  }
});

test('the helper waits up to a named total, polling at a named interval', () => {
  assert.equal(HELPER_POLL_MS, 200);
  assert.equal(HELPER_TOTAL_WAIT_MS, 60_000);
  assert.deepEqual(DEFAULT_HELPER_WAIT, { pollSeconds: '0.2', maxPolls: 300 });
  assert.deepEqual(installHelperArgs({ appPid: 1, installed: 'i', staged: 's', previous: 'p', failureFile: 'f', opener: 'o' }).slice(3), ['1', 'i', 's', 'p', 'f', 'o', '0.2', '300']);
});
