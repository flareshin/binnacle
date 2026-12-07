import { credentialHelperDigest, type PendingCredentialHelper } from './settingsEnv.ts';

export const DIGEST_PREFIX_CHARS = 12;
export const CONFIRM_BUTTON = 1;
const BUTTONS = ['Not now', 'Use this value'];
const HIDDEN = '[hidden]';
const LONG_RUN_CHARS = 32;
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
    .replace(/sk-ant-[A-Za-z0-9_-]*/g, `sk-ant-${HIDDEN}`)
    .replace(/\b(Bearer)\s+[^\s"']+/gi, `$1 ${HIDDEN}`)
    .replace(new RegExp(`(?<![A-Za-z0-9+/_-])[A-Fa-f0-9]{${LONG_RUN_CHARS},}(?![A-Za-z0-9+/_-])`, 'g'), HIDDEN)
    .replace(new RegExp(`(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{${LONG_RUN_CHARS},}={0,2}`, 'g'), (run) => (looksLikeEncodedSecret(run) ? HIDDEN : run));
}

export function credentialHelperDialog(pending: PendingCredentialHelper): OwnerDialogOptions {
  const shown = shownValue(pending.value);
  return confirmDialog(`Confirm ${pending.key}`, [
    `File: ${pending.file}`,
    `Key: ${pending.key}`,
    `Value: ${shown}`,
    `SHA-256: ${digestPrefix(pending.value)}…`,
    ...(shown.includes(HIDDEN) ? ['Parts that look like secrets are hidden.'] : []),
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
  return !run.startsWith('/') && /[0-9]/.test(run) && /[A-Z]/.test(run) && /[a-z]/.test(run);
}
