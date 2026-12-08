import { APP_SCHEME } from './appProtocol.ts';
import { CONFIRM_BUTTON, type OwnerDialogOptions, type ReviewLine } from './ownerConfirm.ts';

export const OWNER_CONFIRM_HOST = 'owner-confirm';
export const OWNER_CONFIRM_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const ORIGIN = `${APP_SCHEME}://${OWNER_CONFIRM_HOST}`;
const REVIEW_PATH = '/review/';
const ANSWER_PATH = '/answer';
const BUTTON_INDEX = /^(0|[1-9][0-9]*)$/;
const SHOWN_SPACE = '<span class="space">\u2423</span><wbr>';
const HTML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const PAGE_STYLE = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { height: 100%; }
body { display: flex; flex-direction: column; background: light-dark(#ffffff, #11161e); color: light-dark(#1f2328, #e6edf3); font: 13px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Apple SD Gothic Neo", sans-serif; -webkit-user-select: none; user-select: none; cursor: default; }
header { padding: 18px 20px 10px; }
h1 { font-size: 15px; font-weight: 600; }
main { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; padding: 0 20px 12px; }
main > * { flex: none; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 12px; padding: 10px 12px; border: 1px solid light-dark(#d8dee4, #212a36); border-radius: 8px; background: light-dark(#f6f8fa, #0d1119); }
dt, h2 { color: light-dark(#59636e, #7d8590); font-size: 13px; font-weight: 400; }
dd { max-height: 58px; overflow-y: auto; }
.space { color: light-dark(#8c959f, #6e7681); }
dd, .value-text { font-family: "SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; overflow-wrap: anywhere; -webkit-user-select: text; user-select: text; cursor: text; }
main > .value { flex: 0 1 auto; min-height: 72px; display: flex; flex-direction: column; gap: 4px; }
.value-text { flex: 0 1 auto; min-height: 0; overflow-y: auto; padding: 8px 12px; border: 1px solid light-dark(#d8dee4, #212a36); border-radius: 8px; background: light-dark(#f6f8fa, #0d1119); }
main::-webkit-scrollbar, dd::-webkit-scrollbar, .value-text::-webkit-scrollbar { width: 10px; }
main::-webkit-scrollbar-track, dd::-webkit-scrollbar-track, .value-text::-webkit-scrollbar-track { background: light-dark(#eef1f4, #161c26); border-radius: 5px; }
main::-webkit-scrollbar-thumb, dd::-webkit-scrollbar-thumb, .value-text::-webkit-scrollbar-thumb { background: light-dark(#afb8c1, #344152); border-radius: 5px; }
.warning { padding-left: 10px; border-left: 3px solid light-dark(#9a5b00, #f59e0b); color: light-dark(#9a5b00, #f59e0b); }
.note { color: light-dark(#424a53, #a9b4c2); }
form { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 20px 16px; border-top: 1px solid light-dark(#d8dee4, #212a36); }
button { min-width: 84px; padding: 5px 14px; border: 1px solid light-dark(#afb8c1, #344152); border-radius: 6px; background: light-dark(#f6f8fa, #141a23); color: inherit; font: inherit; }
button:hover { background: light-dark(#eef1f4, #161c26); }
button.primary { border-color: light-dark(#0969da, #38bdf8); }
button:focus-visible { outline: 2px solid light-dark(#0969da, #38bdf8); outline-offset: 2px; }
`;

export function ownerConfirmReviewUrl(token: string): string {
  return `${ORIGIN}${REVIEW_PATH}${token}`;
}

export function reviewTokenOf(url: string): string | null {
  const parsed = URL.parse(url);
  if (parsed === null || !isConfirmOrigin(parsed) || !parsed.pathname.startsWith(REVIEW_PATH)) return null;
  return parsed.pathname.slice(REVIEW_PATH.length);
}

export function pressedButton(url: string, token: string, buttonCount: number): number | null {
  const parsed = URL.parse(url);
  if (token === '' || parsed === null || !isConfirmOrigin(parsed) || parsed.pathname !== ANSWER_PATH) return null;
  const tokens = parsed.searchParams.getAll('token');
  const buttons = parsed.searchParams.getAll('button');
  if (tokens.length !== 1 || tokens[0] !== token || buttons.length !== 1 || !BUTTON_INDEX.test(buttons[0]!)) return null;
  const index = Number(buttons[0]);
  return index < buttonCount ? index : null;
}

export function ownerConfirmHtml(options: OwnerDialogOptions, token: string): string {
  const warnings = options.lines.filter((line) => line.kind === 'warning');
  const fields = options.lines.filter((line) => line.kind === 'field');
  const values = options.lines.filter((line) => line.kind === 'value');
  const notes = options.lines.filter((line) => line.kind === 'note');
  const confirms = options.buttons.length > 1;
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${OWNER_CONFIRM_CSP}">`,
    `<title>${escapeHtml(options.message)}</title><style>${PAGE_STYLE}</style></head><body>`,
    `<header><h1>${escapeHtml(options.message)}</h1></header>`,
    `<main>${warnings.map(remarkHtml).join('')}<dl>${fields.map(fieldHtml).join('')}</dl>${values.map(valueHtml).join('')}${notes.map(remarkHtml).join('')}</main>`,
    `<form method="get" action="${ANSWER_PATH}"><input type="hidden" name="token" value="${escapeHtml(token)}">`,
    options.buttons.map((label, index) => buttonHtml(label, index, index === options.defaultId, confirms && index === CONFIRM_BUTTON)).join(''),
    '</form></body></html>',
  ].join('');
}

function isConfirmOrigin(url: URL): boolean {
  return url.protocol === `${APP_SCHEME}:` && url.host === OWNER_CONFIRM_HOST && url.username === '' && url.password === '';
}

function fieldHtml(line: Extract<ReviewLine, { kind: 'field' }>): string {
  return `<dt>${escapeHtml(line.label)}</dt><dd>${reviewTextHtml(line.value)}</dd>`;
}

function valueHtml(line: Extract<ReviewLine, { kind: 'value' }>): string {
  return `<section class="value"><h2>${escapeHtml(line.label)}</h2><div class="value-text">${reviewTextHtml(line.value)}</div></section>`;
}

function reviewTextHtml(text: string): string {
  return escapeHtml(text).replaceAll(':', ':<wbr>').replaceAll(' ', SHOWN_SPACE);
}

function remarkHtml(line: Extract<ReviewLine, { kind: 'warning' | 'note' }>): string {
  return `<p class="${line.kind}">${escapeHtml(line.text)}</p>`;
}

function buttonHtml(label: string, index: number, focused: boolean, primary: boolean): string {
  return `<button type="submit" name="button" value="${index}"${primary ? ' class="primary"' : ''}${focused ? ' autofocus' : ''}>${escapeHtml(label)}</button>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!);
}
