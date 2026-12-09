import type { FileEditLineKind } from '../../shared/fileEdit.ts';

const CARRIAGE_RETURN = '\r';
const ALL_CRLF_NOTE = 'Lines end with CRLF.';

type LineEndings = 'crlf' | 'lf' | 'mixed' | 'none';
type Side = 'Removed' | 'Added';

export interface EditSideTexts {
  removedText: string;
  addedText: string;
}

export function lineEndingNotes(hunks: readonly EditSideTexts[]): string[] {
  const removed = hunks.map((hunk) => hunk.removedText);
  const added = hunks.map((hunk) => hunk.addedText);
  return [...endedLineNotes(lineEndingsOf(removed), lineEndingsOf(added)), ...loneCarriageReturnNotes('Removed', removed), ...loneCarriageReturnNotes('Added', added)];
}

export function withoutLineEndCarriageReturn(line: string): string {
  return line.endsWith(CARRIAGE_RETURN) ? line.slice(0, -CARRIAGE_RETURN.length) : line;
}

export function kindsMixingLineEndings(hunks: readonly EditSideTexts[]): ReadonlySet<FileEditLineKind> {
  const removedMixes = lineEndingsOf(hunks.map((hunk) => hunk.removedText)) === 'mixed';
  const addedMixes = lineEndingsOf(hunks.map((hunk) => hunk.addedText)) === 'mixed';
  const kinds = new Set<FileEditLineKind>();
  if (removedMixes) kinds.add('removed');
  if (addedMixes) kinds.add('added');
  if (removedMixes || addedMixes) kinds.add('context');
  return kinds;
}

function endedLineNotes(removed: LineEndings, added: LineEndings): string[] {
  if (removed === 'crlf' && added === 'crlf') return [ALL_CRLF_NOTE];
  return [sideEndingNote('Removed', removed), sideEndingNote('Added', added)].filter((note) => note !== null);
}

function sideEndingNote(side: Side, endings: LineEndings): string | null {
  if (endings === 'crlf') return `${side} lines end with CRLF.`;
  if (endings === 'mixed') return `${side} lines mix CRLF and LF line endings.`;
  return null;
}

function loneCarriageReturnNotes(side: Side, texts: readonly string[]): string[] {
  return texts.flatMap((text, index) => {
    if (!text.endsWith(CARRIAGE_RETURN)) return [];
    const whose = texts.length === 1 ? `${side} text` : `${side} text of edit ${index + 1} of ${texts.length}`;
    return [`${whose} ends with a carriage return (CR) and no line feed.`];
  });
}

function lineEndingsOf(texts: readonly string[]): LineEndings {
  const endsWithCarriageReturn = texts.flatMap(linesFollowedByLineFeed).map((line) => line.endsWith(CARRIAGE_RETURN));
  if (endsWithCarriageReturn.length === 0) return 'none';
  if (endsWithCarriageReturn.every(Boolean)) return 'crlf';
  return endsWithCarriageReturn.some(Boolean) ? 'mixed' : 'lf';
}

function linesFollowedByLineFeed(text: string): string[] {
  return text.split('\n').slice(0, -1);
}
