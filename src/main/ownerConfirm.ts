import { credentialHelperDigest, type PendingCredentialHelper } from './settingsEnv.ts';

export const DIGEST_PREFIX_CHARS = 12;
export const CONFIRM_BUTTON = 1;
const CONFIRM_BUTTONS = ['Not now', 'Use this value'];
const REFUSED_BUTTONS = ['Close'];
const TOKEN_CHARS = '[A-Za-z0-9._~+/=-]';
const ENCODED_WARNING = 'Contains a long encoded string that may be a secret.';
const NON_ASCII_WARNING = 'Contains non-ASCII characters (shown escaped). Check the path carefully.';
const SPACE_WARNING = 'Contains leading, trailing or repeated spaces (shown as \\u{0020}).';
const FILE_WARNING = 'The file path contains unusual characters (shown escaped).';
const PLUGIN_DIRS_SEPARATOR = ':';
const SPACE = ' ';
const MAX_REVIEWABLE_CHARS = 1024;
const FIRST_PRINTABLE = 0x20;
const LAST_PRINTABLE = 0x7e;

interface SecretShape {
  kind: string;
  pattern: RegExp;
  group: number;
}

const SECRET_SHAPES: readonly SecretShape[] = [
  { kind: 'Anthropic API key', pattern: new RegExp(`sk-ant-${TOKEN_CHARS}*`, 'gi'), group: 0 },
  { kind: 'GitLab token', pattern: new RegExp(`glpat-${TOKEN_CHARS}+`, 'gi'), group: 0 },
  { kind: 'Slack token', pattern: new RegExp(`xox[a-z]-${TOKEN_CHARS}+`, 'gi'), group: 0 },
  { kind: 'API key', pattern: /api_?key_(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}/gi, group: 0 },
  { kind: 'Bearer token', pattern: new RegExp(`\\bBearer\\s+(${TOKEN_CHARS}+)`, 'gid'), group: 1 },
  { kind: 'URL password', pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s/@]+)@/gid, group: 1 },
  { kind: 'JWT', pattern: /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/gi, group: 0 },
];

const LONG_HEX_RUN = /[A-Fa-f0-9]{32,}/;
const LONG_ENCODED_RUN = /[A-Za-z0-9+/=_-]{32,}/g;

export type ReviewLine =
  | { kind: 'field'; label: string; value: string }
  | { kind: 'value'; label: string; value: string }
  | { kind: 'warning'; text: string }
  | { kind: 'note'; text: string };

