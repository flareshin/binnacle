import assert from 'node:assert/strict';
import test from 'node:test';
import { judgeManifest } from '../src/main/update/manifest.ts';
import { newReleaseKey, publicKeyTextOf, signedManifest } from '../scripts/release/manifestFile.ts';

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
