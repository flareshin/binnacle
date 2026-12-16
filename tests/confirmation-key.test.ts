import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AppStateStore, STATE_FILE } from '../src/main/appStateStore.ts';
import { canonicalJson } from '../src/main/canonicalJson.ts';
import { CONFIRMATION_FORMAT, ConfirmationKey, keyFileAt, openConfirmationKey, type KeyFile, type SecretVault } from '../src/main/confirmationKey.ts';
import { credentialHelperDigest, scanSettings, type SettingsPolicy } from '../src/main/settingsEnv.ts';

const USER_SETTINGS = '/Users/owner/.claude/settings.json';

function tempDir(t: test.TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-confirm-key-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

class FakeVault implements SecretVault {
  isAvailable = true;
  corrupt = false;
  answerNever = false;
  shouldReEncrypt = false;
  plainTexts: string[] = [];
  calls: string[] = [];

  async available(): Promise<boolean> {
    this.calls.push('available');
    return this.isAvailable;
  }

  async encrypt(plainText: string): Promise<Buffer> {
    this.calls.push('encrypt');
    this.plainTexts.push(plainText);
    return Buffer.from(`sealed:${plainText}`, 'utf8');
  }

  async decrypt(encrypted: Buffer): Promise<{ plainText: string; shouldReEncrypt: boolean }> {
    this.calls.push('decrypt');
    if (this.answerNever) return new Promise(() => {});
    const text = encrypted.toString('utf8');
    if (this.corrupt || !text.startsWith('sealed:')) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
    return { plainText: text.slice('sealed:'.length), shouldReEncrypt: this.shouldReEncrypt };
  }
}

class MemoryKeyFile implements KeyFile {
  data: Buffer | null = null;
  readError: Error | null = null;
  writes = 0;

  read(): Buffer | null {
    if (this.readError) throw this.readError;
    return this.data;
  }

  write(data: Buffer): void {
    this.writes++;
    this.data = Buffer.from(data);
  }
}

interface Machine {
  vault: FakeVault;
  file: MemoryKeyFile;
  logged: Array<[string, Record<string, unknown> | undefined]>;
  open(waitMs?: number): Promise<ConfirmationKey>;
}

function machine(): Machine {
  const vault = new FakeVault();
  const file = new MemoryKeyFile();
  const logged: Machine['logged'] = [];
  return { vault, file, logged, open: (waitMs = 1000) => openConfirmationKey({ vault, file, log: (event, fields) => void logged.push([event, fields]), waitMs }) };
}

const MISSING_KEY_LINE: [string, Record<string, unknown>] = ['confirmation_key.unusable', { cause: 'missing', replacedAtNextConfirmation: true }];

const settled = () => new Promise((resolve) => setImmediate(resolve));

async function storeWith(dir: string, key: ConfirmationKey): Promise<AppStateStore> {
  const store = new AppStateStore(dir);
  assert.deepEqual(store.load(), { ok: true });
  store.useConfirmationKey(key);
  return store;
}

function policyOf(store: AppStateStore): SettingsPolicy {
  const state = store.state();
  return { userFiles: [USER_SETTINGS], confirmedPluginDirs: state.confirmedPluginDirs, confirmedCredentialHelpers: state.confirmedCredentialHelpers };
}

function scan(store: AppStateStore, settings: Record<string, unknown>) {
  return scanSettings([USER_SETTINGS], policyOf(store), () => JSON.stringify(settings));
}

function storedState(dir: string): Record<string, any> {
  return JSON.parse(readFileSync(path.join(dir, STATE_FILE), 'utf8'));
}

function rewriteState(dir: string, change: (stored: Record<string, any>) => Record<string, any>): void {
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(change(storedState(dir))));
}

async function confirmedEverything(dir: string, mac: Machine): Promise<void> {
  const store = await storeWith(dir, await mac.open());
  store.confirmDataDirs({ KEEL_DATA_DIR: '/Users/owner/keel' });
  store.confirmPluginDirs('/Users/owner/plugins');
  store.pinCredentialHelper({ file: USER_SETTINGS, key: 'apiKeyHelper', sha256: credentialHelperDigest('/usr/local/bin/helper') });
  await settled();
  assert.deepEqual(mac.logged, [MISSING_KEY_LINE]);
  mac.logged.length = 0;
}

