import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { BaseBranches, RemoveWorktreeResult } from '../shared/ipc.ts';
import { withUnseenEscaped } from '../shared/shownText.ts';
import { changedFilesMessage, worktreeFolder } from '../shared/worktreeFolder.ts';
import { BASE_SOURCE_PREFIXES, isBaseRefName, isBranchName, type BaseSource } from '../shared/refName.ts';
import { isFolderGone, isWorktreeFolder, type FolderPresence, type GitResult, type GitRunner } from './git.ts';
import { isRefArg } from './ipcArgs.ts';
import { parseWorktreePorcelain } from './worktrees.ts';

const ORIGIN_HEAD = 'origin/HEAD';

export const DEFAULT_BRANCHES = ['main', 'master'] as const;

export type PathExists = (file: string) => boolean;

type ListedBases = Extract<BaseBranches, { ok: true }>;
type ReadBases = Omit<ListedBases, 'notListed'> | Extract<BaseBranches, { ok: false }>;
export type FetchedBases = (ListedBases & { preferred: string | null; fetchFailed: string | null }) | Extract<BaseBranches, { ok: false }>;

export const ORIGIN_PREFIX = 'origin/';

export async function originDefaultRef(git: GitRunner, root: string): Promise<string | null> {
  const head = await git('originHead', root);
  const named = head.ok ? head.stdout.trim() : '';
  if (!named.startsWith(ORIGIN_PREFIX) || named === `${ORIGIN_PREFIX}HEAD`) return null;
  return named;
}

export async function fetchBaseBranches(git: GitRunner, root: string): Promise<FetchedBases> {
  const fetched = await git('fetchAll', root);
  const listed = await listBaseBranches(git, root);
  if (!listed.ok) return listed;
  const preferred = await preferredBase(git, root, listed);
  return { ...listed, preferred, fetchFailed: fetched.ok ? null : gitFailureLine(fetched) };
}

export async function preferredBase(git: GitRunner, root: string, listed: ListedBases): Promise<string | null> {
  const checkedOut = await git('checkedOutBranch', root);
  const checkedOutBranch = checkedOut.ok ? checkedOut.stdout.trim() : '';
  if (listed.source === 'local') return firstListed([checkedOutBranch], listed.bases);
  const originHead = await git('originHead', root);
  const candidates = [originHead.ok ? originHead.stdout.trim() : '', ...DEFAULT_BRANCHES.map((name) => `origin/${name}`), `origin/${checkedOutBranch}`];
  return firstListed(candidates.filter((candidate) => candidate !== ORIGIN_HEAD), listed.bases);
}

function firstListed(candidates: readonly string[], bases: readonly string[]): string | null {
  return candidates.find((candidate) => bases.includes(candidate)) ?? null;
}

export async function listBaseBranches(git: GitRunner, root: string): Promise<BaseBranches> {
  const read = await readBaseBranches(git, root);
  return read.ok ? startableBases(read.source, read.bases) : read;
}

export async function readBaseBranches(git: GitRunner, root: string): Promise<ReadBases> {
  const remote = await git('remoteBranches', root);
  if (!remote.ok) return { ok: false, error: gitFailureText('Git failed', remote) };
  const remoteBases = refNames(remote.stdout, BASE_SOURCE_PREFIXES.remote);
  if (remoteBases.length > 0) return { ok: true, source: 'remote', bases: remoteBases };

  const local = await git('localBranches', root);
  if (!local.ok) return { ok: false, error: gitFailureText('Git failed', local) };
  return { ok: true, source: 'local', bases: refNames(local.stdout, BASE_SOURCE_PREFIXES.local) };
}

function startableBases(source: BaseSource, names: readonly string[]): ListedBases {
  const bases = names.filter((name) => isStartableBase(source, name));
  return { ok: true, source, bases, notListed: names.length - bases.length };
}

export function isStartableBase(source: BaseSource, name: string): boolean {
  return isRefArg(name) && isBaseRefName(fullBaseRef(source, name));
}

