import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MAX_PROGRESS_LINES, MAX_PROGRESS_NOTE_CHARS, noteLine, type ProgressAddResult, type ProgressList, type ProgressNote } from '../shared/progress.ts';
import { UNKNOWN_WORKTREE_ERROR } from './controller.ts';

export const PROGRESS_DIR_NAME = 'progress';
export const EMPTY_NOTE_ERROR = 'A progress note needs some text.';
const KEY_HEX_CHARS = 16;
const NOTE_LINE = /^- (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z) · (.+?) · (.+)$/;
const CONTROL_CHARACTER = /\p{Cc}/gu;
const WHITESPACE_CONTROL = /\s/;

export function tooLongNoteError(length: number): string {
  return `A progress note is at most ${MAX_PROGRESS_NOTE_CHARS} characters; this one has ${length}.`;
}

export class WorktreeProgress {
  readonly #notes: ProgressNotes;
  readonly #worktreePath: (worktreeId: string) => string | null;
  readonly #changed: (worktreeId: string) => void;

  constructor(notes: ProgressNotes, worktreePath: (worktreeId: string) => string | null, changed: (worktreeId: string) => void) {
    this.#notes = notes;
    this.#worktreePath = worktreePath;
    this.#changed = changed;
  }

  view(worktreeId: string): ProgressList {
    const worktreePath = this.#worktreePath(worktreeId);
    if (worktreePath === null) return { kind: 'failed', error: UNKNOWN_WORKTREE_ERROR };
    try {
      return { kind: 'read', notes: this.#notes.list(worktreePath), file: this.#notes.file(worktreePath) };
    } catch (error) {
      return { kind: 'failed', error: `binnacle could not read the progress notes: ${messageOf(error)}` };
    }
  }

  add(worktreeId: string, who: string, text: string): ProgressAddResult {
    const worktreePath = this.#worktreePath(worktreeId);
    if (worktreePath === null) return { ok: false, error: UNKNOWN_WORKTREE_ERROR };
    const added = this.#notes.add(worktreePath, who, text);
    if (added.ok) this.#changed(worktreeId);
    return added;
  }

  file(worktreeId: string): string | null {
    const worktreePath = this.#worktreePath(worktreeId);
    return worktreePath === null ? null : this.#notes.file(worktreePath);
  }
}

export class ProgressNotes {
  readonly #dir: string;
  readonly #now: () => Date;

  constructor(dir: string, now: () => Date) {
    this.#dir = dir;
    this.#now = now;
  }

  file(worktreePath: string): string {
    return path.join(this.#dir, `${progressKey(worktreePath)}.md`);
  }

  list(worktreePath: string): ProgressNote[] {
    return storedLines(this.file(worktreePath)).flatMap((line) => parsedNote(line) ?? []);
  }

  add(worktreePath: string, who: string, text: string): ProgressAddResult {
    const note = oneLine(text);
    if (note === '') return { ok: false, error: EMPTY_NOTE_ERROR };
    if (note.length > MAX_PROGRESS_NOTE_CHARS) return { ok: false, error: tooLongNoteError(note.length) };
    const file = this.file(worktreePath);
    try {
      const line = noteLine({ at: this.#now().toISOString(), who: oneLine(who), text: note });
      const kept = [...storedLines(file), line].slice(-MAX_PROGRESS_LINES);
      writeTextFileAtomic(file, `${kept.join('\n')}\n`);
    } catch (error) {
      return { ok: false, error: `The progress note was not saved: ${messageOf(error)}` };
    }
    return { ok: true };
  }
}

export function progressKey(worktreePath: string): string {
  return createHash('sha256').update(worktreePath).digest('hex').slice(0, KEY_HEX_CHARS);
}

export function oneLine(text: string): string {
  return text
    .replace(CONTROL_CHARACTER, (character) => (WHITESPACE_CONTROL.test(character) ? ' ' : ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function parsedNote(line: string): ProgressNote | null {
  const match = NOTE_LINE.exec(line);
  if (match === null) return null;
  const [, at, who, text] = match;
  return { at: at!, who: who!, text: text! };
}

function storedLines(file: string): string[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter((line) => line !== '');
}

function writeTextFileAtomic(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text, { mode: 0o600 });
  renameSync(temporary, file);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
