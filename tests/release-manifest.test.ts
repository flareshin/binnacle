import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { judgeManifest, MAX_NOTES_CHARS, MAX_ZIP_BYTES, zipNameFor } from '../src/main/update/manifest.ts';
import { RELEASE_KEYS } from '../src/main/update/releaseKeys.ts';
import { checkedRelease, newReleaseKey, publicKeyTextOf, signedManifest } from '../scripts/release/manifestFile.ts';

const INPUT = { bundleId: 'io.github.flareshin.binnacle', version: '0.2.0', arch: 'arm64', notes: 'Fixes.', zip: Buffer.from('zip bytes') };
const RUNNING = { bundleId: 'io.github.flareshin.binnacle', version: '0.1.0', arch: 'arm64' };

test('what the release script signs is what the app accepts, and only under that key', () => {
  const key = newReleaseKey();
  const signed = signedManifest(INPUT, key.privateKeyPem);
  const verdict = judgeManifest(signed.manifest, signed.signature, [key.publicKeyText], RUNNING);
  assert.equal(verdict.kind, 'update');
  assert.deepEqual(verdict.kind === 'update' && { name: verdict.manifest.zipName, size: verdict.manifest.zipSize }, { name: 'binnacle-0.2.0-arm64-mac.zip', size: 9 });
  assert.deepEqual(judgeManifest(signed.manifest, signed.signature, [newReleaseKey().publicKeyText], RUNNING), { kind: 'refused', reason: 'signature_not_ours' });
});

test('the public key text is 44 base64 characters and never the private key', () => {
  const key = newReleaseKey();
  assert.match(key.publicKeyText, /^[A-Za-z0-9+/]{43}=$/);
  assert.equal(publicKeyTextOf(key.privateKeyPem), key.publicKeyText);
  assert.ok(!key.privateKeyPem.includes(key.publicKeyText));
});

test('the release script signs only what the client would take as an update, and says plainly why not', () => {
  const key = newReleaseKey();
  const keys = [key.publicKeyText];
  const accepted = checkedRelease(INPUT, key.privateKeyPem, keys);
  assert.equal(accepted.kind, 'ok');
  assert.deepEqual(accepted.kind === 'ok' && judgeManifest(accepted.signed.manifest, accepted.signed.signature, keys, RUNNING).kind, 'update');
  const refusals: Array<[string, Parameters<typeof checkedRelease>[0], readonly string[], RegExp]> = [
    ['long notes', { ...INPUT, notes: 'n'.repeat(MAX_NOTES_CHARS + 1) }, keys, /the notes are 4001 characters; the app takes at most 4000/],
    ['pre-release version', { ...INPUT, version: '0.2.0-beta.1' }, keys, /version 0\.2\.0-beta\.1 is not a release version/],
    ['zip over the cap', { ...INPUT, zip: Buffer.alloc(MAX_ZIP_BYTES + 1) }, keys, new RegExp(`the zip is ${MAX_ZIP_BYTES + 1} bytes; the app takes at most ${MAX_ZIP_BYTES}`)],
    ['zero version', { ...INPUT, version: '0.0.0' }, keys, /version 0\.0\.0 is not higher than any running version/],
    ['key not listed', INPUT, [newReleaseKey().publicKeyText], new RegExp(`The signing key \\(public key ${key.publicKeyText.replace(/[+/]/g, '\\$&')}\\) is not in RELEASE_KEYS.*Add it to src/main/update/releaseKeys\\.ts first`)],
    ['no keys at all', INPUT, [], /is not in RELEASE_KEYS.*Add it to src\/main\/update\/releaseKeys\.ts first/],
  ];
  for (const [name, input, releaseKeys, message] of refusals) {
    const result = checkedRelease(input, key.privateKeyPem, releaseKeys);
    assert.equal(result.kind, 'refused', name);
    assert.match(result.kind === 'refused' ? result.message : '', message, name);
  }
});

test('the release script run for real with the empty RELEASE_KEYS of today exits non-zero, writes nothing and names the file to change', () => {
  const dist = mkdtempSync(path.join(os.tmpdir(), 'binnacle-release-'));
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  writeFileSync(path.join(dist, zipNameFor(version, 'arm64')), 'zip bytes');
  writeFileSync(path.join(dist, 'notes.txt'), 'Fixes.\n');
  const keyFile = path.join(dist, 'release-key.pem');
  writeFileSync(keyFile, newReleaseKey().privateKeyPem, { mode: 0o600 });
  const run = spawnSync(process.execPath, ['scripts/release/make-manifest.ts', dist, path.join(dist, 'notes.txt'), keyFile], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(RELEASE_KEYS.length, 0);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /is not in RELEASE_KEYS.*Add it to src\/main\/update\/releaseKeys\.ts first/);
  assert.deepEqual(readdirSync(dist).sort(), ['notes.txt', 'release-key.pem', zipNameFor(version, 'arm64')].sort());
});
