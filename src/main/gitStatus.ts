import type { GitCommit, GitReading } from '../shared/gate.ts';
import { isFolderGone, type GitResult, type GitRunner } from './git.ts';
import { singleLine } from '../shared/singleLine.ts';

export const RECENT_COMMIT_COUNT = 5;
export const MAX_COMMIT_SUBJECT_CHARS = 120;
const FIELD_SEPARATOR = '\u001f';
const DETACHED_HEAD = '(detached)';
const UNSTAGED_COLUMN = 1;

export async function readGitStatus(git: GitRunner, worktreePath: string): Promise<GitReading> {
  const status = await git('branchStatus', worktreePath);
  if (!status.ok) return { kind: 'unknown', detail: statusFailure(status) };
  const commits = await git('recentCommits', worktreePath);
  return { kind: 'read', ...branchStatus(status.stdout), commits: commits.ok ? recentCommits(commits.stdout) : [] };
}

function statusFailure(status: Extract<GitResult, { ok: false }>): string {
  if (isFolderGone(status)) return status.stderr;
  return status.code === null ? 'git status timed out or was stopped' : `git status failed (${String(status.code)})`;
}

type BranchStatus = Omit<Extract<GitReading, { kind: 'read' }>, 'kind' | 'commits'>;

export function branchStatus(porcelain: string): BranchStatus {
  const status: BranchStatus = { branch: null, upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
  const records = porcelain.split('\0');
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!;
    const [kind, value = '', ...rest] = record.split(' ');
    if (kind === '#') readHeader(status, value, rest);
    else if (kind === '?') status.untracked += 1;
    else if (kind === 'u') status.conflicted += 1;
    else if (kind === '1' || kind === '2') {
      if (value[0] !== '.') status.staged += 1;
      if (value[UNSTAGED_COLUMN] !== '.') status.unstaged += 1;
      if (kind === '2') index += 1;
    }
  }
  return status;
}

function readHeader(status: BranchStatus, name: string, values: string[]): void {
  if (name === 'branch.head') status.branch = values[0] === DETACHED_HEAD ? null : (singleLine(values.join(' ')) || null);
  else if (name === 'branch.upstream') status.upstream = singleLine(values.join(' ')) || null;
  else if (name === 'branch.ab') {
    status.ahead = countAfter('+', values[0]);
    status.behind = countAfter('-', values[1]);
  }
}

function countAfter(sign: string, value: string | undefined): number | null {
  if (!value?.startsWith(sign)) return null;
  const count = Number(value.slice(1));
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export function recentCommits(log: string): GitCommit[] {
  return log
    .split('\0')
    .flatMap((record): GitCommit[] => {
      const fields = record.split(FIELD_SEPARATOR);
      const hash = fields[0];
      const committedAt = fields.at(-1);
      if (fields.length < 3 || !hash || !committedAt) return [];
      const subject = singleLine(fields.slice(1, -1).join(' '));
      return [{ hash, subject: subject.length > MAX_COMMIT_SUBJECT_CHARS ? `${subject.slice(0, MAX_COMMIT_SUBJECT_CHARS)}…` : subject, committedAt }];
    })
    .slice(0, RECENT_COMMIT_COUNT);
}
