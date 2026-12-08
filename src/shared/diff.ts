export const DIFF_LINE_CAP = 2000;
export const DIFF_FULL_LINE_CEILING = 20000;

export type DiffLineLimit = 'preview' | 'ceiling' | null;

export interface DiffFile {
  path: string;
  change: 'diffed' | 'untracked';
  added: number;
  deleted: number;
  binary: boolean;
  bodyStamp: string | null;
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
  | { kind: 'untracked'; path: string }
  | { kind: 'failed'; path: string; error: string };

export type PatchLineKind = 'meta' | 'hunk' | 'added' | 'deleted' | 'context';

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
    return 'context';
  });
}

const FILE_HEADER_PREFIXES = ['diff --git ', 'index ', '--- ', '+++ '] as const;

export function withoutFileHeader(lines: readonly string[]): { lines: string[]; kinds: PatchLineKind[]; hidden: number } {
  const kinds = patchLineKinds(lines);
  const kept = lines.map((line, index) => ({ line, kind: kinds[index]! })).filter(({ line, kind }) => kind !== 'meta' || !FILE_HEADER_PREFIXES.some((prefix) => line.startsWith(prefix)));
  const shown = kept.length === 0 ? lines.map((line, index) => ({ line, kind: kinds[index]! })) : kept;
  return { lines: shown.map(({ line }) => line), kinds: shown.map(({ kind }) => kind), hidden: lines.length - shown.length };
}

const BASE_REF_PREFIXES = ['refs/heads/', 'refs/remotes/'] as const;

export function baseLabel(baseRef: string): string {
  const prefix = BASE_REF_PREFIXES.find((candidate) => baseRef.startsWith(candidate));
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
  const shown = `Showing the first ${diff.lines.length} of ${diff.totalLines} lines`;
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
