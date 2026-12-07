import { singleLine } from '../shared/singleLine.ts';
import { MAX_WORKTREE_FILES, type WorktreeFiles } from '../shared/worktreeFiles.ts';
import type { GitRunner } from './git.ts';
import { gitFailureLine } from './worktreeOps.ts';

export async function readWorktreeFiles(git: GitRunner, worktreePath: string | null): Promise<WorktreeFiles> {
  if (worktreePath === null) return { kind: 'failed', error: 'Unknown worktree' };
  const listed = await git('listedFiles', worktreePath);
  if (!listed.ok) return { kind: 'failed', error: `git ls-files failed: ${gitFailureLine(listed)}` };
  const paths = listed.stdout.split('\0').filter(isShownPath).sort();
  return { kind: 'read', files: paths.slice(0, MAX_WORKTREE_FILES), truncated: paths.length > MAX_WORKTREE_FILES };
}

function isShownPath(path: string): boolean {
  return path !== '' && singleLine(path) === path;
}
