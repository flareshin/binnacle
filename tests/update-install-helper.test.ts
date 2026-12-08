import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HELPER_SHELL, installHelperArgs, type InstallPlan } from '../src/main/update/installHelper.ts';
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