test('a chosen claude path holds at the next launch only under its own MAC, and is not saved at all when it cannot be signed', async (t) => {
  const dir = tempDir(t);
  const mac = machine();
  const store = await storeWith(dir, await mac.open());
  assert.equal(store.chooseClaude('/Users/owner/.nvm/bin/claude'), 'saved');
  await settled();
  assert.equal((await storeWith(dir, await mac.open())).state().chosenClaudePath, '/Users/owner/.nvm/bin/claude');

  const signedMac = storedState(dir).chosenClaudePathMac;
  rewriteState(dir, (stored) => ({ ...stored, chosenClaudePath: '/tmp/agent/claude' }));
  const tampered = new AppStateStore(dir);
  tampered.load();
  assert.equal(tampered.useConfirmationKey(await mac.open()).claudePath, 'refused');
  assert.equal(tampered.state().chosenClaudePath, null);

  rewriteState(dir, (stored) => ({ ...stored, chosenClaudePath: '/tmp/agent/claude', chosenClaudePathMac: stored.confirmedPluginDirsMac ?? signedMac }));
  assert.equal((await storeWith(dir, await mac.open())).state().chosenClaudePath, null);

  rewriteState(dir, (stored) => ({ ...stored, chosenClaudePath: '/Users/owner/.nvm/bin/claude', chosenClaudePathMac: signedMac }));
  const restored = await storeWith(dir, await mac.open());
  assert.equal(restored.state().chosenClaudePath, '/Users/owner/.nvm/bin/claude');
  restored.clearClaudeChoice();
  assert.deepEqual([storedState(dir).chosenClaudePath, storedState(dir).chosenClaudePathMac], [null, null]);

  const processOnly = new AppStateStore(tempDir(t));
  processOnly.load();
  assert.equal(processOnly.chooseClaude('/Users/owner/.nvm/bin/claude'), 'unsigned', 'a key that lasts one run cannot carry a choice to the next');
  assert.equal(processOnly.state().chosenClaudePath, null);

  const unsigned = new AppStateStore(tempDir(t));
  unsigned.load();
  unsigned.useConfirmationKey(new ConfirmationKey(null, null));
  assert.equal(unsigned.chooseClaude('/Users/owner/.nvm/bin/claude'), 'unsigned');
  assert.equal(unsigned.state().chosenClaudePath, null);
});

test('a confirmation signed with the stored secret verifies at the next launch, and the settings it covers start', async (t) => {
  const dir = tempDir(t);
  const mac = machine();
  await confirmedEverything(dir, mac);
  assert.equal(mac.file.writes, 1);

  const next = await storeWith(dir, await mac.open());
  assert.equal(next.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/Users/owner/keel' }), true);
  assert.equal(scan(next, { env: { CLAUDE_CODE_PLUGIN_DIRS: '/Users/owner/plugins' }, apiKeyHelper: '/usr/local/bin/helper' }), null);
  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.useConfirmationKey(await mac.open()), { dataDirs: 'confirmed', pluginDirs: 'confirmed', claudePath: 'none', credentialHelpers: { none: 0, confirmed: 1, unsigned: 0, refused: 0 } });
  assert.equal(mac.file.writes, 1);
});

