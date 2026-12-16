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
  #sealOnFirstUse: ConfirmationKeyDeps | null;
  #pending: Promise<void> | null = null;
  #saveFailed = false;
  #exiting = false;
  readonly keptAcrossRuns: boolean;

  constructor(secret: Buffer | null, seal: ConfirmationKeyDeps | null, keptAcrossRuns = true) {
    this.#secret = secret;
    this.#sealOnFirstUse = seal;
    this.keptAcrossRuns = keptAcrossRuns;
    if (secret && seal) this.#seal(seal, secret, true);
  }

  get storage(): 'saving' | 'temporary' | 'ready' {
    if (this.#pending) return 'saving';
    return this.#saveFailed || !this.keptAcrossRuns || (!this.#secret && !this.#sealOnFirstUse) ? 'temporary' : 'ready';
  }

  get pendingSave(): Promise<void> | null {
    return this.#pending;
  }

  async finishBeforeExit(waitMs: number): Promise<void> {
    if (this.#pending) await withinWait(this.#pending, waitMs);
    this.#exiting = true;
  }

  sign(kind: ConfirmationKind, record: unknown): string | null {
    if (this.#secret === null && this.#sealOnFirstUse !== null) {
      this.#secret = randomBytes(SECRET_BYTES);
      this.#seal(this.#sealOnFirstUse, this.#secret, false);
    }
    return this.#secret === null ? null : macOf(this.#secret, kind, record);
  }

  #seal(deps: ConfirmationKeyDeps, secret: Buffer, replacing: boolean): void {
    this.#sealOnFirstUse = null;
    this.#pending = saveSecret(deps, secret, () => this.#exiting).then((saved) => {
      this.#saveFailed = !saved && !replacing;
      this.#pending = null;
    });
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
  let stored: Buffer | null;
  try {
    stored = deps.file.read();
  } catch {
    return unusable(deps, 'unreadable');
  }
  const opened = stored === null ? 'missing' : await withinWait(decryptedSecret(deps.vault, stored), deps.waitMs);
  if (typeof opened === 'string') return unusable(deps, opened);
  return new ConfirmationKey(opened.secret, opened.shouldReEncrypt ? deps : null);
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

function unusable(deps: ConfirmationKeyDeps, cause: UnusableCause): ConfirmationKey {
  const replace = REPLACEABLE.has(cause);
  deps.log('confirmation_key.unusable', { cause, replacedAtNextConfirmation: replace });
  return new ConfirmationKey(null, replace ? deps : null);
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

async function saveSecret(deps: ConfirmationKeyDeps, secret: Buffer, exiting: () => boolean): Promise<boolean> {
  const encrypted = await withinWait(encryptSecret(deps.vault, secret), deps.waitMs);
  if (exiting()) return false;
  if (typeof encrypted === 'string') {
    deps.log('confirmation_key.not_saved', { cause: encrypted });
    return false;
  }
  try {
    deps.file.write(encrypted);
    return true;
  } catch {
    deps.log('confirmation_key.not_saved', { cause: 'write_failed' });
    return false;
  }
}

async function encryptSecret(vault: SecretVault, secret: Buffer): Promise<Buffer | 'unavailable' | 'encrypt_failed'> {
  try {
    if (!(await vault.available())) return 'unavailable';
    return await vault.encrypt(secret.toString('hex'));
  } catch {
    return 'encrypt_failed';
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
