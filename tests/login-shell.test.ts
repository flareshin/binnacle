import assert from 'node:assert/strict';
import test from 'node:test';
import { LOGIN_SHELL_PRINT_SCRIPT, parseLoginShellOutput, readLoginShellValues } from '../src/main/loginShell.ts';

const BEGIN = '__BINNACLE_ENV_BEGIN__';
const END = '__BINNACLE_ENV_END__';

test('the reader runs the shell as a login shell with the fixed print script', async () => {
  const calls: Array<{ shell: string; args: readonly string[] }> = [];
  const result = await readLoginShellValues('/bin/zsh', async (shell, args) => {
    calls.push({ shell, args });
    return `${BEGIN}\0${END}\0`;
  });
  assert.deepEqual(calls, [{ shell: '/bin/zsh', args: ['-l', '-c', LOGIN_SHELL_PRINT_SCRIPT] }]);
  assert.deepEqual(result, { status: 'read', shell: '/bin/zsh', values: {} });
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
