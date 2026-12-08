import { createPublicKey, verify } from 'node:crypto';
import { isNewerVersion, parseReleaseVersion } from './version.ts';

export const MANIFEST_FORMAT = 1;
export const MAX_MANIFEST_BYTES = 64 * 1024;
export const MAX_ZIP_BYTES = 400 * 1024 * 1024;
export const MAX_NOTES_CHARS = 4000;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const ED25519_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
const SHA512_HEX = /^[0-9a-f]{128}$/;
const ARCH = /^(arm64|x64)$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export interface RunningApp {
  bundleId: string;
  version: string;
  arch: string;
}

export interface UpdateManifest {
  version: string;
  zipName: string;
  zipSize: number;
  zipSha512: string;
  notes: string;
}

export type ManifestRefusal =
  | 'no_release_key'
  | 'manifest_too_large'
  | 'signature_malformed'
  | 'signature_not_ours'
  | 'manifest_malformed'
  | 'other_app'
  | 'other_arch'
  | 'running_version_unknown';

export type ManifestVerdict = { kind: 'update'; manifest: UpdateManifest } | { kind: 'current'; version: string } | { kind: 'refused'; reason: ManifestRefusal };

export function zipNameFor(version: string, arch: string): string {
  return `binnacle-${version}-${arch}-mac.zip`;
}

export function judgeManifest(bytes: Uint8Array, signatureText: string, releaseKeys: readonly string[], running: RunningApp): ManifestVerdict {
  if (releaseKeys.length === 0) return refused('no_release_key');
  if (bytes.byteLength > MAX_MANIFEST_BYTES) return refused('manifest_too_large');
  const signature = decodedBase64(signatureText.trim(), ED25519_SIGNATURE_BYTES);
  if (signature === null) return refused('signature_malformed');
  if (!releaseKeys.some((key) => signedBy(key, bytes, signature))) return refused('signature_not_ours');
  const manifest = parsedManifest(bytes);
  if (manifest === null) return refused('manifest_malformed');
  if (manifest.bundleId !== running.bundleId) return refused('other_app');
  if (manifest.arch !== running.arch) return refused('other_arch');
  const runningVersion = parseReleaseVersion(running.version);
  if (runningVersion === null) return refused('running_version_unknown');
  if (!isNewerVersion(parseReleaseVersion(manifest.version)!, runningVersion)) return { kind: 'current', version: manifest.version };
  return { kind: 'update', manifest: { version: manifest.version, zipName: manifest.zipName, zipSize: manifest.zipSize, zipSha512: manifest.zipSha512, notes: manifest.notes } };
}

function refused(reason: ManifestRefusal): ManifestVerdict {
  return { kind: 'refused', reason };
}

function signedBy(releaseKey: string, bytes: Uint8Array, signature: Buffer): boolean {
  const raw = decodedBase64(releaseKey, ED25519_KEY_BYTES);
  if (raw === null) return false;
  const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
  return verify(null, bytes, key, signature);
}

function decodedBase64(text: string, expectedBytes: number): Buffer | null {
  if (!BASE64.test(text)) return null;
  const decoded = Buffer.from(text, 'base64');
  return decoded.byteLength === expectedBytes ? decoded : null;
}

interface ParsedManifest extends UpdateManifest {
  bundleId: string;
  arch: string;
}

function parsedManifest(bytes: Uint8Array): ParsedManifest | null {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const fields = value as Record<string, unknown>;
  const zip = fields.zip;
  if (fields.format !== MANIFEST_FORMAT || typeof zip !== 'object' || zip === null) return null;
  const { name, size, sha512 } = zip as Record<string, unknown>;
  const { bundleId, version, arch, notes } = fields;
  if (typeof bundleId !== 'string' || typeof version !== 'string' || typeof arch !== 'string' || typeof notes !== 'string') return null;
  if (parseReleaseVersion(version) === null || notes.length > MAX_NOTES_CHARS) return null;
  if (!ARCH.test(arch) || name !== zipNameFor(version, arch)) return null;
  if (!Number.isSafeInteger(size) || (size as number) <= 0 || (size as number) > MAX_ZIP_BYTES) return null;
  if (typeof sha512 !== 'string' || !SHA512_HEX.test(sha512)) return null;
  return { bundleId, version, arch, notes, zipName: name as string, zipSize: size as number, zipSha512: sha512 };
}
