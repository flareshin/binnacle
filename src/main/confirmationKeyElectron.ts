import path from 'node:path';
import { safeStorage } from 'electron';
import { CONFIRMATION_KEY_FILE, KEYCHAIN_WAIT_MS, keyFileAt, openConfirmationKey, type ConfirmationKey, type SecretVault } from './confirmationKey.ts';
import type { Logger } from './log.ts';

const KEYCHAIN_VAULT: SecretVault = {
  available: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: (plainText) => safeStorage.encryptStringAsync(plainText),
  decrypt: async (encrypted) => {
    const opened = await safeStorage.decryptStringAsync(encrypted);
    return { plainText: opened.result, shouldReEncrypt: opened.shouldReEncrypt };
  },
};

export function openKeychainConfirmationKey(dataDir: string, log: Logger): Promise<ConfirmationKey> {
  return openConfirmationKey({ vault: KEYCHAIN_VAULT, file: keyFileAt(path.join(dataDir, CONFIRMATION_KEY_FILE)), log, waitMs: KEYCHAIN_WAIT_MS });
}
