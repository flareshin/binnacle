import type { DiffFile } from '../../shared/diff.ts';
import { estimatedBody } from './diffSections.ts';

export const ALL_FILES_FOLD_ROWS = 400;

export type SectionFolds = ReadonlyMap<string, boolean>;
export type WorktreeFolds = ReadonlyMap<string, SectionFolds>;
export type FoldAllAction = 'fold' | 'unfold';

const NO_FOLDS: SectionFolds = new Map();

export function startsFolded(file: DiffFile): boolean {
  const estimate = estimatedBody(file);
  return estimate.kind === 'rows' && file.change !== 'untracked' && estimate.rows > ALL_FILES_FOLD_ROWS;
}

export function foldedText(file: DiffFile): string {
  const estimate = estimatedBody(file);
  if (estimate.kind === 'note' || file.change === 'untracked') return 'folded';
  return estimate.cut ? `folded · ${estimate.rows}-line preview` : `folded · ${estimate.rows} lines`;
}

export function foldsOf(all: WorktreeFolds, worktreeId: string | null): SectionFolds {
  return (worktreeId === null ? undefined : all.get(worktreeId)) ?? NO_FOLDS;
}

export function isFolded(folds: SectionFolds, file: DiffFile): boolean {
  return folds.get(file.path) ?? startsFolded(file);
}

export function foldedPaths(folds: SectionFolds, files: readonly DiffFile[]): ReadonlySet<string> {
  return new Set(files.filter((file) => isFolded(folds, file)).map((file) => file.path));
}

export function foldAllAction(folds: SectionFolds, files: readonly DiffFile[]): FoldAllAction {
  return files.length > 0 && files.every((file) => isFolded(folds, file)) ? 'unfold' : 'fold';
}

export function withShownFolds(all: WorktreeFolds, worktreeId: string, listed: readonly DiffFile[], shown: readonly DiffFile[]): WorktreeFolds {
  const folds = foldsOf(all, worktreeId);
  const listedPaths = new Set(listed.map((file) => file.path));
  const kept = [...folds].filter(([path]) => listedPaths.has(path));
  const firstShown = shown.filter((file) => !folds.has(file.path)).map((file): [string, boolean] => [file.path, startsFolded(file)]);
  if (kept.length === folds.size && firstShown.length === 0) return all;
  return new Map(all).set(worktreeId, new Map([...kept, ...firstShown]));
}

export function withFolds(all: WorktreeFolds, worktreeId: string, paths: readonly string[], folded: boolean): WorktreeFolds {
  const folds = new Map(foldsOf(all, worktreeId));
  for (const path of paths) folds.set(path, folded);
  return new Map(all).set(worktreeId, folds);
}
