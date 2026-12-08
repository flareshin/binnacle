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

export const REMOVAL_PATHS_SHOWN = 5;

export function unlistedChangedFilesText(count: number, shown: number): string | null {
  return count > shown ? `and ${count - shown} more` : null;
}

export function changedFilesMessage(count: number): string {
  return `Commit or discard the ${count} changed ${count === 1 ? 'file' : 'files'} first`;
}
