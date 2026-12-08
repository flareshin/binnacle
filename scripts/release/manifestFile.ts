import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { MANIFEST_FORMAT, zipNameFor } from '../../src/main/update/manifest.ts';

const RAW_PUBLIC_KEY_BYTES = 32;

export interface ReleaseInput {
  bundleId: string;
  version: string;
  arch: string;
  notes: string;
  zip: Uint8Array;
}

export interface SignedManifest {
  manifest: Buffer;
  signature: string;
}

export function signedManifest(input: ReleaseInput, privateKeyPem: string): SignedManifest {
  const manifest = Buffer.from(
    `${JSON.stringify(
      {
        format: MANIFEST_FORMAT,
        bundleId: input.bundleId,
        version: input.version,
        arch: input.arch,
        notes: input.notes,
        zip: { name: zipNameFor(input.version, input.arch), size: input.zip.byteLength, sha512: createHash('sha512').update(input.zip).digest('hex') },
      },
      null,
      2,
    )}\n`,
  );
  return { manifest, signature: sign(null, manifest, createPrivateKey(privateKeyPem)).toString('base64') };
}

export function newReleaseKey(): { privateKeyPem: string; publicKeyText: string } {
  const { privateKey } = generateKeyPairSync('ed25519');
  const privateKeyPem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  return { privateKeyPem, publicKeyText: publicKeyTextOf(privateKeyPem) };
}

export function publicKeyTextOf(privateKeyPem: string): string {
  const der = createPublicKey(createPrivateKey(privateKeyPem)).export({ format: 'der', type: 'spki' });
  return der.subarray(-RAW_PUBLIC_KEY_BYTES).toString('base64');
}