export function fullBaseRef(source: BaseSource, base: string): string {
  return `${BASE_SOURCE_PREFIXES[source]}${base}`;
}

export type CreatedWorktree = { ok: true; path: string; baseRef: string } | { ok: false; error: string };

export interface CreateWorktreeRequest {
  root: string;
  base: string;
  branch: string;
}

export function leftBranchNote(branch: string): string {
  return `. The branch ${branch} exists now: git makes it before the checkout, and binnacle does not delete branches. If it is not one you made yourself, remove it in a terminal with "git branch -D ${branch}", or use another name`;
}

export async function createWorktree(git: GitRunner, exists: PathExists, request: CreateWorktreeRequest): Promise<CreatedWorktree> {
  const { root, base, branch } = request;
  if (!isBranchName(branch)) return { ok: false, error: 'Invalid branch name' };
  const folder = worktreeFolder(root, branch);
  if (!isWorktreeFolder(folder)) return { ok: false, error: 'Invalid folder' };

  const listed = await listBaseBranches(git, root);
  if (!listed.ok) return listed;
  if (!listed.bases.includes(base)) return { ok: false, error: 'Unknown base branch' };
  if ((await git('branchExists', root, { branch })).ok) return { ok: false, error: `Branch exists: ${branch}` };
  if (exists(folder)) return { ok: false, error: 'Folder exists' };

  const baseRef = fullBaseRef(listed.source, base);
  const added = await git('worktreeAdd', root, { branch, path: folder, base: baseRef });
  if (!added.ok) {
    const branchLeft = (await git('branchExists', root, { branch })).ok;
    return { ok: false, error: `git worktree add failed: ${gitFailureLine(added)}${branchLeft ? leftBranchNote(branch) : ''}` };
  }
  return { ok: true, path: folder, baseRef };
}

export async function countChangedFiles(git: GitRunner, worktreePath: string): Promise<number | null> {
  return (await listChangedFiles(git, worktreePath))?.length ?? null;
}

export async function listChangedFiles(git: GitRunner, worktreePath: string): Promise<string[] | null> {
  const status = await git('changedFiles', worktreePath);
  return status.ok ? parseStatusPaths(status.stdout) : null;
}

export function parseStatusEntries(porcelainZ: string): number {
  return parseStatusPaths(porcelainZ).length;
}

const STATUS_CODE_CHARS = 3;

export function parseStatusPaths(porcelainZ: string): string[] {
  const fields = porcelainZ.split('\0').filter((field) => field.length > 0);
  const paths: string[] = [];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!;
    paths.push(field.slice(STATUS_CODE_CHARS));
    const code = field.slice(0, 2);
    if (code.includes('R') || code.includes('C')) index++;
  }
  return paths;
}

export const UNREADABLE_STATUS_ERROR = 'Could not read the worktree status';

export type WorktreeFolderReading = { kind: 'gone' } | { kind: 'unreadable' } | { kind: 'read'; changed: string[] };

export async function readWorktreeFolder(git: GitRunner, presence: (folder: string) => FolderPresence, worktreePath: string): Promise<WorktreeFolderReading> {
  const found = presence(worktreePath);
  if (found === 'gone') return { kind: 'gone' };
  if (found === 'unreadable') return { kind: 'unreadable' };
  const changed = await listChangedFiles(git, worktreePath);
  return changed === null ? { kind: 'unreadable' } : { kind: 'read', changed };
}

export const LOCKED_WORKTREE_ERROR = 'This worktree is locked. Unlock it with git worktree unlock, then remove it.';

export async function lockRefusal(git: GitRunner, root: string, worktreePath: string): Promise<Extract<RemoveWorktreeResult, { ok: false }> | null> {
  const listed = await git('worktreeList', root);
  if (!listed.ok) return null;
  const locked = parseWorktreePorcelain(listed.stdout).some((entry) => entry.path === worktreePath && entry.locked);
  return locked ? { ok: false, error: LOCKED_WORKTREE_ERROR } : null;
}

