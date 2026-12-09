import { isBranchName } from './refName.ts';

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

export function unlistedChangedFilesText(count: number, shown: number): string | null {
  return count > shown ? `and ${count - shown} more` : null;
}

export function changedFilesMessage(count: number): string {
  return `Commit or discard the ${count} changed ${count === 1 ? 'file' : 'files'} first`;
}
