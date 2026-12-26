import path from 'node:path';
import { MAX_TOOL_TEXT_CHARS } from '../../shared/chat.ts';
import { FILE_EDIT_PREVIEW_LINES, type FileEdit, type FileEditLineKind } from '../../shared/fileEdit.ts';
import { shownEdit, type RawEditHunk, type RawEditLine } from '../chat/chatItems.ts';
import { isPlainObject } from '../settingsEnv.ts';

const LINE_KINDS: Readonly<Record<string, FileEditLineKind>> = { ' ': 'context', '-': 'removed', '+': 'added' };
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;
const NO_LINE_BREAK_MARK = '\\ No newline at end of file';
const NO_LINE_BREAK_NOTE = 'On one side of this change the file has no line break at its end.';

export interface CodexChange {
  path: string;
  kind: 'add' | 'delete' | 'update';
  movePath: string | null;
  diff: string;
}

export function changesIn(value: unknown): CodexChange[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const changes = value.map(changeFrom);
  return changes.every((change) => change !== null) ? changes : null;
}

function changeFrom(value: unknown): CodexChange | null {
  if (!isPlainObject(value) || !isPlainObject(value.kind)) return null;
  const { path: file, diff, kind } = value;
  const { type, move_path: movePath = null } = kind;
  if (typeof file !== 'string' || typeof diff !== 'string' || !(movePath === null || typeof movePath === 'string')) return null;
  if (type === 'update') return { path: file, kind: type, movePath, diff };
  return (type === 'add' || type === 'delete') && movePath === null ? { path: file, kind: type, movePath, diff } : null;
}

export function wholeEditFrom(changes: readonly CodexChange[], cwd: string, existing: ReadonlySet<string>): FileEdit | null {
  if (changes.reduce((sum, change) => sum + change.diff.length, 0) > MAX_TOOL_TEXT_CHARS) return null;
  const nameOf = (file: string): string => nameFrom(cwd, file);
  const perFile = changes.map((change) => hunksOf(change, titleOf(change, nameOf, existing)));
  if (!perFile.every((hunks) => hunks !== null)) return null;
  const hunks = perFile.flat();
  if (hunks.reduce((sum, hunk) => sum + 1 + Math.max(1, hunk.lines.length), 0) > FILE_EDIT_PREVIEW_LINES) return null;
  const notes = changes.some((change) => change.kind === 'update' && change.diff.split('\n').includes(NO_LINE_BREAK_MARK)) ? [NO_LINE_BREAK_NOTE] : [];
  return shownEdit({ path: changes.map((change) => nameOf(change.path)).join(', '), notes, hunks });
}

function nameFrom(cwd: string, file: string): string {
  const relative = path.relative(cwd, file);
  return relative === '' || relative.startsWith('..') || path.isAbsolute(relative) ? file : relative;
}

function titleOf({ path: file, kind, movePath }: CodexChange, nameOf: (file: string) => string, existing: ReadonlySet<string>): string {
  if (kind === 'delete') return `Delete ${nameOf(file)}`;
  if (kind === 'add') return existing.has(file) ? `Replace all of ${nameOf(file)}` : `Add ${nameOf(file)}`;
  if (movePath === null) return `Update ${nameOf(file)}`;
  return `Update ${nameOf(file)} and ${existing.has(movePath) ? 'move it over the existing' : 'move it to'} ${nameOf(movePath)}`;
}

function hunksOf(change: CodexChange, title: string): RawEditHunk[] | null {
  if (change.kind === 'add') return [hunkFrom(title, wholeFileLines(change.diff, 'added'))];
  if (change.kind === 'delete') return [hunkFrom(title, wholeFileLines(change.diff, 'removed'))];
  return updateHunks(withoutMoveNote(change), title);
}

function wholeFileLines(text: string, kind: FileEditLineKind): RawEditLine[] {
  return textLines(text).map((line) => ({ kind, text: line }));
}

function withoutMoveNote({ diff, movePath }: CodexChange): string {
  const note = `\n\nMoved to: ${movePath}`;
  return movePath !== null && diff.endsWith(note) ? diff.slice(0, -note.length) : diff;
}

function updateHunks(diff: string, title: string): RawEditHunk[] | null {
  const hunks: { title: string; lines: RawEditLine[] }[] = [];
  for (const line of textLines(diff)) {
    if (HUNK_HEADER.test(line)) {
      hunks.push({ title: `${title} ${line}`, lines: [] });
      continue;
    }
    if (line === NO_LINE_BREAK_MARK) continue;
    const kind = LINE_KINDS[line.charAt(0)];
    const hunk = hunks.at(-1);
    if (kind === undefined || hunk === undefined) return null;
    hunk.lines.push({ kind, text: line.slice(1) });
  }
  return hunks.length === 0 ? [hunkFrom(title, [])] : hunks.map((hunk) => hunkFrom(hunk.title, hunk.lines));
}

function hunkFrom(title: string, lines: RawEditLine[]): RawEditHunk {
  const sideText = (kind: FileEditLineKind): string => lines.filter((line) => line.kind === 'context' || line.kind === kind).map((line) => `${line.text}\n`).join('');
  return { title, replaceAll: false, lines, removedText: sideText('removed'), addedText: sideText('added') };
}

function textLines(text: string): string[] {
  if (text === '') return [];
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
}
