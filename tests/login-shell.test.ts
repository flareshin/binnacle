import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execShellRunner, LOGIN_SHELL_PRINT_SCRIPT, parseLoginShellOutput, readLoginShellValues } from '../src/main/loginShell.ts';

const BEGIN = '__BINNACLE_ENV_BEGIN__';
const END = '__BINNACLE_ENV_END__';

test('the reader runs an interactive login shell with the fixed print script', async () => {
  const calls: Array<{ shell: string; args: readonly string[] }> = [];
  const result = await readLoginShellValues('/bin/zsh', async (shell, args) => {
    calls.push({ shell, args });
    return `${BEGIN}\0${END}\0`;
  });
  assert.deepEqual(calls, [{ shell: '/bin/zsh', args: ['-l', '-i', '-c', LOGIN_SHELL_PRINT_SCRIPT] }]);
  assert.deepEqual(result, { status: 'read', shell: '/bin/zsh', startupFiles: 'login and interactive', values: {} });
});

test('when the interactive shell fails, the login-only shell is read instead and says so', async () => {
  const calls: Array<readonly string[]> = [];
  const result = await readLoginShellValues('/bin/zsh', async (_shell, args) => {
    calls.push(args);
    if (args.includes('-i')) throw new Error('timed out');
    return `${BEGIN}\0KEEL_DATA_DIR=/d\0${END}\0`;
  });
  assert.deepEqual(calls, [['-l', '-i', '-c', LOGIN_SHELL_PRINT_SCRIPT], ['-l', '-c', LOGIN_SHELL_PRINT_SCRIPT]]);
  assert.deepEqual(result, { status: 'read', shell: '/bin/zsh', startupFiles: 'login only', values: { KEEL_DATA_DIR: '/d' } });
});

test('a real zsh reads values from .zprofile and .zshrc, and an rc file reading stdin does not hang', async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'binnacle-zsh-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(path.join(home, '.zprofile'), 'export KEEL_OVERLAY_DIR=/from/zprofile\n');
  writeFileSync(path.join(home, '.zshrc'), 'read -r answer\necho rc noise\nexport KEEL_DATA_DIR="/from/zshrc dir"\n');
  const started = Date.now();
  const result = await readLoginShellValues('/bin/zsh', execShellRunner({ HOME: home, PATH: '/usr/bin:/bin', TERM: 'dumb' }));
  assert.deepEqual(result, {
    status: 'read',
    shell: '/bin/zsh',
    startupFiles: 'login and interactive',
    values: { KEEL_DATA_DIR: '/from/zshrc dir', KEEL_OVERLAY_DIR: '/from/zprofile' },
  });
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

test('a real zsh whose rc file blocks is killed with its children at the timeout', async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'binnacle-zsh-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(path.join(home, '.zshrc'), 'trap "" TERM HUP\n/bin/sleep 317\n');
  const started = Date.now();
  const run = execShellRunner({ HOME: home, PATH: '/usr/bin:/bin', TERM: 'dumb' });
  await assert.rejects(run('/bin/zsh', ['-l', '-i', '-c', 'echo done'], 500));
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  const leftovers = () =>
    execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
      .split('\n')
      .map((row) => row.trim().replace(/^\d+\s+/, ''))
      .filter((command) => command === '/bin/sleep 317' || command === '/bin/zsh -l -i -c echo done');
  for (let waited = 0; waited < 5000 && leftovers().length > 0; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(leftovers(), []);
});

test('a shell that writes more to stderr than a pipe holds still returns its stdout', async () => {
  const run = execShellRunner({ PATH: '/usr/bin:/bin' });
  assert.equal(await run('/bin/sh', ['-c', '/usr/bin/head -c 1000000 /dev/zero >&2; echo ran'], 5000), 'ran\n');
});

test('rc-file noise before the block is ignored and set values are kept verbatim', () => {
  const stdout = `Welcome!\nmotd line\n${BEGIN}\0KEEL_DATA_DIR=/data dir/x\0CLAUDE_CONFIG_DIR=\0${END}\0trailing`;
  assert.deepEqual(parseLoginShellOutput(stdout), { KEEL_DATA_DIR: '/data dir/x', CLAUDE_CONFIG_DIR: '' });
});

test('a record for any other name rejects the whole block', () => {
  assert.equal(parseLoginShellOutput(`${BEGIN}\0NODE_OPTIONS=--inspect\0${END}\0`), null);
  assert.equal(parseLoginShellOutput(`${BEGIN}\0KEEL_TEST_X=1\0${END}\0`), null);
});

test('output without the markers is a failed read, not an empty one', async () => {
  const result = await readLoginShellValues('/bin/zsh', async () => 'KEEL_DATA_DIR=/x');
  assert.equal(result.status, 'failed');
});

test('a runner error is reported as a failed read', async () => {
  const result = await readLoginShellValues('/bin/zsh', async () => {
    throw new Error('timed out');
  });
  assert.deepEqual(result, { status: 'failed', shell: '/bin/zsh', error: 'timed out' });
});

test('an unsupported shell is never run', async () => {
  let ran = false;
  const result = await readLoginShellValues('/tmp/agent-shell', async () => {
    ran = true;
    return '';
  });
  assert.equal(ran, false);
  assert.equal(result.status, 'failed');
});
