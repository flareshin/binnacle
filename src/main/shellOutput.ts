export const SHELL_OUTPUT_MAX_CHARS = 200_000;
export const DEFAULT_SHELL_LINES = 200;
export const MAX_SHELL_LINES = 2000;
export const SHELL_CUT_MARK = '[older output was left out]';

export interface ShellTabReading {
  label: string;
  exitCode: number | null;
  text: string;
}

export type ShellTabsReader = (lines: number) => ShellTabReading[];

const OSC_SEQUENCE = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const CSI_SEQUENCE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const CHARSET_SEQUENCE = /\u001b[()][0-9A-Za-z]/g;
const OTHER_ESCAPE = /\u001b./g;
const BACKSPACE = '\u0008';
const UNDRAWN_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

export function plainTerminalText(raw: string): string {
  const unstyled = raw.replace(OSC_SEQUENCE, '').replace(CSI_SEQUENCE, '').replace(CHARSET_SEQUENCE, '').replace(OTHER_ESCAPE, '');
  return unstyled.split('\n').map(lineAsLastDrawn).join('\n');
}

function lineAsLastDrawn(line: string): string {
  const redraws = line.replace(/\r+$/, '').split('\r');
  const lastRedraw = redraws.findLast((redraw) => redraw !== '') ?? '';
  return withoutTypedOver(lastRedraw).replace(UNDRAWN_CONTROL, '');
}

function withoutTypedOver(line: string): string {
  if (!line.includes(BACKSPACE)) return line;
  const kept: string[] = [];
  for (const char of line) {
    if (char === BACKSPACE) kept.pop();
    else kept.push(char);
  }
  return kept.join('');
}

export class ShellOutput {
  #raw = '';
  #startDropped = false;

  append(data: string): void {
    const all = this.#raw + data;
    if (all.length <= SHELL_OUTPUT_MAX_CHARS) {
      this.#raw = all;
      return;
    }
    this.#raw = fromFirstWholeLine(all.slice(-SHELL_OUTPUT_MAX_CHARS));
    this.#startDropped = true;
  }

  lastLines(count: number): string {
    const lines = plainTerminalText(this.#raw).trimEnd().split('\n');
    const newest = lines.slice(-count);
    const cut = this.#startDropped || newest.length < lines.length;
    return (cut ? [SHELL_CUT_MARK, ...newest] : newest).join('\n');
  }
}

function fromFirstWholeLine(cut: string): string {
  const lineEnd = cut.indexOf('\n');
  return lineEnd === -1 ? cut : cut.slice(lineEnd + 1);
}
