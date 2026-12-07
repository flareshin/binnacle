export interface OwnerWindowOptions {
  type: 'none' | 'warning';
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

export const OWNER_WINDOW_WIDTH = 520;
export const OWNER_WINDOW_TITLE = 'binnacle';
const ANSWER_URL = 'app://binnacle/owner-window-answer';
const ANSWER_FIELD = 'answer';
const WARNING_BADGE = '<span class="gate-badge badge-amber">needs your decision</span>';
const TOKEN_PATTERN = /^[A-Za-z0-9-]{16,64}$/;
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action app:";
const MIN_HEIGHT = 180;
const MAX_HEIGHT = 560;
const FRAME_HEIGHT = 124;
const DETAIL_LINE_HEIGHT = 18;
const DETAIL_CHARS_PER_LINE = 62;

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
    `<header class="owner-window-head"><h1 class="sheet-title">${escapeHtml(options.message)}</h1>${options.type === 'warning' ? WARNING_BADGE : ''}</header>`,
    `<pre class="owner-window-detail">${escapeHtml(options.detail)}</pre>`,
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
  const wrappedLines = options.detail.split('\n').reduce((count, line) => count + Math.max(1, Math.ceil(line.length / DETAIL_CHARS_PER_LINE)), 0);
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, FRAME_HEIGHT + wrappedLines * DETAIL_LINE_HEIGHT));
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!);
}
