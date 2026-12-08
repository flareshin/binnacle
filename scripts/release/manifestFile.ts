import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { judgeManifest, MANIFEST_FORMAT, MAX_MANIFEST_BYTES, MAX_NOTES_CHARS, MAX_ZIP_BYTES, zipNameFor, type ManifestVerdict } from '../../src/main/update/manifest.ts';
import { parseReleaseVersion } from '../../src/main/update/version.ts';

const RAW_PUBLIC_KEY_BYTES = 32;
const LOWEST_RUNNING_VERSION = '0.0.0';
const RELEASE_KEYS_FILE = 'src/main/update/releaseKeys.ts';

export type CheckedRelease = { kind: 'ok'; signed: SignedManifest } | { kind: 'refused'; message: string };

export function checkedRelease(input: ReleaseInput, privateKeyPem: string, releaseKeys: readonly string[]): CheckedRelease {
  const signed = signedManifest(input, privateKeyPem);
  const verdict = judgeManifest(signed.manifest, signed.signature, releaseKeys, { bundleId: input.bundleId, version: LOWEST_RUNNING_VERSION, arch: input.arch });
  if (verdict.kind === 'update') return { kind: 'ok', signed };
  return { kind: 'refused', message: refusalMessage(verdict, input, signed, publicKeyTextOf(privateKeyPem)) };
}

function refusalMessage(verdict: Exclude<ManifestVerdict, { kind: 'update' }>, input: ReleaseInput, signed: SignedManifest, publicKeyText: string): string {
  if (verdict.kind === 'current') return `version ${input.version} is not higher than any running version, so no app would take it as an update.`;
  switch (verdict.reason) {
    case 'no_release_key':
    case 'signature_not_ours':
      return `The signing key (public key ${publicKeyText}) is not in RELEASE_KEYS, so every app would refuse this manifest. Add it to ${RELEASE_KEYS_FILE} first and ship a build with it.`;
    case 'manifest_too_large':
      return `the manifest is ${signed.manifest.byteLength} bytes; the app reads at most ${MAX_MANIFEST_BYTES}.`;
    case 'manifest_malformed':
      return malformedCause(input);
    default:
      return `the app would refuse this manifest (${verdict.reason}).`;
  }
}

function malformedCause(input: ReleaseInput): string {
  if (parseReleaseVersion(input.version) === null) return `version ${input.version} is not a release version (three numbers, no pre-release or build part).`;
  if (input.notes.length > MAX_NOTES_CHARS) return `the notes are ${input.notes.length} characters; the app takes at most ${MAX_NOTES_CHARS}.`;
  if (input.zip.byteLength === 0 || input.zip.byteLength > MAX_ZIP_BYTES) return `the zip is ${input.zip.byteLength} bytes; the app takes at most ${MAX_ZIP_BYTES}.`;
  return `the app would refuse this manifest as malformed (arch ${input.arch}).`;
}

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
