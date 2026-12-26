import { FILE_EDIT_PREVIEW_LINES, type FileEdit, type FileEditHunk, type FileEditLine, type FileEditLineKind } from '../../shared/fileEdit.ts';
import { codePointName, holdsUnseen, plainShownText, type ShownPart, type ShownText } from '../../shared/shownText.ts';

export const SHOW_RAW_INPUT_TEXT = 'Show raw input';
export const UNSEEN_CHARS_NOTE = 'This edit holds invisible or direction-changing characters. Each is drawn as its code point, such as U+202E, in a box.';

export type FileEditRowKind = FileEditLineKind | 'heading';

export interface FileEditRow {
  kind: FileEditRowKind;
  text: ShownText;
}

const LINE_SIGN: Record<FileEditLineKind, string> = { context: ' ', removed: '-', added: '+' };
const EMPTY_HUNK_TEXT = '(no lines)';
const CARRIAGE_RETURN_MARK: ShownPart = { kind: 'unseen', codePoint: codePointName('\r') };

export function fileEditPreview(edit: FileEdit): { rows: FileEditRow[]; hiddenRows: number } {
  const rows = fileEditRows(edit);
  return { rows: rows.slice(0, FILE_EDIT_PREVIEW_LINES), hiddenRows: Math.max(0, rows.length - FILE_EDIT_PREVIEW_LINES) };
}

export function fileEditText(edit: FileEdit): string {
  return [plainShownText(edit.path), ...edit.notes.map(plainShownText), '', ...fileEditRows(edit).map((row) => plainShownText(row.text))].join('\n');
}

export function editHoldsUnseen(edit: FileEdit): boolean {
  return holdsUnseen(edit.path) || edit.notes.some(holdsUnseen) || edit.hunks.some((hunk) => hunk.lines.some((line) => holdsUnseen(line.text)));
}

export function hiddenRowsText(hiddenRows: number): string {
  return `${hiddenRows} more ${hiddenRows === 1 ? 'line' : 'lines'} not shown.`;
}

function fileEditRows(edit: FileEdit): FileEditRow[] {
  return edit.hunks.flatMap((hunk, index) => {
    const heading = hunkHeading(hunk, index, edit.hunks.length);
    const lines = hunk.lines.length === 0 ? [headingRow(EMPTY_HUNK_TEXT)] : hunk.lines.map((line) => ({ kind: line.kind, text: signed(LINE_SIGN[line.kind], drawnLineText(line)) }));
    return heading === null ? lines : [{ kind: 'heading', text: heading }, ...lines];
  });
}

function drawnLineText(line: FileEditLine): ShownText {
  return line.endsWithCarriageReturn ? [...line.text, CARRIAGE_RETURN_MARK] : line.text;
}

function headingRow(text: string): FileEditRow {
  return { kind: 'heading', text: [{ kind: 'text', text }] };
}

function signed(sign: string, text: ShownText): ShownText {
  const [first, ...rest] = text;
  if (first?.kind === 'text') return [{ kind: 'text', text: sign + first.text }, ...rest];
  return [{ kind: 'text', text: sign }, ...text];
}

function hunkHeading(hunk: FileEditHunk, index: number, count: number): ShownText | null {
  if (hunk.title !== undefined) return hunk.title;
  const parts = [count > 1 ? `edit ${index + 1} of ${count}` : null, hunk.replaceAll ? 'replaces every occurrence' : null].filter((part) => part !== null);
  return parts.length === 0 ? null : [{ kind: 'text', text: parts.join(' · ') }];
}
