import { credentialHelperDigest, type PendingCredentialHelper } from './settingsEnv.ts';

export const DIGEST_PREFIX_CHARS = 12;
export const CONFIRM_BUTTON = 1;
const BUTTONS = ['Not now', 'Use this value'];
const HIDDEN_MARK = '[hidden';
const LONG_RUN_CHARS = 32;
const MASK_END_CHARS = 4;
const MASK_KEEPS_ENDS_FROM = 16;
const TOKEN_CHAR = 'A-Za-z0-9._~+/=-';
const KEY_PREFIX_RUN = new RegExp(`(?<![A-Za-z0-9])(sk-ant-|glpat-|xox[abposr]-|api_?key_)([${TOKEN_CHAR}]+)`, 'gi');
const BEARER_TOKEN = new RegExp(`\\b(Bearer)([ \\t]+)([${TOKEN_CHAR}]+)`, 'gi');
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[A-Za-z0-9._~+%-]+:)([A-Za-z0-9._~+=-]+)(?=@)/gi;
const LONG_HEX_RUN = new RegExp(`(?<![${TOKEN_CHAR}])[A-Fa-f0-9]{${LONG_RUN_CHARS},}(?![${TOKEN_CHAR}])`, 'g');
const LONG_TOKEN_RUN = new RegExp(`(?<![${TOKEN_CHAR}])[${TOKEN_CHAR}]{${LONG_RUN_CHARS},}(?![${TOKEN_CHAR}])`, 'g');
const INVISIBLE_OR_CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]', 'g');

export interface OwnerDialogOptions {
  type: 'warning';
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  noLink: boolean;
}

export type AskOwner = (options: OwnerDialogOptions) => Promise<number>;

export function digestPrefix(value: string): string {
  return credentialHelperDigest(value).slice(0, DIGEST_PREFIX_CHARS);
}

export function redactSecrets(text: string): string {
  return text
    .replace(KEY_PREFIX_RUN, (_match, prefix: string, body: string) => `${prefix}${masked(body)}`)
    .replace(BEARER_TOKEN, (_match, word: string, space: string, token: string) => `${word}${space}${masked(token)}`)
    .replace(URL_PASSWORD, (_match, userPart: string, password: string) => `${userPart}${masked(password)}`)
    .replace(LONG_HEX_RUN, masked)
    .replace(LONG_TOKEN_RUN, (run) => (looksLikeEncodedSecret(run) ? masked(run) : run));
}

function masked(run: string): string {
  if (run.length < MASK_KEEPS_ENDS_FROM) return `${HIDDEN_MARK} ${run.length} chars]`;
  const hidden = run.length - 2 * MASK_END_CHARS;
  return `${run.slice(0, MASK_END_CHARS)}…${HIDDEN_MARK} ${hidden} chars]…${run.slice(-MASK_END_CHARS)}`;
}

export function credentialHelperDialog(pending: PendingCredentialHelper): OwnerDialogOptions {
  const shown = shownValue(pending.value);
  return confirmDialog(`Confirm ${pending.key}`, [
    `File: ${pending.file}`,
    `Key: ${pending.key}`,
    `Value: ${shown}`,
    `SHA-256: ${digestPrefix(pending.value)}…`,
    ...(shown.includes(HIDDEN_MARK) ? ['Parts that look like secrets are hidden.'] : []),
    '',
    'Claude runs this command for credentials. Sessions stay refused until you confirm it. An agent can edit settings files, so check it is yours.',
  ]);
}

export function pluginDirsDialog(pending: { file: string; value: string }): OwnerDialogOptions {
  return confirmDialog('Confirm CLAUDE_CODE_PLUGIN_DIRS', [
    `File: ${pending.file}`,
    `Value: ${shownValue(pending.value)}`,
    '',
    'Sessions stay refused until you confirm this value. An agent can edit settings files, so check it is yours.',
  ]);
}

function confirmDialog(message: string, lines: string[]): OwnerDialogOptions {
  return { type: 'warning', message, detail: lines.join('\n'), buttons: [...BUTTONS], defaultId: 0, cancelId: 0, noLink: true };
}

function shownValue(value: string): string {
  return redactSecrets(value).replace(INVISIBLE_OR_CONTROL, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function looksLikeEncodedSecret(run: string): boolean {
  return !/[/.]/.test(run) && /[0-9]/.test(run) && /[A-Z]/.test(run) && /[a-z]/.test(run);
}
