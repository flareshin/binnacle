import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import test from 'node:test';
import { judgeManifest, MAX_MANIFEST_BYTES, MAX_ZIP_BYTES, zipNameFor, type RunningApp } from '../src/main/update/manifest.ts';
import { isNewerVersion, parseReleaseVersion } from '../src/main/update/version.ts';

const RUNNING: RunningApp = { bundleId: 'io.github.flareshin.binnacle', version: '0.1.0', arch: 'arm64' };
const SHA = 'ab'.repeat(64);

function releaseKey(): { privateKey: KeyObject; publicText: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicText: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') };
}

function manifestBytes(overrides: Record<string, unknown> = {}, zip: Record<string, unknown> = {}): Uint8Array {
  const version = (overrides.version as string | undefined) ?? '0.2.0';
  return Buffer.from(JSON.stringify({ format: 1, bundleId: RUNNING.bundleId, version, arch: 'arm64', notes: 'Fixes.', zip: { name: zipNameFor(version, 'arm64'), size: 1000, sha512: SHA, ...zip }, ...overrides }));
}

function signed(bytes: Uint8Array, privateKey: KeyObject): string {
  return sign(null, bytes, privateKey).toString('base64');
}

const OURS = releaseKey();

function judged(bytes: Uint8Array, running: RunningApp = RUNNING) {
  return judgeManifest(bytes, signed(bytes, OURS.privateKey), [OURS.publicText], running);
}

test('a release version is three plain numbers, and newer means higher at the first part that differs', () => {
  assert.deepEqual(parseReleaseVersion('1.20.3'), [1, 20, 3]);
  for (const text of ['1.2', '1.2.3.4', 'v1.2.3', '1.2.3-beta', '01.2.3', '1.2.3 ', '', '1.2.x', '1.2.3\n']) assert.equal(parseReleaseVersion(text), null, text);
  assert.equal(isNewerVersion([0, 10, 0], [0, 9, 9]), true);
  assert.equal(isNewerVersion([1, 0, 0], [0, 99, 99]), true);
  assert.equal(isNewerVersion([0, 1, 0], [0, 1, 0]), false);
  assert.equal(isNewerVersion([0, 1, 9], [0, 2, 0]), false);
});

test('a manifest signed by a release key that names a higher version is an update, with the fields the download needs', () => {
  assert.deepEqual(judged(manifestBytes()), { kind: 'update', manifest: { version: '0.2.0', zipName: 'binnacle-0.2.0-arm64-mac.zip', zipSize: 1000, zipSha512: SHA, notes: 'Fixes.' } });
});

test('the same or a lower version is not an update, so a replayed old manifest cannot move the app back', () => {
  assert.deepEqual(judged(manifestBytes({ version: '0.1.0' })), { kind: 'current', version: '0.1.0' });
  assert.deepEqual(judged(manifestBytes({ version: '0.0.9' })), { kind: 'current', version: '0.0.9' });
});

test('with no release key in the build nothing is trusted, whatever the signature says', () => {
  const bytes = manifestBytes();
  assert.deepEqual(judgeManifest(bytes, signed(bytes, OURS.privateKey), [], RUNNING), { kind: 'refused', reason: 'no_release_key' });
});

test('the signature is checked over the raw bytes before anything is parsed', () => {
  const bytes = manifestBytes();
  const other = releaseKey();
  assert.deepEqual(judgeManifest(bytes, signed(bytes, other.privateKey), [OURS.publicText], RUNNING), { kind: 'refused', reason: 'signature_not_ours' });
  const spaced = Buffer.from(` ${Buffer.from(bytes).toString('utf8')}`);
  assert.deepEqual(judgeManifest(spaced, signed(bytes, OURS.privateKey), [OURS.publicText], RUNNING), { kind: 'refused', reason: 'signature_not_ours' });
  const garbage = Buffer.from('not json');
  assert.deepEqual(judgeManifest(garbage, signed(bytes, OURS.privateKey), [OURS.publicText], RUNNING), { kind: 'refused', reason: 'signature_not_ours' });
  assert.deepEqual(judged(garbage), { kind: 'refused', reason: 'manifest_malformed' });
  for (const signature of ['', 'AAAA', '!!!', signed(bytes, OURS.privateKey).slice(0, -4)]) {
    assert.deepEqual(judgeManifest(bytes, signature, [OURS.publicText], RUNNING), { kind: 'refused', reason: 'signature_malformed' }, signature);
  }
});

test('any one of several release keys is enough, and a malformed key in the list trusts nothing by itself', () => {
  const bytes = manifestBytes();
  const next = releaseKey();
  assert.equal(judgeManifest(bytes, signed(bytes, next.privateKey), [OURS.publicText, next.publicText], RUNNING).kind, 'update');
  assert.deepEqual(judgeManifest(bytes, signed(bytes, next.privateKey), ['AAAA', 'not a key'], RUNNING), { kind: 'refused', reason: 'signature_not_ours' });
});

test('a signed manifest for another app, another architecture or an odd shape is refused', () => {
  assert.deepEqual(judged(manifestBytes({ bundleId: 'com.example.other' })), { kind: 'refused', reason: 'other_app' });
  assert.deepEqual(judged(manifestBytes({ arch: 'x64' }, { name: zipNameFor('0.2.0', 'x64') })), { kind: 'refused', reason: 'other_arch' });
  const malformed: Uint8Array[] = [
    manifestBytes({ format: 2 }),
    manifestBytes({ version: '0.2' }),
    manifestBytes({ notes: 7 }),
    manifestBytes({ notes: 'n'.repeat(4001) }),
    manifestBytes({ arch: '../x' }),
    manifestBytes({}, { name: '../../binnacle-0.2.0-arm64-mac.zip' }),
    manifestBytes({}, { name: 'binnacle-0.3.0-arm64-mac.zip' }),
    manifestBytes({}, { size: 0 }),
    manifestBytes({}, { size: MAX_ZIP_BYTES + 1 }),
    manifestBytes({}, { size: 1.5 }),
    manifestBytes({}, { sha512: 'AB'.repeat(64) }),
    manifestBytes({}, { sha512: 'ab'.repeat(63) }),
    Buffer.from('[]'),
    Buffer.from('null'),
    Buffer.from([0xff, 0xfe]),
  ];
  for (const bytes of malformed) assert.deepEqual(judged(bytes), { kind: 'refused', reason: 'manifest_malformed' }, Buffer.from(bytes).toString('utf8'));
  const large = Buffer.alloc(MAX_MANIFEST_BYTES + 1, 0x20);
  assert.deepEqual(judged(large), { kind: 'refused', reason: 'manifest_too_large' });
  assert.deepEqual(judged(manifestBytes(), { ...RUNNING, version: 'dev' }), { kind: 'refused', reason: 'running_version_unknown' });
});
