import { ownerWindowBlocks, valueBoxHidesLines, type OwnerWindowBlock, type OwnerWindowCodePoints, type OwnerWindowOptions, type OwnerWindowRow, type OwnerWindowValue } from './ownerWindowPage.ts';
import { credentialHelperDigest, type PendingCredentialHelper } from './settingsEnv.ts';

export const DIGEST_PREFIX_CHARS = 12;
export const CONFIRM_BUTTON = 1;
const CONFIRM_BUTTONS = ['Not now', 'Use this value'];
const REFUSED_BUTTONS = ['Close'];
const TOKEN_CHARS = '[A-Za-z0-9._~+/=-]';
const ENCODED_WARNING = 'Contains a long encoded string that may be a secret.';
const NON_ASCII_WARNING = 'Contains non-ASCII characters (shown escaped). Check the path carefully.';
const EDGE_SPACE_WARNING = 'Starts or ends with a space (shown escaped).';
const FILE_WARNING = 'The file path contains unusual characters (shown escaped).';
const HIDDEN_TAIL_WARNING = 'The value is longer than the box shows. Scroll the value to read all of it before you confirm.';
const HANGUL_SYLLABLES = /[\uAC00-\uD7A3]|[\u1100-\u1112][\u1161-\u1175][\u11A8-\u11C2]?/g;
const MIXED_SCRIPT_WARNING = 'A name mixes Hangul and Latin letters. Read it letter by letter.';
const NAME_SEPARATORS = /[\s/:]+/;
const HANGUL_SYLLABLE = /[\uAC00-\uD7A3]|[\u1100-\u1112][\u1161-\u1175]/;
const LATIN_LETTER = /[A-Za-z]/;
const FILE_EXTENSION = /(?<=.)\.[a-z0-9]{1,5}$/;
const MAX_REVIEWABLE_CHARS = 1024;
const HIDDEN_MARK = '[hidden]';
const FIRST_PRINTABLE = 0x20;
const LAST_PRINTABLE = 0x7e;
const CODE_POINTS_LABEL = 'outside printable ASCII:';
const MAX_LISTED_CODE_POINTS = 16;
const COMPOSED_HANGUL = /^[\uAC00-\uD7A3]$/;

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

export type OwnerDialogOptions = OwnerWindowOptions & { type: 'warning' | 'refused' };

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
  return { kind: 'refuse', kinds: [...new Set(spans.map((span) => span.kind))], shown: withSpansReplaced(value, spans, (span) => `[${span.kind} hidden]`) };
}

export function hideSecrets(text: string): string {
  return withSpansReplaced(text, secretSpans(text), () => HIDDEN_MARK);
}

export function credentialHelperDialog(pending: PendingCredentialHelper): OwnerDialog {
  return ownerDialog(pending.key, pending.file, pending.value, [{ key: 'key', value: pending.key }], 'Claude runs this command for credentials. Sessions stay refused until you confirm it. An agent can edit settings files, so check it is yours.');
}

export function pluginDirsDialog(pending: { file: string; value: string }): OwnerDialog {
  return ownerDialog('CLAUDE_CODE_PLUGIN_DIRS', pending.file, pending.value, [], 'Sessions stay refused until you confirm this value. An agent can edit settings files, so check it is yours.');
}

function ownerDialog(name: string, file: string, value: string, extraRows: OwnerWindowRow[], confirmText: string): OwnerDialog {
  const shownFile = escapedForReview(file);
  const escapeWarnings = shownFile.escaped || shownFile.edgeSpace ? [FILE_WARNING] : [];
  const fileWarnings = [...escapeWarnings, ...(mixesHangulAndLatin(file) || mixesHangulAndLatin(value) ? [MIXED_SCRIPT_WARNING] : [])];
  const fileRows: Array<OwnerWindowRow | OwnerWindowCodePoints> = [{ key: 'file', value: shownFile.text, underReview: true }, ...codePointsOf(file), ...extraRows];
  const assessed = assessValue(value);
  if (assessed.kind === 'too_long') {
    return refusedDialog(name, ownerWindowBlocks(...fileWarnings, ...fileRows, `Value too long to review here (${assessed.length} chars). Shorten it in settings.`));
  }
  if (assessed.kind === 'refuse') {
    const shown = escapedForReview(assessed.shown);
    return refusedDialog(
      name,
      ownerWindowBlocks(
        ...fileWarnings,
        ...reviewWarnings(shown),
        ...fileRows,
        valueUnderReview(shown),
        ...codePointsOf(assessed.shown),
        `This value appears to contain a credential (${assessed.kinds.join(', ')}). binnacle will not pin it. Move the secret out of settings (for example into a file or Keychain the helper reads), then reopen binnacle.`,
      ),
    );
  }
  const shown = escapedForReview(value);
  return {
    pinnable: true,
    options: dialogOptions(
      'warning',
      `Confirm ${name}`,
      CONFIRM_BUTTONS,
      ownerWindowBlocks(
        ...fileWarnings,
        ...(valueBoxHidesLines(shown.text) ? [HIDDEN_TAIL_WARNING] : []),
        ...reviewWarnings(shown),
        ...(assessed.mayBeEncodedSecret ? [ENCODED_WARNING] : []),
        ...fileRows,
        { key: 'SHA-256', value: `${digestPrefix(value)}…` },
        valueUnderReview(shown),
        ...codePointsOf(value),
        confirmText,
      ),
    ),
  };
}

