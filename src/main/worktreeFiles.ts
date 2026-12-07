import { hasUnseenNameChars } from '../shared/singleLine.ts';
import { MAX_WORKTREE_FILES, type WorktreeFiles } from '../shared/worktreeFiles.ts';
import { GIT_OUTPUT_LIMIT_CODE, type GitResult, type GitRunner } from './git.ts';
import { gitFailureLine } from './worktreeOps.ts';

export async function readWorktreeFiles(git: GitRunner, worktreePath: string | null): Promise<WorktreeFiles> {
  if (worktreePath === null) return { kind: 'failed', error: 'Unknown worktree' };
  const [tracked, untracked] = await Promise.all([git('trackedFiles', worktreePath), git('untrackedFiles', worktreePath)]);
  const trackedPaths = listedPaths(tracked);
  if (trackedPaths === null) return { kind: 'failed', error: listFailure(tracked) };
  const untrackedPaths = listedPaths(untracked);
  if (untrackedPaths === null) return { kind: 'failed', error: listFailure(untracked) };
  const trackedFirst = [...new Set([...trackedPaths.paths, ...untrackedPaths.paths])];
  const overCap = trackedFirst.length > MAX_WORKTREE_FILES;
  const files = trackedFirst.slice(0, MAX_WORKTREE_FILES).filter(isOfferedPath).sort();
  return { kind: 'read', files, truncated: overCap || trackedPaths.cut || untrackedPaths.cut };
}

function listedPaths(listed: GitResult): { paths: string[]; cut: boolean } | null {
  if (listed.ok) return { paths: namedRecords(listed.stdout), cut: false };
  if (listed.code !== GIT_OUTPUT_LIMIT_CODE || listed.stdoutSoFar === undefined) return null;
  const wholeRecordsEnd = listed.stdoutSoFar.lastIndexOf('\0') + 1;
  return { paths: namedRecords(listed.stdoutSoFar.slice(0, wholeRecordsEnd)), cut: true };
}

function namedRecords(output: string): string[] {
  return output.split('\0').filter((record) => record !== '');
}

function listFailure(listed: GitResult): string {
  if (listed.ok) return '';
  return listed.code === 'ENOENT' ? 'the worktree folder was not found' : `git ls-files failed: ${gitFailureLine(listed)}`;
}

function isOfferedPath(path: string): boolean {
  return !hasUnseenNameChars(path) && !path.includes('"') && !path.endsWith('/');
}

export type WorktreeFilesReader = (worktreeId: string) => Promise<WorktreeFiles>;

export function oneReadAtATime(read: WorktreeFilesReader): WorktreeFilesReader {
  const running = new Map<string, Promise<WorktreeFiles>>();
  return (worktreeId) => {
    const shared = running.get(worktreeId);
    if (shared) return shared;
    const started = read(worktreeId).finally(() => running.delete(worktreeId));
    running.set(worktreeId, started);
    return started;
  };
}
