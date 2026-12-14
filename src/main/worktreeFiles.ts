import { createHash } from 'node:crypto';
import { readdirSync, type Dirent } from 'node:fs';
import path from 'node:path';
import type { IgnoredFilesSeen, RemoveWorktreeResult } from '../shared/ipc.ts';
import { IGNORED_CHANGED_ERROR, IGNORED_PATHS_SHOWN } from '../shared/worktreeFolder.ts';
import { compareNaturally } from './diff.ts';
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

export type IgnoredEntries = { kind: 'read'; entries: string[]; cut: boolean } | { kind: 'failed'; error: string };

export async function readIgnoredEntries(git: GitRunner, worktreePath: string, holdsAFile: (folder: string) => boolean = folderHoldsAFile): Promise<IgnoredEntries> {
  const listed = await git('ignoredFiles', worktreePath);
  const ignored = listedPaths(listed);
  if (ignored === null) return { kind: 'failed', error: `Could not list the git-ignored files: ${listFailure(listed)}` };
  const entries = outermostEntries(ignored.paths)
    .filter((entry) => !entry.endsWith('/') || holdsAFile(path.join(worktreePath, entry)))
    .sort(compareNaturally);
  return { kind: 'read', entries, cut: ignored.cut };
}

export const EMPTY_FOLDER_SCAN_LIMIT = 200;

export function folderHoldsAFile(folder: string): boolean {
  const unread = [folder];
  for (let scanned = 0; unread.length > 0; scanned++) {
    if (scanned === EMPTY_FOLDER_SCAN_LIMIT) return true;
    const current = unread.pop()!;
    const children = childrenOf(current);
    if (children === null || children.some((child) => !child.isDirectory())) return true;
    unread.push(...children.map((child) => path.join(current, child.name)));
  }
  return false;
}

function childrenOf(folder: string): Dirent[] | null {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return null;
  }
}

export function outermostEntries(entries: readonly string[]): string[] {
  const listed = new Set(entries);
  return entries.filter((entry) => !enclosingFolders(entry).some((folder) => listed.has(folder)));
}

export function enclosingFolders(entry: string): string[] {
  const parents = entry.replace(/\/$/, '').split('/').slice(0, -1);
  return parents.map((_, depth) => `${parents.slice(0, depth + 1).join('/')}/`);
}

export function ignoredEntriesToken(entries: readonly string[]): string {
  return createHash('sha256').update(entries.join('\0'), 'utf8').digest('hex');
}

export function ignoredFilesSeen(ignored: Extract<IgnoredEntries, { kind: 'read' }>): IgnoredFilesSeen | null {
  if (ignored.entries.length === 0) return null;
  return { count: ignored.entries.length, paths: ignored.entries.slice(0, IGNORED_PATHS_SHOWN), countCut: ignored.cut, token: ignoredEntriesToken(ignored.entries) };
}

export function ignoredRefusal(ignored: IgnoredEntries, seenToken: string | null): Extract<RemoveWorktreeResult, { ok: false }> | null {
  if (ignored.kind === 'failed') return { ok: false, error: ignored.error };
  if (ignored.entries.length === 0 || ignoredEntriesToken(ignored.entries) === seenToken) return null;
  return { ok: false, error: IGNORED_CHANGED_ERROR, ignoredChanged: true };
}

function listedPaths(listed: GitResult): { paths: string[]; cut: boolean } | null {
  if (listed.ok) return { paths: namedRecords(listed.stdout), cut: false };
  if (listed.code !== GIT_OUTPUT_LIMIT_CODE || listed.stdoutSoFar === undefined) return null;
  const wholeRecordsEnd = listed.stdoutSoFar.lastIndexOf('\0') + 1;
  return { paths: namedRecords(listed.stdoutSoFar.slice(0, wholeRecordsEnd)), cut: true };
}

export function namedRecords(output: string): string[] {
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