function valueUnderReview(shown: ReviewText): OwnerWindowValue {
  return { kind: 'value', label: 'value', text: shown.text };
}

export function codePointsOf(text: string): OwnerWindowCodePoints[] {
  const outside = [...new Set(text)].filter((char) => !isPrintableAscii(char));
  if (outside.length === 0) return [];
  const listed = outside.slice(0, MAX_LISTED_CODE_POINTS).map((char) => (COMPOSED_HANGUL.test(char) ? `${char} ${codePointName(char)}` : codePointName(char)));
  const unlisted = outside.length - listed.length;
  return [{ kind: 'codePoints', text: `${CODE_POINTS_LABEL} ${listed.join(', ')}${unlisted > 0 ? `, and ${unlisted} more` : ''}` }];
}

function codePointName(char: string): string {
  return `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

function isPrintableAscii(char: string): boolean {
  const codePoint = char.codePointAt(0)!;
  return codePoint >= FIRST_PRINTABLE && codePoint <= LAST_PRINTABLE;
}

function refusedDialog(name: string, blocks: OwnerWindowBlock[]): OwnerDialog {
  return { pinnable: false, options: dialogOptions('refused', `${name} cannot be pinned`, REFUSED_BUTTONS, blocks) };
}

function dialogOptions(type: OwnerDialogOptions['type'], message: string, buttons: readonly string[], blocks: OwnerWindowBlock[]): OwnerDialogOptions {
  return { type, message, blocks, buttons: [...buttons], defaultId: 0, cancelId: 0 };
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

function withSpansReplaced(value: string, spans: readonly SecretSpan[], mark: (span: SecretSpan) => string): string {
  let shown = '';
  let at = 0;
  for (const span of spans) {
    shown += `${value.slice(at, span.start)}${mark(span)}`;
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
  edgeSpace: boolean;
}

function reviewWarnings(shown: ReviewText): string[] {
  return [...(shown.escaped ? [NON_ASCII_WARNING] : []), ...(shown.edgeSpace ? [EDGE_SPACE_WARNING] : [])];
}

function mixesHangulAndLatin(text: string): boolean {
  return text.split(NAME_SEPARATORS).some((name) => HANGUL_SYLLABLE.test(name) && LATIN_LETTER.test(name.replace(FILE_EXTENSION, '')));
}

function escapedForReview(text: string): ReviewText {
  const kept = new Set<number>();
  for (const run of text.matchAll(HANGUL_SYLLABLES)) {
    for (let index = run.index; index < run.index + run[0].length; index++) kept.add(index);
  }
  const innerStart = text.length - text.replace(/^ +/, '').length;
  const innerEnd = text.replace(/ +$/, '').length;
  let shown = '';
  let escaped = false;
  let edgeSpace = false;
  let at = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0)!;
    const atEdge = char === ' ' && (at < innerStart || at >= innerEnd);
    const keptAsItIs = kept.has(at);
    at += char.length;
    if (!atEdge && ((isPrintableAscii(char) && char !== '\\') || keptAsItIs)) {
      shown += char;
      continue;
    }
    if (atEdge) edgeSpace = true;
    else escaped = true;
    shown += `\\u{${codePoint.toString(16).toUpperCase().padStart(4, '0')}}`;
  }
  return { text: shown, escaped, edgeSpace };
}
