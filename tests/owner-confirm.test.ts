import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeAnthropicKey } from './helpers/fakeSecrets.ts';
import { credentialHelperDigest } from '../src/main/settingsEnv.ts';
import { CONFIRM_BUTTON, credentialHelperDialog, digestPrefix, pluginDirsDialog, redactSecrets } from '../src/main/ownerConfirm.ts';

test('redaction keeps plain helper commands and paths readable', () => {
  for (const kept of [
    '/Users/owner/bin/key-helper',
    '/opt/homebrew/bin/op read op://Private/Anthropic/credential',
    'security find-generic-password -s anthropic -w',
    '/Users/owner/projects2024/very-long-folder-name/helper-script.sh',
    'echo deadbeef',
  ]) {
    assert.equal(redactSecrets(kept), kept);
  }
});

test('redaction hides sk-ant keys, bearer tokens and long base64 or hex runs', () => {
  assert.equal(redactSecrets(`echo ${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz')}`), 'echo sk-ant-[hidden]');
  assert.equal(redactSecrets('curl -H "Authorization: Bearer abc.def-ghi_jkl" https://x'), 'curl -H "Authorization: Bearer [hidden]" https://x');
  assert.equal(redactSecrets('printf 0123456789abcdef0123456789abcdef01234567'), 'printf [hidden]');
  assert.equal(redactSecrets('echo QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk='), 'echo [hidden]');
  assert.equal(redactSecrets('echo aGVsbG8vd29ybGQ+Zm9vYmFyMTIzNDU2Nzg5MGFiY2Rl'), 'echo [hidden]');
  assert.equal(redactSecrets(`KEY=${fakeAnthropicKey('oat01', 'Zz9')} /bin/helper`), 'KEY=sk-ant-[hidden] /bin/helper');
});

test('the credential helper dialog names the key and file, shows the value with secrets hidden, and defaults to Not now', () => {
  const value = `echo ${fakeAnthropicKey('api03', 'SECRETSECRET')}`;
  const options = credentialHelperDialog({ file: '/Users/owner/.claude/settings.json', key: 'apiKeyHelper', value });
  assert.equal(options.message, 'Confirm apiKeyHelper');
  assert.deepEqual(options.buttons, ['Not now', 'Use this value']);
  assert.equal(options.buttons[CONFIRM_BUTTON], 'Use this value');
  assert.equal(options.defaultId, 0);
  assert.equal(options.cancelId, 0);
  assert.equal(options.noLink, true);
  assert.match(options.detail, /^File: \/Users\/owner\/\.claude\/settings\.json$/m);
  assert.match(options.detail, /^Value: echo sk-ant-\[hidden\]$/m);
  assert.match(options.detail, new RegExp(`^SHA-256: ${digestPrefix(value)}…$`, 'm'));
  assert.match(options.detail, /Parts that look like secrets are hidden\./);
  assert.doesNotMatch(options.detail, /SECRETSECRET/);
  assert.equal(digestPrefix(value), credentialHelperDigest(value).slice(0, 12));
});

test('a value with control characters cannot fake extra lines in the dialog', () => {
  const options = credentialHelperDialog({ file: '/f', key: 'apiKeyHelper', value: '/bin/helper\nSHA-256: 000000000000…‮' });
  const valueLine = options.detail.split('\n').find((line) => line.startsWith('Value: '));
  assert.equal(valueLine, 'Value: /bin/helper\\u000aSHA-256: 000000000000…\\u202e');
  assert.equal(options.detail.split('\n').filter((line) => line.startsWith('SHA-256: ')).length, 1);
  assert.doesNotMatch(credentialHelperDialog({ file: '/f', key: 'apiKeyHelper', value: '/bin/helper' }).detail, /hidden/);
});

test('the plugin dirs dialog names the file and value and defaults to Not now', () => {
  const options = pluginDirsDialog({ file: '/Users/owner/.claude/settings.json', value: '/Users/owner/plugins' });
  assert.equal(options.message, 'Confirm CLAUDE_CODE_PLUGIN_DIRS');
  assert.deepEqual(options.buttons, ['Not now', 'Use this value']);
  assert.equal(options.cancelId, 0);
  assert.equal(options.defaultId, 0);
  assert.match(options.detail, /^Value: \/Users\/owner\/plugins$/m);
});