export interface OwnerDialogOptions {
  message: string;
  lines: ReviewLine[];
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

export interface OwnerDialog {
  options: OwnerDialogOptions;
  pinnable: boolean;
}

export type AskOwner = (options: OwnerDialogOptions) => Promise<number>;

export type ValueAssessment =
  | { kind: 'verbatim'; mayBeEncodedSecret: boolean }
  | { kind: 'refuse'; kinds: string[]; shown: string }
  | { kind: 'too_long'; length: number };

export function digestPrefix(value: string): string {
  return credentialHelperDigest(value).slice(0, DIGEST_PREFIX_CHARS);
}

export function assessValue(value: string): ValueAssessment {
  if (value.length > MAX_REVIEWABLE_CHARS) return { kind: 'too_long', length: value.length };
  const spans = secretSpans(value);
  if (spans.length === 0) return { kind: 'verbatim', mayBeEncodedSecret: hasLongEncodedRun(value) };
  return { kind: 'refuse', kinds: [...new Set(spans.map((span) => span.kind))], shown: withSpansHidden(value, spans) };
}

export function credentialHelperDialog(pending: PendingCredentialHelper): OwnerDialog {
  return ownerDialog(pending.key, pending.file, pending.value, null, [field('Key', pending.key)], 'Claude runs this command for credentials. Sessions stay refused until you confirm it. An agent can edit settings files, so check it is yours.');
}

export function pluginDirsDialog(pending: { file: string; value: string }): OwnerDialog {
  return ownerDialog('CLAUDE_CODE_PLUGIN_DIRS', pending.file, pending.value, PLUGIN_DIRS_SEPARATOR, [], 'Sessions stay refused until you confirm this value. An agent can edit settings files, so check it is yours.');
}

function ownerDialog(name: string, file: string, value: string, entrySeparator: string | null, extraLines: ReviewLine[], confirmText: string): OwnerDialog {
  const assessed = assessValue(value);
  const fileLines = fileReviewLines(file);
  if (assessed.kind === 'too_long') {
    return refusedDialog(name, [...fileLines, ...extraLines, note(`Value too long to review here (${assessed.length} chars). Shorten it in settings.`)]);
  }
  if (assessed.kind === 'refuse') {
    return refusedDialog(name, [
      ...fileLines,
      ...extraLines,
      ...valueReviewLines(assessed.shown, entrySeparator),
      note(`This value appears to contain a credential (${assessed.kinds.join(', ')}). binnacle will not pin it. Move the secret out of settings (for example into a file or Keychain the helper reads), then reopen binnacle.`),
    ]);
  }
  return {
    pinnable: true,
    options: dialogOptions(`Confirm ${name}`, CONFIRM_BUTTONS, [
      ...fileLines,
      ...extraLines,
      ...valueReviewLines(value, entrySeparator),
      ...(assessed.mayBeEncodedSecret ? [warning(ENCODED_WARNING)] : []),
      field('SHA-256', `${digestPrefix(value)}…`),
      note(confirmText),
    ]),
  };
}

function fileReviewLines(file: string): ReviewLine[] {
  const shown = escapedForReview(file, null);
  return [field('File', shown.text), ...(shown.escaped || shown.oddSpaces ? [warning(FILE_WARNING)] : [])];
}

function valueReviewLines(value: string, entrySeparator: string | null): ReviewLine[] {
  const shown = escapedForReview(value, entrySeparator);
  return [
    { kind: 'value', label: 'Value', value: shown.text },
    ...(shown.escaped ? [warning(NON_ASCII_WARNING)] : []),
    ...(shown.oddSpaces ? [warning(SPACE_WARNING)] : []),
  ];
}

function refusedDialog(name: string, lines: ReviewLine[]): OwnerDialog {
  return { pinnable: false, options: dialogOptions(`${name} cannot be pinned`, REFUSED_BUTTONS, lines) };
}

function dialogOptions(message: string, buttons: readonly string[], lines: ReviewLine[]): OwnerDialogOptions {
  return { message, lines, buttons: [...buttons], defaultId: 0, cancelId: 0 };
}

function field(label: string, value: string): ReviewLine {
  return { kind: 'field', label, value };
}

function warning(text: string): ReviewLine {
  return { kind: 'warning', text };
}

function note(text: string): ReviewLine {
  return { kind: 'note', text };
}

interface SecretSpan {
  kind: string;
  start: number;
  end: number;
}

function secretSpans(value: string): SecretSpan[] {
  const found: SecretSpan[] = [];
  for (const shape of SECRET_SHAPES) {
    for (const match of value.matchAll(shape.pattern)) {
      const [start, end] = shape.group === 0 ? [match.index, match.index + match[0].length] : match.indices![shape.group]!;
      found.push({ kind: shape.kind, start, end });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const spans: SecretSpan[] = [];
  for (const span of found) {
    const last = spans.at(-1);
    if (last !== undefined && span.start < last.end) continue;
    spans.push(span);
  }
  return spans;
}

function withSpansHidden(value: string, spans: readonly SecretSpan[]): string {
  let shown = '';
  let at = 0;
  for (const span of spans) {
    shown += `${value.slice(at, span.start)}[${span.kind} hidden]`;
    at = span.end;
  }
  return shown + value.slice(at);
}

function hasLongEncodedRun(value: string): boolean {
  if (LONG_HEX_RUN.test(value)) return true;
  return [...value.matchAll(LONG_ENCODED_RUN)].some(([run]) => /[0-9]/.test(run) && /[A-Z]/.test(run) && /[a-z]/.test(run));
}

interface ReviewText {
  text: string;
  escaped: boolean;
  oddSpaces: boolean;
}

function escapedForReview(text: string, entrySeparator: string | null): ReviewText {
  const chars = [...text];
  const endsAnEntry = (char: string | undefined) => char === undefined || char === SPACE || char === entrySeparator;
  let shown = '';
  let escaped = false;
  let oddSpaces = false;
  chars.forEach((char, index) => {
    const codePoint = char.codePointAt(0)!;
    const oddSpace = char === SPACE && (endsAnEntry(chars[index - 1]) || endsAnEntry(chars[index + 1]));
    if (codePoint >= FIRST_PRINTABLE && codePoint <= LAST_PRINTABLE && char !== '\\' && !oddSpace) {
      shown += char;
      return;
    }
    if (oddSpace) oddSpaces = true;
    else escaped = true;
    shown += `\\u{${codePoint.toString(16).toUpperCase().padStart(4, '0')}}`;
  });
  return { text: shown, escaped, oddSpaces };
}
