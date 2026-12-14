import { BASE_SOURCE_PREFIXES } from './refName.ts';

export const DIFF_LINE_CAP = 2000;
export const DIFF_FULL_LINE_CEILING = 20000;
export const UNTRACKED_DIFF_MAX_BYTES = 8 * 1024 * 1024;
export const CHANGED_PART_MAX_LINE_CHARS = 1000;
export const NO_NEWLINE_MARKER = '\\ No newline at end of file';

export type DiffLineLimit = 'preview' | 'ceiling' | null;

export type FileStage = 'staged' | 'partly-staged' | 'conflicted' | 'unstaged' | 'untracked' | 'committed';
export type TrackedStage = Exclude<FileStage, 'untracked'>;
export type FileGroup = 'staged' | 'unstaged' | 'untracked' | 'committed';

export const FILE_GROUP_HEADINGS: ReadonlyMap<FileGroup, string> = new Map([
  ['staged', 'Staged'],
  ['unstaged', 'Unstaged'],
  ['untracked', 'Untracked'],
  ['committed', 'Committed'],
]);

const FILE_GROUP_ORDER: readonly FileGroup[] = [...FILE_GROUP_HEADINGS.keys()];

export function fileGroup(stage: FileStage): FileGroup {
  return stage === 'partly-staged' || stage === 'conflicted' ? 'unstaged' : stage;
}

export function fileGroupRank(stage: FileStage): number {
  return FILE_GROUP_ORDER.indexOf(fileGroup(stage));
}

export const FILE_CHANGES = ['diffed', 'untracked'] as const;
export type FileChange = (typeof FILE_CHANGES)[number];

export type DiffMode = 'symlink' | 'was-symlink' | 'executable-added' | 'executable-removed';

export interface DiffFile {
  mode?: DiffMode;
  path: string;
  change: FileChange;
  stage: FileStage;
  deletion: boolean;
  added: number;
  deleted: number;
  binary: boolean;
  bodyStamp: string | null;
}

export type ListedFile = Pick<DiffFile, 'path' | 'change'>;

export function listedFileKey(file: ListedFile): string {
  return `${file.change}:${file.path}`;
}

const MISSING_FILE_STAMPS: readonly (string | null)[] = ['no stat: ENOENT', 'no stat: ENOTDIR'];

export function isMissingOnDisk(file: DiffFile): boolean {
  return MISSING_FILE_STAMPS.includes(file.bodyStamp);
}

export interface ChangeCounts {
  added: number;
  deleted: number;
}

export type DiffSummary =
  | { kind: 'read'; base: string; files: DiffFile[]; added: number; deleted: number }
  | { kind: 'failed'; base: string | null; error: string };

export type FileDiff =
  | { kind: 'lines'; path: string; lines: string[]; totalLines: number; limit: DiffLineLimit; notShown: ChangeCounts }
  | { kind: 'binary'; path: string }
  | { kind: 'refused'; path: string; reason: string }
  | { kind: 'failed'; path: string; error: string };

export type ShowInFinderResult = { ok: true } | { ok: false; error: string };

export type PatchLineKind = 'meta' | 'hunk' | 'added' | 'deleted' | 'context' | 'note';

export function patchLineKinds(lines: readonly string[]): PatchLineKind[] {
  let inHunk = false;
  return lines.map((line) => {
    if (line.startsWith('@@')) {
      inHunk = true;
      return 'hunk';
    }
    if (line.startsWith('diff --git ')) inHunk = false;
    if (!inHunk) return 'meta';
    if (line.startsWith('+')) return 'added';
    if (line.startsWith('-')) return 'deleted';
    if (line.startsWith('\\')) return 'note';
    return 'context';
  });
}

export interface ChangedPart {
  start: number;
  end: number;
}

export interface DiffRow {
  text: string;
  kind: PatchLineKind;
  oldNumber: number | null;
  newNumber: number | null;
  changed: ChangedPart | null;
}

export function patchRows(lines: readonly string[]): { rows: DiffRow[]; hidden: number } {
  const shown = withoutFileHeader(lines);
  const numbers = lineNumbers(shown.lines, shown.kinds);
  const changed = changedParts(shown.lines, shown.kinds);
  const rows = shown.lines.map((text, index) => ({ text, kind: shown.kinds[index]!, ...numbers[index]!, changed: changed[index] ?? null }));
  return { rows, hidden: shown.hidden };
}

