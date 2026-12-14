export const WORKTREE_INCLUDE_FILE = '.worktreeinclude';
export const MAX_INCLUDED_FILES = 500;
const BYTES_PER_MB = 1024 * 1024;
const MAX_INCLUDED_MB = 50;
export const MAX_INCLUDED_BYTES = MAX_INCLUDED_MB * BYTES_PER_MB;
export const INCLUDED_PATHS_SHOWN = 8;

export const TOO_MANY_INCLUDED = `${WORKTREE_INCLUDE_FILE} names more than ${MAX_INCLUDED_FILES} git-ignored files. None is copied.`;
export const TOO_LARGE_INCLUDED = `${WORKTREE_INCLUDE_FILE} names more than ${MAX_INCLUDED_MB} MB of git-ignored files. None is copied.`;

export type IncludePlan = { kind: 'copy'; count: number; paths: string[] } | { kind: 'refused'; reason: string };

export function includePlanText(count: number): string {
  return `${count} git-ignored ${count === 1 ? 'file' : 'files'} named in ${WORKTREE_INCLUDE_FILE} ${count === 1 ? 'is' : 'are'} copied into the new worktree.`;
}

export function unlistedIncludedText(count: number, shown: number): string | null {
  return count > shown ? `and ${count - shown} more` : null;
}
