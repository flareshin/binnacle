export const DIFF_LINE_CAP = 2000;

export interface DiffFile {
  path: string;
  change: 'diffed' | 'untracked';
  added: number;
  deleted: number;
  binary: boolean;
}

export type DiffSummary =
  | { kind: 'read'; base: string; files: DiffFile[]; added: number; deleted: number }
  | { kind: 'failed'; base: string | null; error: string };

export type FileDiff =
  | { kind: 'lines'; path: string; lines: string[]; totalLines: number; truncated: boolean }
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

export function diffHeaderText(summary: DiffSummary): string {
  if (summary.kind === 'failed') return summary.base === null ? 'DIFF' : `DIFF vs ${summary.base}`;
  const count = summary.files.length;
  return `DIFF vs ${summary.base} · ${count} ${count === 1 ? 'file' : 'files'} +${summary.added} −${summary.deleted}`;
}

export function emptyDiffText(base: string): string {
  return `No changes against ${base}`;
}