interface LineNumbers {
  oldNumber: number | null;
  newNumber: number | null;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const UNNUMBERED: LineNumbers = { oldNumber: null, newNumber: null };

export function lineNumbers(lines: readonly string[], kinds: readonly PatchLineKind[]): LineNumbers[] {
  let next: { old: number; new: number } | null = null;
  return lines.map((line, index) => {
    const kind = kinds[index];
    if (kind === 'hunk') {
      const header = HUNK_HEADER.exec(line);
      next = header ? { old: Number(header[1]), new: Number(header[2]) } : null;
      return UNNUMBERED;
    }
    if (next === null) return UNNUMBERED;
    if (kind === 'context') return { oldNumber: next.old++, newNumber: next.new++ };
    if (kind === 'deleted') return { oldNumber: next.old++, newNumber: null };
    if (kind === 'added') return { oldNumber: null, newNumber: next.new++ };
    return UNNUMBERED;
  });
}

export function changedParts(lines: readonly string[], kinds: readonly PatchLineKind[]): (ChangedPart | null)[] {
  const parts: (ChangedPart | null)[] = lines.map(() => null);
  let index = 0;
  while (index < lines.length) {
    const deletedEnd = runEnd(kinds, index, 'deleted');
    const deletedCount = deletedEnd - index;
    if (deletedCount === 0) {
      index++;
      continue;
    }
    const addedEnd = runEnd(kinds, deletedEnd, 'added');
    if (addedEnd - deletedEnd === deletedCount) {
      for (let offset = 0; offset < deletedCount; offset++) {
        const pair = changedPair(lines[index + offset]!, lines[deletedEnd + offset]!);
        parts[index + offset] = pair.deleted;
        parts[deletedEnd + offset] = pair.added;
      }
    }
    index = addedEnd;
  }
  return parts;
}

function runEnd(kinds: readonly PatchLineKind[], start: number, kind: PatchLineKind): number {
  let end = start;
  while (kinds[end] === kind) end++;
  return end;
}

const SIGN_CHARS = 1;
const UNPAIRED = { deleted: null, added: null };

function changedPair(deletedLine: string, addedLine: string): { deleted: ChangedPart | null; added: ChangedPart | null } {
  const before = deletedLine.slice(SIGN_CHARS);
  const after = addedLine.slice(SIGN_CHARS);
  if (before.length > CHANGED_PART_MAX_LINE_CHARS || after.length > CHANGED_PART_MAX_LINE_CHARS) return UNPAIRED;
  const shorter = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shorter && before[prefix] === after[prefix]) prefix++;
  if (prefix > 0 && isHighSurrogate(before.charCodeAt(prefix - 1))) prefix--;
  let suffix = 0;
  while (suffix < shorter - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  if (suffix > 0 && isLowSurrogate(before.charCodeAt(before.length - suffix))) suffix--;
  if (prefix + suffix === 0) return UNPAIRED;
  return { deleted: middle(before.length, prefix, suffix), added: middle(after.length, prefix, suffix) };
}

function middle(length: number, prefix: number, suffix: number): ChangedPart | null {
  const start = SIGN_CHARS + prefix;
  const end = SIGN_CHARS + length - suffix;
  return end > start ? { start, end } : null;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

export function untrackedPatchLines(text: string): string[] {
  if (text === '') return [];
  const endsWithNewline = text.endsWith('\n');
  const body = (endsWithNewline ? text.slice(0, -1) : text).split('\n');
  const header = body.length === 1 ? '@@ -0,0 +1 @@' : `@@ -0,0 +1,${body.length} @@`;
  return [header, ...body.map((line) => `+${line}`), ...(endsWithNewline ? [] : [NO_NEWLINE_MARKER])];
}

const FILE_HEADER_PREFIXES = ['diff --git ', 'index ', '--- ', '+++ '] as const;

export function withoutFileHeader(lines: readonly string[]): { lines: string[]; kinds: PatchLineKind[]; hidden: number } {
  const kinds = patchLineKinds(lines);
  const kept = lines.map((line, index) => ({ line, kind: kinds[index]! })).filter(({ line, kind }) => kind !== 'meta' || !FILE_HEADER_PREFIXES.some((prefix) => line.startsWith(prefix)));
  const shown = kept.length === 0 ? lines.map((line, index) => ({ line, kind: kinds[index]! })) : kept;
  return { lines: shown.map(({ line }) => line), kinds: shown.map(({ kind }) => kind), hidden: lines.length - shown.length };
}

export function baseLabel(baseRef: string): string {
  const prefix = Object.values(BASE_SOURCE_PREFIXES).find((candidate) => baseRef.startsWith(candidate));
  return prefix === undefined ? baseRef : baseRef.slice(prefix.length);
}

export function diffHeaderText(summary: DiffSummary): string {
  if (summary.kind === 'failed') return summary.base === null ? 'DIFF' : `DIFF vs ${baseLabel(summary.base)}`;
  const count = summary.files.length;
  const untracked = summary.files.filter((file) => file.change === 'untracked').length;
  const counted = `DIFF vs ${baseLabel(summary.base)} · ${count} ${count === 1 ? 'file' : 'files'} +${summary.added} −${summary.deleted}`;
  return untracked === 0 ? counted : `${counted} · ${untracked} untracked, lines not counted`;
}

export function diffLimitText(diff: Extract<FileDiff, { kind: 'lines' }>): string {
  const shown = `Showing the first ${diff.lines.length} of ${diff.totalLines} diff lines`;
  const limited = diff.limit === 'ceiling' ? `${shown}; binnacle shows no more than ${DIFF_FULL_LINE_CEILING} lines of one file.` : `${shown}.`;
  return `${limited} Not shown: ${diff.notShown.added} added, ${diff.notShown.deleted} deleted.`;
}

export function changeCounts(kinds: readonly PatchLineKind[]): ChangeCounts {
  return { added: kinds.filter((kind) => kind === 'added').length, deleted: kinds.filter((kind) => kind === 'deleted').length };
}

export function listedFileChanged(previous: DiffFile | undefined, next: DiffFile): boolean {
  if (previous === undefined) return true;
  return previous.added !== next.added || previous.deleted !== next.deleted || previous.binary !== next.binary || previous.change !== next.change || previous.bodyStamp !== next.bodyStamp;
}

export function emptyDiffText(base: string): string {
  return `No changes against ${baseLabel(base)}`;
}