const GITLINK_ENTRY = '160000 ';

export async function submoduleRefusal(git: GitRunner, root: string, worktreePath: string): Promise<Extract<RemoveWorktreeResult, { ok: false }> | null> {
  const checkedOut = hasModulesFolder(worktreePath) || (await hasNestedRepository(git, worktreePath));
  return checkedOut ? { ok: false, error: checkedOutSubmoduleError(root, worktreePath) } : null;
}

function hasModulesFolder(worktreePath: string): boolean {
  const gitDir = linkedGitDir(worktreePath);
  return gitDir !== null && existsSync(path.join(gitDir, 'modules'));
}

function linkedGitDir(worktreePath: string): string | null {
  const file = path.join(worktreePath, '.git');
  let gitFile: string;
  try {
    if (!statSync(file).isFile()) return null;
    gitFile = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const named = /^gitdir: (.+)$/m.exec(gitFile)?.[1];
  return named === undefined ? null : path.resolve(worktreePath, named);
}

async function hasNestedRepository(git: GitRunner, worktreePath: string): Promise<boolean> {
  const tracked = await git('trackedModes', worktreePath);
  if (!tracked.ok) return false;
  const gitlinks = tracked.stdout.split('\0').filter((entry) => entry.startsWith(GITLINK_ENTRY));
  return gitlinks.some((entry) => existsSync(path.join(worktreePath, entry.slice(GITLINK_ENTRY.length), '.git')));
}

function checkedOutSubmoduleError(root: string, worktreePath: string): string {
  const command = `git -C ${shellQuoted(root)} worktree remove --force ${shellQuoted(worktreePath)}`;
  return `A submodule or nested repository is checked out in this worktree, and git removes such a worktree only by force, which binnacle never uses. Removing it also deletes uncommitted files and submodule commits you have not pushed. To do that anyway, run this in a terminal: ${withUnseenEscaped(command)}`;
}

function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

export function removalRefusal(folder: WorktreeFolderReading): Extract<RemoveWorktreeResult, { ok: false }> | null {
  if (folder.kind === 'unreadable') return { ok: false, error: UNREADABLE_STATUS_ERROR };
  if (folder.kind === 'read' && folder.changed.length > 0) return { ok: false, error: changedFilesMessage(folder.changed.length), changedFiles: folder.changed.length };
  return null;
}

export async function removeWorktree(git: GitRunner, root: string, worktreePath: string, folderGone: boolean): Promise<RemoveWorktreeResult> {
  if (!folderGone) {
    const changed = await listChangedFiles(git, worktreePath);
    const refusal = removalRefusal(changed === null ? { kind: 'unreadable' } : { kind: 'read', changed });
    if (refusal !== null) return refusal;
  }
  const removed = await git(folderGone ? 'goneWorktreeRemove' : 'worktreeRemove', root, { path: worktreePath });
  if (!removed.ok) return { ok: false, error: `git worktree remove failed: ${gitFailureLine(removed)}` };
  return { ok: true };
}

function refNames(stdout: string, prefix: string): string[] {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(prefix))
    .map((line) => line.slice(prefix.length))
    .filter((name, index, names) => names.indexOf(name) === index);
}

export function gitFailureText(prefix: string, result: Extract<GitResult, { ok: false }>): string {
  return isFolderGone(result) ? result.stderr : `${prefix}: ${gitFailureLine(result)}`;
}

export function gitFailureLine(result: Extract<GitResult, { ok: false }>): string {
  if (result.stoppedAfterMs !== undefined) return `git was stopped after ${result.stoppedAfterMs / 1000} s`;
  const lines = result.stderr.split('\n').map((candidate) => candidate.trim()).filter((candidate) => candidate.length > 0);
  const line = lines.find((candidate) => candidate.startsWith('fatal:')) ?? lines[0];
  return line ?? `exit ${String(result.code)}`;
}
