export interface OwnerWindowRow {
  key: string;
  value: string;
  underReview?: true;
}

export interface OwnerWindowValue {
  kind: 'value';
  label: string;
  text: string;
}

export type OwnerWindowBlock = { kind: 'rows'; rows: OwnerWindowRow[] } | { kind: 'text'; text: string } | OwnerWindowValue;

export interface OwnerWindowOptions {
  type: 'none' | 'warning' | 'refused';
  message: string;
  blocks: OwnerWindowBlock[];
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

export const OWNER_WINDOW_WIDTH = 520;
export const OWNER_WINDOW_TITLE = 'binnacle';
const ANSWER_URL = 'app://binnacle/owner-window-answer';
const ANSWER_FIELD = 'answer';
const BADGE_TEXT: Record<OwnerWindowOptions['type'], string | null> = { none: null, warning: 'needs your decision', refused: 'action needed' };
const TOKEN_PATTERN = /^[A-Za-z0-9-]{16,64}$/;
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action app:";
const MIN_HEIGHT = 180;
const MAX_HEIGHT = 560;
const FRAME_HEIGHT = 113;
const CONTENT_WIDTH = 476;
const TITLE_LINE_HEIGHT = 22;
const TITLE_CHARS_PER_LINE = 56;
const ROW_HEIGHT = 27;
const ROW_LINE_HEIGHT = 16;
const ROW_GAP = 12;
const ROW_CHAR_WIDTH = 6.63;
const ROW_KEY_MARK_CHARS = 2;
const ROW_KEY_MAX_WIDTH = CONTENT_WIDTH / 2;
const TEXT_MARGIN = 6;
const TEXT_LINE_HEIGHT = 19;
const TEXT_CHARS_PER_LINE = 72;
const REVIEW_ROW_MAX_LINES = 3;
const CUT_LINE_HEIGHT = 8;
const VALUE_BOX_MAX_LINES = 8;
const VALUE_BOX_FRAME_HEIGHT = 46;
const VALUE_BOX_CHARS_PER_LINE = 66;
const MARK_GLYPH = '\u2423';
const HELD_SIGN = /\?(?=[?)"'/!.,:;\]}])|-(?=[?)/!.,:;$\]}])/.source;
const BREAKING_SIGN = /\?(?![?)"'/!.,:;\]}])|-(?![?)/!.,:;$\]}])/.source;
const ROW_PIECES = breakPieces('');
const REVIEW_PIECES = breakPieces(MARK_GLYPH);

function breakPieces(alwaysBreaks: string): RegExp {
  const word = `(?:[^\\s?${alwaysBreaks}-]|${HELD_SIGN})`;
  const breaker = alwaysBreaks ? `${BREAKING_SIGN}|${alwaysBreaks}` : BREAKING_SIGN;
  return new RegExp(`\\s+|${word}*(?:${breaker})|${word}+`, 'g');
}
const SPACE_MARK = `<span class="space-mark">${MARK_GLYPH}</span><wbr>`;

const NEUTRAL_MARK = '<span class="neutral-mark" aria-hidden="true">◇</span>';

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function ownerWindowHtml(options: OwnerWindowOptions, appCss: string, answerToken: string): string {
  if (!TOKEN_PATTERN.test(answerToken)) throw new Error('owner window answer token has an unexpected shape');
  const buttons = options.buttons
    .map((label, index) => `<button class="btn-ui" name="${ANSWER_FIELD}" value="${index}"${index === options.defaultId ? ' autofocus' : ''}>${escapeHtml(label)}</button>`)
    .join('');
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    `<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">`,
    '<meta name="color-scheme" content="light dark">',
    `<title>${OWNER_WINDOW_TITLE}</title>`,
    `<style>${appCss.replaceAll('</', '<\\/')}</style>`,
    '</head>',
    '<body class="owner-window">',
    `<header class="owner-window-head"><h1 class="sheet-title">${escapeHtml(options.message)}</h1>${badgeHtml(options.type)}</header>`,
    `<div class="owner-window-content">${options.blocks.map(blockHtml).join('')}</div>`,
    `<form class="sheet-actions" method="get" action="${ANSWER_URL}/${answerToken}">${buttons}</form>`,
    '</body>',
    '</html>',
  ].join('\n');
}

export function ownerWindowAnswer(url: string, buttonCount: number, answerToken: string): number | null {
  const prefix = `${ANSWER_URL}/${answerToken}?${ANSWER_FIELD}=`;
  if (!url.startsWith(prefix)) return null;
  const value = url.slice(prefix.length);
  if (!/^(0|[1-9][0-9]?)$/.test(value)) return null;
  const answer = Number(value);
  return answer < buttonCount ? answer : null;
}

export function ownerWindowHeight(options: OwnerWindowOptions): number {
  const titleHeight = (linesAt(options.message, TITLE_CHARS_PER_LINE) - 1) * TITLE_LINE_HEIGHT;
  const contentHeight = options.blocks.reduce((height, block, index) => height + blockHeight(block, options.blocks[index + 1]), 0);
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, FRAME_HEIGHT + titleHeight + contentHeight));
}

