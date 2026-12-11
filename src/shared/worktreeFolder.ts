import type { WorktreeRemovalPlan } from './ipc.ts';
import { isBranchName } from './refName.ts';
import { withUnseenEscaped } from './shownText.ts';

const NO_FOLDER_YET = '—';

export function worktreeFolderPreview(projectRoot: string, branch: string): string {
  return isBranchName(branch) ? worktreeFolder(projectRoot, branch) : NO_FOLDER_YET;
}

export function worktreeFolder(projectRoot: string, branch: string): string {
  const separator = projectRoot.lastIndexOf('/');
  const parent = separator <= 0 ? '/' : projectRoot.slice(0, separator);
  const repoName = projectRoot.slice(separator + 1);
  const leaf = `${repoName}-${branch.replaceAll('/', '-')}`;
  return parent === '/' ? `/${leaf}` : `${parent}/${leaf}`;
}

export const FOLDER_GONE_TEXT = 'The folder is not there';
export const FOLDER_GONE_ROW_TEXT = 'folder not there';
export const FOLDER_GONE_WORKTREE_TEXT = "This worktree's folder is not there. It was deleted or moved outside binnacle, so no session can start in it.";

export function containedText(base: string): string {
  return `in ${base}`;
}

export function containedTip(base: string): string {
  return `Every commit of this branch is already in ${base} as last fetched: it was merged there, or it has no commit of its own yet. A squash or rebase merge does not show here, and uncommitted changes are not counted.`;
}

export function folderGoneTip(folder: string): string {
  return `${folder} is not there`;
}

export const UNLISTED_WORKTREE_TEXT = 'git no longer lists this worktree';
export const UNLISTED_WORKTREE_NOTE = `${UNLISTED_WORKTREE_TEXT}. Its sessions keep running; the row goes away once none is running.`;

export const REMOVAL_PATHS_SHOWN = 5;
export const IGNORED_PATHS_SHOWN = 8;
export const IGNORED_CHANGED_ERROR = 'The git-ignored files changed. Check the list.';
const IGNORED_TOKEN = /^[0-9a-f]{64}$/;

export function isIgnoredToken(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && IGNORED_TOKEN.test(value));
}

export function unlistedChangedFilesText(count: number, shown: number): string | null {
  return count > shown ? `and ${count - shown} more` : null;
}

export function ignoredFilesText(count: number, countCut: boolean): string {
  const entries = `${countCut ? 'More than ' : ''}${count} git-ignored ${count === 1 && !countCut ? 'file or folder is' : 'files or folders are'}`;
  return `${entries} deleted with the worktree. Git keeps no copy.`;
}

export function unlistedIgnoredText(count: number, shown: number, countCut: boolean): string | null {
  if (count <= shown) return null;
  return countCut ? `and more than ${count - shown} more` : `and ${count - shown} more`;
}

export const REMOVE_AWAITS_BOX = 'Tick the box to remove';

export function seenIgnoredToken(plan: WorktreeRemovalPlan | null): string | null {
  return plan?.ok ? (plan.ignored?.token ?? null) : null;
}

export function ignoredListChanged(shown: WorktreeRemovalPlan, reread: WorktreeRemovalPlan): boolean {
  return seenIgnoredToken(shown) !== seenIgnoredToken(reread);
}

export function ignoredAcceptLabel(count: number, shown: number, countCut: boolean): string {
  if (unlistedIgnoredText(count, shown, countCut) !== null || countCut) return 'Delete all of them too, including the ones not listed here';
  return count === 1 ? 'Delete this git-ignored file or folder too' : 'Delete these git-ignored files and folders too';
}

const REMOVAL_NAME_CHARS = 120;

export function removalNameShown(name: string): string {
  const shown = [...withUnseenEscaped(name)];
  if (shown.length <= REMOVAL_NAME_CHARS) return shown.join('');
  const folderMark = shown.at(-1) === '/' ? '/' : '';
  return `${shown.slice(0, REMOVAL_NAME_CHARS - 1 - folderMark.length).join('')}…${folderMark}`;
}

export function changedFilesMessage(count: number): string {
  return `Commit or discard the ${count} uncommitted ${count === 1 ? 'file' : 'files'} first.`;
}

const NAME_ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function compareFileNames(one: string, other: string): number {
  const byName = NAME_ORDER.compare(one, other);
  if (byName !== 0) return byName;
  if (one < other) return -1;
  return one > other ? 1 : 0;
}

export function addedIgnoredPaths(shown: WorktreeRemovalPlan | null, reread: WorktreeRemovalPlan): string[] {
  const before = shown?.ok ? shown.ignored : null;
  const after = reread.ok ? reread.ignored : null;
  if (before === null || after === null) return [];
  if (before.countCut || before.count > before.paths.length) return [];
  return after.paths.filter((path) => !before.paths.includes(path));
}
