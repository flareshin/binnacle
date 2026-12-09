import { listedFileKey, type DiffFile } from '../../shared/diff.ts';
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
  if (estimate.kind === 'note') return 'folded';
  return estimate.cut ? `folded · ${estimate.rows}-line preview` : 'folded';
}

export function foldsOf(all: WorktreeFolds, worktreeId: string | null): SectionFolds {
  return (worktreeId === null ? undefined : all.get(worktreeId)) ?? NO_FOLDS;
}

export function isFolded(folds: SectionFolds, file: DiffFile): boolean {
  return folds.get(listedFileKey(file)) ?? startsFolded(file);
}

export function foldedKeys(folds: SectionFolds, files: readonly DiffFile[]): ReadonlySet<string> {
  return new Set(files.filter((file) => isFolded(folds, file)).map(listedFileKey));
}

export function foldAllAction(folds: SectionFolds, files: readonly DiffFile[]): FoldAllAction {
  return files.length > 0 && files.every((file) => isFolded(folds, file)) ? 'unfold' : 'fold';
}

export function withShownFolds(all: WorktreeFolds, worktreeId: string, listed: readonly DiffFile[], shown: readonly DiffFile[]): WorktreeFolds {
  const folds = foldsOf(all, worktreeId);
  const listedKeys = new Set(listed.map(listedFileKey));
  const kept = [...folds].filter(([key]) => listedKeys.has(key));
  const firstShown = shown.filter((file) => !folds.has(listedFileKey(file))).map((file): [string, boolean] => [listedFileKey(file), startsFolded(file)]);
  if (kept.length === folds.size && firstShown.length === 0) return all;
  return new Map(all).set(worktreeId, new Map([...kept, ...firstShown]));
}

export function withFolds(all: WorktreeFolds, worktreeId: string, keys: readonly string[], folded: boolean): WorktreeFolds {
  const folds = new Map(foldsOf(all, worktreeId));
  for (const key of keys) folds.set(key, folded);
  return new Map(all).set(worktreeId, folds);
}