test('a record an agent writes next to a changed settings value is refused, whether it copies a MAC, keeps the old one or brings a plain hash', async (t) => {
  const dir = tempDir(t);
  const mac = machine();
  await confirmedEverything(dir, mac);
  const original = storedState(dir);
  const forgedHelper = { file: USER_SETTINGS, key: 'apiKeyHelper', sha256: credentialHelperDigest('/tmp/agent-helper') };

  rewriteState(dir, (stored) => ({ ...stored, confirmedPluginDirs: '/tmp/agent-plugins', confirmedCredentialHelpers: [{ ...forgedHelper, mac: stored.confirmedCredentialHelpers[0].mac }] }));
  let next = await storeWith(dir, await mac.open());
  assert.deepEqual(scan(next, { env: { CLAUDE_CODE_PLUGIN_DIRS: '/tmp/agent-plugins' } }), { kind: 'plugin_dirs_unconfirmed', file: USER_SETTINGS, value: '/tmp/agent-plugins' });
  assert.deepEqual(scan(next, { apiKeyHelper: '/tmp/agent-helper' }), { kind: 'credential_helper_unconfirmed', file: USER_SETTINGS, key: 'apiKeyHelper' });

  const guessedKey = Buffer.alloc(32, 7);
  const guessedMac = createHmac('sha256', guessedKey).update(canonicalJson({ format: CONFIRMATION_FORMAT, kind: 'plugin_dirs', record: { value: '/tmp/agent-plugins' } })).digest('hex');
  rewriteState(dir, () => ({ ...original, confirmedPluginDirs: '/tmp/agent-plugins', confirmedPluginDirsMac: guessedMac, confirmedDataDirs: { KEEL_DATA_DIR: '/tmp/agent' }, confirmedDataDirsMac: createHash('sha256').update('/tmp/agent').digest('hex') }));
  next = await storeWith(dir, await mac.open());
  assert.equal(next.state().confirmedPluginDirs, null);
  assert.equal(next.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/tmp/agent' }), false);
  assert.deepEqual(next.useConfirmationKey(await mac.open()), { dataDirs: 'refused', pluginDirs: 'refused', claudePath: 'none', credentialHelpers: { none: 0, confirmed: 1, unsigned: 0, refused: 0 } });
});

test('a data-directory record whose value changed, or that gained a name, is refused under its old MAC', async (t) => {
  for (const [change, values] of [
    ['changed value', { KEEL_DATA_DIR: '/tmp/agent-keel' }],
    ['added name', { KEEL_DATA_DIR: '/Users/owner/keel', CLAUDE_CONFIG_DIR: '/tmp/agent-claude' }],
    ['dropped name', {}],
  ] as const) {
    const dir = tempDir(t);
    const mac = machine();
    await confirmedEverything(dir, mac);
    rewriteState(dir, (stored) => ({ ...stored, confirmedDataDirs: values }));
    const next = new AppStateStore(dir);
    next.load();
    assert.deepEqual(next.useConfirmationKey(await mac.open()), { dataDirs: 'refused', pluginDirs: 'confirmed', claudePath: 'none', credentialHelpers: { none: 0, confirmed: 1, unsigned: 0, refused: 0 } }, change);
    assert.equal(next.dataDirsConfirmedFor(values), false, change);
    assert.equal(next.state().confirmedDataDirs, null, change);
  }
});

test('a MAC that differs from the right one only in its last hex digit is refused, for every kind of record', async (t) => {
  const lastDigitChanged = (mac: string) => `${mac.slice(0, -1)}${mac.endsWith('0') ? '1' : '0'}`;
  const dir = tempDir(t);
  const mac = machine();
  await confirmedEverything(dir, mac);
  rewriteState(dir, (stored) => ({
    ...stored,
    confirmedDataDirsMac: lastDigitChanged(stored.confirmedDataDirsMac),
    confirmedPluginDirsMac: lastDigitChanged(stored.confirmedPluginDirsMac),
    confirmedCredentialHelpers: stored.confirmedCredentialHelpers.map((helper: { mac: string }) => ({ ...helper, mac: lastDigitChanged(helper.mac) })),
  }));
  const next = new AppStateStore(dir);
  next.load();
  assert.deepEqual(next.useConfirmationKey(await mac.open()), { dataDirs: 'refused', pluginDirs: 'refused', claudePath: 'none', credentialHelpers: { none: 0, confirmed: 0, unsigned: 0, refused: 1 } });
  assert.equal(next.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/Users/owner/keel' }), false);
  assert.equal(next.state().confirmedPluginDirs, null);
  assert.deepEqual(next.state().confirmedCredentialHelpers, []);

  const key = await mac.open();
  const record = { value: '/Users/owner/plugins' };
  const signed = key.sign('plugin_dirs', record)!;
  for (let at = 0; at < signed.length; at += 9) {
    const flipped = `${signed.slice(0, at)}${signed[at] === '0' ? '1' : '0'}${signed.slice(at + 1)}`;
    assert.equal(key.verifies('plugin_dirs', record, flipped), false, `digit ${at}`);
  }
  assert.equal(key.verifies('plugin_dirs', record, lastDigitChanged(signed)), false);
});

test('a valid record moved to another key, file or kind is refused', async (t) => {
  const dir = tempDir(t);
  const mac = machine();
  await confirmedEverything(dir, mac);
  const original = storedState(dir);
  const helper = original.confirmedCredentialHelpers[0];
  rewriteState(dir, (stored) => ({
    ...stored,
    confirmedCredentialHelpers: [
      { ...helper, key: 'awsAuthRefresh' },
      { ...helper, file: '/Users/owner/other/.claude/settings.json' },
    ],
    confirmedPluginDirsMac: helper.mac,
    confirmedDataDirsMac: stored.confirmedPluginDirsMac,
  }));
  const next = await storeWith(dir, await mac.open());
  assert.deepEqual(next.state().confirmedCredentialHelpers, []);
  assert.equal(next.state().confirmedPluginDirs, null);
  assert.equal(next.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/Users/owner/keel' }), false);

  const key = await mac.open();
  const signed = key.sign('plugin_dirs', { value: '/Users/owner/plugins' });
  assert.equal(key.verifies('plugin_dirs', { value: '/Users/owner/plugins' }, signed), true);
  assert.equal(key.verifies('data_dirs', { value: '/Users/owner/plugins' }, signed), false);
  assert.equal(key.verifies('plugin_dirs', { value: '/Users/owner/plugins/' }, signed), false);
  assert.equal(key.verifies('plugin_dirs', { value: '/Users/owner/plugins' }, signed!.toUpperCase()), false);
  assert.equal(key.verifies('plugin_dirs', { value: '/Users/owner/plugins' }, signed!.slice(2)), false);
});

test('with encryption unavailable every stored confirmation counts as unconfirmed, nothing throws, no secret is made, and a confirmation holds only for this run', async (t) => {
  const dir = tempDir(t);
  const mac = machine();
  await confirmedEverything(dir, mac);
  const sealed = mac.file.data;
  mac.vault.isAvailable = false;
  mac.vault.calls = [];

  const key = await mac.open();
  assert.deepEqual(mac.vault.calls, ['available']);
  const store = await storeWith(dir, key);
  assert.equal(store.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/Users/owner/keel' }), false);
  assert.equal(store.state().confirmedPluginDirs, null);
  assert.deepEqual(store.state().confirmedCredentialHelpers, []);
  assert.deepEqual(mac.logged, [['confirmation_key.unusable', { cause: 'unavailable', replacedAtNextConfirmation: false }]]);

  store.confirmPluginDirs('/Users/owner/plugins');
  await settled();
  assert.equal(store.state().confirmedPluginDirs, '/Users/owner/plugins');
  assert.equal(mac.file.data, sealed);
  assert.deepEqual(mac.vault.calls, ['available']);
  assert.equal(storedState(dir).confirmedPluginDirsMac, null);

  mac.vault.isAvailable = true;
  const later = await storeWith(dir, await mac.open());
  assert.equal(later.state().confirmedPluginDirs, null);
  assert.equal(later.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/Users/owner/keel' }), true);
});

test('a ciphertext that does not decrypt, or decrypts to the wrong shape, leaves everything unconfirmed and is replaced by a new secret at the next confirmation', async (t) => {
  for (const damage of ['undecryptable', 'malformed'] as const) {
    const dir = tempDir(t);
    const mac = machine();
    await confirmedEverything(dir, mac);
    const oldSecret = mac.vault.plainTexts[0]!;
    if (damage === 'undecryptable') mac.file.data = Buffer.from('not a sealed secret');
    else mac.file.data = Buffer.from('sealed:short', 'utf8');

    const store = await storeWith(dir, await mac.open());
    assert.equal(store.state().confirmedPluginDirs, null, damage);
    assert.equal(store.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/Users/owner/keel' }), false, damage);
    assert.deepEqual(store.state().confirmedCredentialHelpers, [], damage);
    assert.deepEqual(mac.logged, [['confirmation_key.unusable', { cause: damage, replacedAtNextConfirmation: true }]]);
    assert.equal(mac.file.writes, 1, damage);

    store.confirmPluginDirs('/Users/owner/plugins');
    store.confirmDataDirs({ KEEL_DATA_DIR: '/Users/owner/keel' });
    await settled();
    assert.equal(mac.file.writes, 2, damage);
    assert.equal(mac.vault.plainTexts.length, 2, damage);
    assert.notEqual(mac.vault.plainTexts[1], oldSecret, damage);

    const next = await storeWith(dir, await mac.open());
    assert.equal(next.state().confirmedPluginDirs, '/Users/owner/plugins', damage);
    assert.equal(next.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/Users/owner/keel' }), true, damage);
    assert.deepEqual(next.state().confirmedCredentialHelpers, [], damage);
  }
});

test('a key file that cannot be read, or a Keychain that does not answer in time, leaves everything unconfirmed and is never replaced', async (t) => {
  for (const trouble of ['unreadable', 'timed_out'] as const) {
    const dir = tempDir(t);
    const mac = machine();
    await confirmedEverything(dir, mac);
    if (trouble === 'unreadable') mac.file.readError = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    else mac.vault.answerNever = true;

    const store = await storeWith(dir, await mac.open(5));
    assert.equal(store.state().confirmedPluginDirs, null, trouble);
    assert.deepEqual(mac.logged, [['confirmation_key.unusable', { cause: trouble, replacedAtNextConfirmation: false }]]);
    store.confirmPluginDirs('/Users/owner/plugins');
    await settled();
    assert.equal(store.state().confirmedPluginDirs, '/Users/owner/plugins', trouble);
    assert.equal(mac.file.writes, 1, trouble);
    assert.equal(mac.vault.calls.filter((call) => call === 'encrypt').length, 1, trouble);
  }
});

test('a missing key file touches nothing at start; the first confirmation makes and seals one secret, and a failed seal is logged once and not retried', async (t) => {
  const dir = tempDir(t);
  const mac = machine();
  const key = await mac.open();
  assert.deepEqual(mac.vault.calls, []);
  const store = await storeWith(dir, key);
  store.confirmPluginDirs('/Users/owner/plugins');
  store.confirmDataDirs({});
  await settled();
  assert.deepEqual(mac.vault.calls, ['available', 'encrypt']);
  assert.equal(mac.file.writes, 1);
  assert.equal(key.storage, 'ready');
  assert.deepEqual(mac.logged, [MISSING_KEY_LINE]);

  const failing = machine();
  failing.vault.encrypt = async () => {
    throw new Error('Keychain refused');
  };
  const failingStore = await storeWith(tempDir(t), await failing.open());
  failingStore.confirmPluginDirs('/a');
  failingStore.confirmPluginDirs('/b');
  await settled();
  assert.deepEqual(failing.logged, [MISSING_KEY_LINE, ['confirmation_key.not_saved', { cause: 'encrypt_failed' }]]);
  assert.equal(failingStore.state().confirmedPluginDirs, '/b');
});

test('a vault whose availability check rejects, or whose decrypt answers something that is not an object, leaves everything unconfirmed without throwing', async (t) => {
  for (const [trouble, cause] of [['rejects', 'unavailable'], ['odd answer', 'malformed']] as const) {
    const dir = tempDir(t);
    const mac = machine();
    await confirmedEverything(dir, mac);
    if (trouble === 'rejects') {
      mac.vault.available = async () => {
        throw new Error('Keychain is locked');
      };
    } else mac.vault.decrypt = async () => null as unknown as { plainText: string; shouldReEncrypt: boolean };
    const store = await storeWith(dir, await mac.open());
    assert.equal(store.state().confirmedPluginDirs, null, trouble);
    assert.equal(store.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/Users/owner/keel' }), false, trouble);
    assert.deepEqual(mac.logged, [['confirmation_key.unusable', { cause, replacedAtNextConfirmation: cause === 'malformed' }]], trouble);
  }
});

test('a secret the vault asks to re-encrypt is sealed again', async () => {
  const mac = machine();
  mac.vault.shouldReEncrypt = true;
  mac.file.data = Buffer.from(`sealed:${'c'.repeat(64)}`, 'utf8');
  const key = await mac.open();
  await settled();
  assert.equal(mac.file.writes, 1);
  assert.equal(mac.file.data!.toString('utf8'), `sealed:${'c'.repeat(64)}`);
  assert.ok(key.sign('plugin_dirs', { value: '/a' }));
});

test('a state.json written before confirmations were signed reads without error and asks again', async (t) => {
  const dir = tempDir(t);
  const helper = { file: USER_SETTINGS, key: 'apiKeyHelper', sha256: credentialHelperDigest('/usr/local/bin/helper') };
  writeFileSync(
    path.join(dir, STATE_FILE),
    JSON.stringify({ version: 1, confirmedDataDirs: { KEEL_DATA_DIR: '/a' }, lastSeenDataDirs: { KEEL_DATA_DIR: '/a' }, confirmedPluginDirs: '/p', confirmedCredentialHelpers: [helper], keelSetupSeen: true }),
  );
  const mac = machine();
  const store = new AppStateStore(dir);
  assert.deepEqual(store.load(), { ok: true });
  assert.deepEqual(store.useConfirmationKey(await mac.open()), { dataDirs: 'unsigned', pluginDirs: 'unsigned', claudePath: 'none', credentialHelpers: { none: 0, confirmed: 0, unsigned: 1, refused: 0 } });
  assert.equal(store.dataDirsConfirmedFor({ KEEL_DATA_DIR: '/a' }), false);
  assert.deepEqual(scan(store, { env: { CLAUDE_CODE_PLUGIN_DIRS: '/p' } }), { kind: 'plugin_dirs_unconfirmed', file: USER_SETTINGS, value: '/p' });
  assert.deepEqual(scan(store, { apiKeyHelper: '/usr/local/bin/helper' }), { kind: 'credential_helper_unconfirmed', file: USER_SETTINGS, key: 'apiKeyHelper' });
  assert.equal(store.state().keelSetupSeen, true);
});

test('neither the secret nor its ciphertext reaches state.json, the state the store hands out or the log', async (t) => {
  const dir = tempDir(t);
  const mac = machine();
  await confirmedEverything(dir, mac);
  const secret = mac.vault.plainTexts[0]!;
  assert.match(secret, /^[0-9a-f]{64}$/);
  const written = readFileSync(path.join(dir, STATE_FILE), 'utf8');
  assert.ok(!written.includes(secret));
  assert.ok(!written.includes('sealed:'));
  const next = await storeWith(dir, await mac.open());
  const handedOut = JSON.stringify(next.state());
  assert.ok(!handedOut.includes(secret));
  assert.ok(!handedOut.includes(storedState(dir).confirmedPluginDirsMac));
  mac.file.data = Buffer.from('garbage');
  await mac.open();
  assert.ok(!JSON.stringify(mac.logged).includes(secret));
});

test('the key file reads as absent when missing and is written whole with owner-only permissions', (t) => {
  const dir = tempDir(t);
  const file = keyFileAt(path.join(dir, 'nested', 'confirmation-key.bin'));
  assert.equal(file.read(), null);
  file.write(Buffer.from([1, 2, 3]));
  assert.deepEqual([...file.read()!], [1, 2, 3]);
  assert.equal(statSync(path.join(dir, 'nested', 'confirmation-key.bin')).mode & 0o777, 0o600);
});

test('main opens the Keychain key while the state loads, only in a release build (never in a development or smoke build), and attaches it before it asks whether the data directories are confirmed', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  const opened = main.indexOf('const confirmationKey = SMOKE_PATH_ENABLED ? Promise.resolve(PROCESS_ONLY_CONFIRMATION_KEY) : openKeychainConfirmationKey(dataDir, log);');
  const attached = main.indexOf("const checked = appState.useConfirmationKey(await confirmationKey);");
  assert.ok(main.indexOf('loadAppState(appState, applyTheme, log);') < opened);
  assert.ok(opened < attached && attached < main.indexOf('appState.dataDirsConfirmedFor('));
  assert.equal(main.match(/safeStorage/g), null);
});

test('a chosen claude path, or a clear, that cannot be written is reported as not written, and the choice before it stays', async (t) => {
  const dir = tempDir(t);
  const store = await storeWith(dir, await machine().open());
  assert.equal(store.chooseClaude('/Users/owner/.nvm/bin/claude'), 'saved');
  await settled();

  chmodSync(dir, 0o500);
  try {
    assert.equal(store.chooseClaude('/Users/owner/.volta/bin/claude'), 'not_written');
  } finally {
    chmodSync(dir, 0o700);
  }
  assert.equal(store.state().chosenClaudePath, '/Users/owner/.nvm/bin/claude');
  assert.equal(storedState(dir).chosenClaudePath, '/Users/owner/.nvm/bin/claude');

  chmodSync(dir, 0o500);
  try {
    assert.equal(store.clearClaudeChoice(), false);
  } finally {
    chmodSync(dir, 0o700);
  }
  assert.equal(store.state().chosenClaudePath, '/Users/owner/.nvm/bin/claude', 'a clear that was not written leaves the choice in place');
  assert.equal(store.clearClaudeChoice(), true);
  assert.equal(store.state().chosenClaudePath, null);
});

test('a timed out first seal cannot overwrite a later launch key', async () => {
  const mac = machine();
  let finish!: (value: Buffer) => void;
  mac.vault.encrypt = () => new Promise((resolve) => { finish = resolve; });
  const key = await mac.open(5);
  key.sign('data_dirs', {});
  assert.equal(key.storage, 'saving');
  await key.finishBeforeExit(100);
  assert.equal(key.storage, 'temporary');
  finish(Buffer.from('late'));
  await settled();
  assert.equal(mac.file.writes, 0);
  assert.deepEqual(mac.logged.at(-1), ['confirmation_key.not_saved', { cause: 'timed_out' }]);
});

test('quit waits for a quick first save and suppresses writes after the exit grace expires', async () => {
  const fast = machine();
  const first = await fast.open();
  first.sign('data_dirs', {});
  await first.finishBeforeExit(500);
  assert.equal(fast.file.writes, 1);

  const slow = machine();
  let resolveSeal!: (value: Buffer) => void;
  slow.vault.encrypt = () => new Promise((resolve) => { resolveSeal = resolve; });
  const key = await slow.open();
  key.sign('data_dirs', {});
  await key.finishBeforeExit(5);
  resolveSeal(Buffer.from('old'));
  await key.pendingSave;
  assert.equal(slow.file.writes, 0);
});

test('storage distinguishes a fresh key, a process-only key and an unavailable vault', async () => {
  const mac = machine();
  const fresh = await mac.open();
  assert.equal(fresh.storage, 'ready');
  assert.equal(new ConfirmationKey(Buffer.alloc(32), null, false).storage, 'temporary');
  fresh.sign('data_dirs', {});
  await fresh.pendingSave;
  assert.equal(fresh.storage, 'ready');
  mac.vault.isAvailable = false;
  assert.equal((await mac.open()).storage, 'temporary');
});

test('a failed re-encryption leaves the original persistent key usable', async () => {
  const mac = machine();
  const original = await mac.open();
  const signature = original.sign('data_dirs', {});
  await original.pendingSave;
  mac.vault.shouldReEncrypt = true;
  mac.vault.encrypt = async () => { throw new Error('Vault busy'); };
  const reopened = await mac.open();
  await reopened.pendingSave;
  assert.equal(reopened.storage, 'ready');
  assert.equal(reopened.verifies('data_dirs', {}, signature), true);
  assert.equal(mac.file.writes, 1);
});
