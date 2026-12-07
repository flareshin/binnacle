import { hasUnshownChars } from '../shared/singleLine.ts';
import { MAX_WORKTREE_FILES, type WorktreeFiles } from '../shared/worktreeFiles.ts';
import { GIT_OUTPUT_LIMIT_CODE, type GitResult, type GitRunner } from './git.ts';
import { gitFailureLine } from './worktreeOps.ts';

export async function readWorktreeFiles(git: GitRunner, worktreePath: string | null): Promise<WorktreeFiles> {
  if (worktreePath === null) return { kind: 'failed', error: 'Unknown worktree' };
  const listed = await git('listedFiles', worktreePath);
  const output = listedOutput(listed);
  if (output === null) return { kind: 'failed', error: listFailure(listed) };
  const records = output.text.split('\0');
  if (output.cutMidRecord) records.pop();
  const named = records.filter((record) => record !== '');
  const overCap = named.length > MAX_WORKTREE_FILES;
  const files = (overCap ? named.slice(-MAX_WORKTREE_FILES) : named).filter(isOfferedPath).sort();
  return { kind: 'read', files, truncated: overCap || output.cutMidRecord };
}

function listedOutput(listed: GitResult): { text: string; cutMidRecord: boolean } | null {
  if (listed.ok) return { text: listed.stdout, cutMidRecord: false };
  if (listed.code === GIT_OUTPUT_LIMIT_CODE && listed.stdoutSoFar !== undefined) return { text: listed.stdoutSoFar, cutMidRecord: true };
  return null;
}

function listFailure(listed: GitResult): string {
  if (listed.ok) return '';
  return listed.code === 'ENOENT' ? 'the worktree folder was not found' : `git ls-files failed: ${gitFailureLine(listed)}`;
}

function isOfferedPath(path: string): boolean {
  return !hasUnshownChars(path) && !path.includes('"') && !path.endsWith('/');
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
