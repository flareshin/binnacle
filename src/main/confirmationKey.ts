import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { canonicalJson } from './canonicalJson.ts';
import type { Logger } from './log.ts';

export const CONFIRMATION_KEY_FILE = 'confirmation-key.bin';
export const CONFIRMATION_FORMAT = 1;
export const KEYCHAIN_WAIT_MS = 60_000;
const SECRET_BYTES = 32;
const HEX_256 = /^[0-9a-f]{64}$/;

export type ConfirmationKind = 'data_dirs' | 'plugin_dirs' | 'claude_path' | 'credential_helper';

export interface SecretVault {
  available(): Promise<boolean>;
  encrypt(plainText: string): Promise<Buffer>;
  decrypt(encrypted: Buffer): Promise<{ plainText: string; shouldReEncrypt: boolean }>;
}

export interface KeyFile {
  read(): Buffer | null;
  write(data: Buffer): void;
}

export interface ConfirmationKeyDeps {
  vault: SecretVault;
  file: KeyFile;
  log: Logger;
  waitMs: number;
}

type UnusableCause = 'missing' | 'unreadable' | 'unavailable' | 'undecryptable' | 'malformed' | 'timed_out';
const REPLACEABLE: ReadonlySet<UnusableCause> = new Set(['missing', 'undecryptable', 'malformed']);

export class ConfirmationKey {
  #secret: Buffer | null;
  #createSecret: (() => Buffer) | null;

  readonly keptAcrossRuns: boolean;

  constructor(secret: Buffer | null, createSecret: (() => Buffer) | null, keptAcrossRuns = true) {
    this.#secret = secret;
    this.#createSecret = createSecret;
    this.keptAcrossRuns = keptAcrossRuns;
  }

  sign(kind: ConfirmationKind, record: unknown): string | null {
    if (this.#secret === null && this.#createSecret !== null) {
      this.#secret = this.#createSecret();
      this.#createSecret = null;
    }
    return this.#secret === null ? null : macOf(this.#secret, kind, record);
  }

  verifies(kind: ConfirmationKind, record: unknown, mac: string | null): boolean {
    if (this.#secret === null || !isMacText(mac)) return false;
    return timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(macOf(this.#secret, kind, record), 'hex'));
  }
}

export const PROCESS_ONLY_CONFIRMATION_KEY = new ConfirmationKey(randomBytes(SECRET_BYTES), null, false);

export function isMacText(value: unknown): value is string {
  return typeof value === 'string' && HEX_256.test(value);
}

export async function openConfirmationKey(deps: ConfirmationKeyDeps): Promise<ConfirmationKey> {
  const createSecret = () => {
    const secret = randomBytes(SECRET_BYTES);
    void saveSecret(deps, secret);
    return secret;
  };
  let stored: Buffer | null;
  try {
    stored = deps.file.read();
  } catch {
    return unusable(deps, 'unreadable', null);
  }
  if (stored === null) return unusable(deps, 'missing', createSecret);
  const opened = await withinWait(decryptedSecret(deps.vault, stored), deps.waitMs);
  if (typeof opened === 'string') return unusable(deps, opened, REPLACEABLE.has(opened) ? createSecret : null);
  if (opened.shouldReEncrypt) void saveSecret(deps, opened.secret);
  return new ConfirmationKey(opened.secret, null);
}

export function keyFileAt(file: string): KeyFile {
  return {
    read: () => {
      try {
        return readFileSync(file);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
        throw error;
      }
    },
    write: (data) => {
      mkdirSync(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      writeFileSync(temporary, data, { mode: 0o600 });
      renameSync(temporary, file);
    },
  };
}

function macOf(secret: Buffer, kind: ConfirmationKind, record: unknown): string {
  return createHmac('sha256', secret).update(canonicalJson({ format: CONFIRMATION_FORMAT, kind, record }), 'utf8').digest('hex');
}

function unusable(deps: ConfirmationKeyDeps, cause: UnusableCause, createSecret: (() => Buffer) | null): ConfirmationKey {
  deps.log('confirmation_key.unusable', { cause, replacedAtNextConfirmation: createSecret !== null });
  return new ConfirmationKey(null, createSecret);
}

async function decryptedSecret(vault: SecretVault, stored: Buffer): Promise<UnusableCause | { secret: Buffer; shouldReEncrypt: boolean }> {
  try {
    if (!(await vault.available())) return 'unavailable';
  } catch {
    return 'unavailable';
  }
  let opened: { plainText: string; shouldReEncrypt: boolean };
  try {
    opened = await vault.decrypt(stored);
  } catch {
    return 'undecryptable';
  }
  if (typeof opened?.plainText !== 'string' || !HEX_256.test(opened.plainText)) return 'malformed';
  return { secret: Buffer.from(opened.plainText, 'hex'), shouldReEncrypt: opened.shouldReEncrypt === true };
}

async function saveSecret(deps: ConfirmationKeyDeps, secret: Buffer): Promise<void> {
  let encrypted: Buffer;
  try {
    if (!(await deps.vault.available())) {
      deps.log('confirmation_key.not_saved', { cause: 'unavailable' });
      return;
    }
    encrypted = await deps.vault.encrypt(secret.toString('hex'));
  } catch {
    deps.log('confirmation_key.not_saved', { cause: 'encrypt_failed' });
    return;
  }
  try {
    deps.file.write(encrypted);
  } catch {
    deps.log('confirmation_key.not_saved', { cause: 'write_failed' });
  }
}

async function withinWait<T>(work: Promise<T>, waitMs: number): Promise<T | 'timed_out'> {
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<'timed_out'>((resolve) => {
    timer = setTimeout(() => resolve('timed_out'), waitMs);
  });
  try {
    return await Promise.race([work, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}