export function ownerWindowBlocks(...items: Array<OwnerWindowRow | OwnerWindowValue | string>): OwnerWindowBlock[] {
  const blocks: OwnerWindowBlock[] = [];
  for (const item of items) {
    const last = blocks.at(-1);
    if (typeof item === 'string') blocks.push({ kind: 'text', text: item });
    else if ('kind' in item) blocks.push(item);
    else if (last?.kind === 'rows') last.rows.push(item);
    else blocks.push({ kind: 'rows', rows: [item] });
  }
  return blocks;
}

export function ownerWindowText(blocks: readonly OwnerWindowBlock[]): string {
  return blocks.flatMap((block) => (block.kind === 'rows' ? block.rows.map((row) => `${row.key}: ${row.value}`) : [block.kind === 'value' ? `${block.label}: ${block.text}` : block.text])).join('\n');
}

function badgeHtml(type: OwnerWindowOptions['type']): string {
  const text = BADGE_TEXT[type];
  return text === null ? '' : `<span class="gate-badge badge-amber">${text}</span>`;
}

function blockHtml(block: OwnerWindowBlock): string {
  if (block.kind === 'text') return `<p class="sheet-text">${escapeHtml(block.text)}</p>`;
  if (block.kind === 'value') {
    return `<div class="owner-window-value"><div class="kv-k">${NEUTRAL_MARK} ${escapeHtml(block.label)}</div><div class="owner-window-value-text">${reviewTextHtml(block.text)}</div></div>`;
  }
  return `<div class="owner-window-rows">${block.rows.map(rowHtml).join('')}</div>`;
}

function rowHtml(row: OwnerWindowRow): string {
  const value = row.underReview ? `<span class="kv-v owner-window-review">${reviewTextHtml(row.value)}</span>` : `<span class="kv-v">${escapeHtml(row.value)}</span>`;
  return `<div class="kv-row"><span class="kv-k">${NEUTRAL_MARK} ${escapeHtml(row.key)}</span>${value}</div>`;
}

function reviewTextHtml(text: string): string {
  return escapeHtml(text).replaceAll(' ', SPACE_MARK);
}

function blockHeight(block: OwnerWindowBlock, next: OwnerWindowBlock | undefined): number {
  if (block.kind === 'rows') return block.rows.reduce((height, row) => height + rowHeight(row), 0);
  if (block.kind === 'value') return VALUE_BOX_FRAME_HEIGHT + Math.min(VALUE_BOX_MAX_LINES, reviewTextLines(block.text, VALUE_BOX_CHARS_PER_LINE)) * ROW_LINE_HEIGHT;
  const marginBelow = next?.kind === 'text' ? 0 : TEXT_MARGIN;
  return TEXT_MARGIN + linesAt(block.text, TEXT_CHARS_PER_LINE) * TEXT_LINE_HEIGHT + marginBelow;
}

function rowHeight(row: OwnerWindowRow): number {
  const keyWidth = Math.min(ROW_KEY_MAX_WIDTH, (row.key.length + ROW_KEY_MARK_CHARS) * ROW_CHAR_WIDTH);
  const keyLines = linesAt(row.key, Math.floor(ROW_KEY_MAX_WIDTH / ROW_CHAR_WIDTH) - ROW_KEY_MARK_CHARS);
  const valueChars = Math.floor((CONTENT_WIDTH - ROW_GAP - keyWidth) / ROW_CHAR_WIDTH);
  const valueLines = row.underReview ? reviewTextLines(row.value, valueChars) : wordWrappedLines(row.value, valueChars);
  const cut = row.underReview === true && valueLines > REVIEW_ROW_MAX_LINES;
  const shownValueLines = cut ? REVIEW_ROW_MAX_LINES : valueLines;
  return ROW_HEIGHT + (Math.max(keyLines, shownValueLines) - 1) * ROW_LINE_HEIGHT + (cut ? CUT_LINE_HEIGHT : 0);
}

function reviewTextLines(text: string, charsPerLine: number): number {
  return wrappedLines(text.replaceAll(' ', MARK_GLYPH), charsPerLine, REVIEW_PIECES);
}

function wordWrappedLines(text: string, charsPerLine: number): number {
  return wrappedLines(text, charsPerLine, ROW_PIECES);
}

function wrappedLines(text: string, charsPerLine: number, pieces: RegExp): number {
  let lines = 1;
  let used = 0;
  for (const piece of text.match(pieces) ?? []) {
    if (/^\s/.test(piece)) {
      used += piece.length;
      continue;
    }
    if (used > 0 && used + piece.length > charsPerLine) {
      lines++;
      used = 0;
    }
    lines += Math.ceil(piece.length / charsPerLine) - 1;
    used += piece.length % charsPerLine || charsPerLine;
  }
  return lines;
}

function linesAt(text: string, charsPerLine: number): number {
  return Math.max(1, Math.ceil(text.length / charsPerLine));
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!);
}
