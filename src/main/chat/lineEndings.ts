const CARRIAGE_RETURN = '\r';
const ALL_CRLF_NOTE = 'Lines end with CRLF.';

type LineEndings = 'crlf' | 'lf' | 'mixed' | 'none';

export interface EditSideTexts {
  removedText: string;
  addedText: string;
}

export function lineEndingNotes(hunks: readonly EditSideTexts[]): string[] {
  const sides = [
    { side: 'Removed', endings: lineEndingsOf(hunks.map((hunk) => hunk.removedText)) },
    { side: 'Added', endings: lineEndingsOf(hunks.map((hunk) => hunk.addedText)) },
  ].filter(({ endings }) => endings !== 'none');
  if (sides.every(({ endings }) => endings === 'lf')) return [];
  if (sides.every(({ endings }) => endings === 'crlf')) return [ALL_CRLF_NOTE];
  return sides.flatMap(({ side, endings }) => {
    if (endings === 'crlf') return [`${side} lines end with CRLF.`];
    if (endings === 'mixed') return [`${side} lines mix CRLF and LF line endings.`];
    return [];
  });
}

export function withoutLineEndCarriageReturn(line: string): string {
  return line.endsWith(CARRIAGE_RETURN) ? line.slice(0, -CARRIAGE_RETURN.length) : line;
}

function lineEndingsOf(texts: readonly string[]): LineEndings {
  const endsWithCarriageReturn = texts.flatMap(endedLines).map((line) => line.endsWith(CARRIAGE_RETURN));
  if (endsWithCarriageReturn.length === 0) return 'none';
  if (endsWithCarriageReturn.every(Boolean)) return 'crlf';
  return endsWithCarriageReturn.some(Boolean) ? 'mixed' : 'lf';
}

function endedLines(text: string): string[] {
  const lines = text.split('\n');
  const last = lines.pop()!;
  return last.endsWith(CARRIAGE_RETURN) ? [...lines, last] : lines;
}
