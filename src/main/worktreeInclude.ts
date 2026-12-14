import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, writeFile, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { INCLUDED_PATHS_SHOWN, MAX_INCLUDED_BYTES, MAX_INCLUDED_FILES, TOO_LARGE_INCLUDED, TOO_MANY_INCLUDED, WORKTREE_INCLUDE_FILE, type IncludePlan } from '../shared/worktreeInclude.ts';
import { GIT_OUTPUT_LIMIT_CODE, isRepoFilePath, type GitRunner } from './git.ts';
import { readAtMost } from './artifactFile.ts';
import { enclosingFolders, namedRecords } from './worktreeFiles.ts';
import { gitFailureLine } from './worktreeOps.ts';

export type IncludedFiles = { kind: 'none' } | { kind: 'files'; paths: string[] } | { kind: 'refused'; reason: string };

export interface SkippedFile {
  path: string;
  reason: string;
}

export interface IncludedCopy {
  copied: string[];
  skipped: SkippedFile[];
}

export function includePlan(included: IncludedFiles): IncludePlan | null {
  if (included.kind === 'none') return null;
  if (included.kind === 'refused') return included;
  return { kind: 'copy', count: included.paths.length, paths: included.paths.slice(0, INCLUDED_PATHS_SHOWN) };
}

export async function readIncludedFiles(git: GitRunner, root: string): Promise<IncludedFiles> {
  if ((await regularFileSize(path.join(root, WORKTREE_INCLUDE_FILE))) === null) return { kind: 'none' };
  const named = await git('includedFiles', root);
  if (!named.ok) return { kind: 'refused', reason: named.code === GIT_OUTPUT_LIMIT_CODE ? TOO_MANY_INCLUDED : `Could not read what ${WORKTREE_INCLUDE_FILE} names: ${gitFailureLine(named)}` };
  const ignored = await git('ignoredFiles', root);
  if (!ignored.ok) return { kind: 'refused', reason: `Could not list the git-ignored files: ${gitFailureLine(ignored)}` };

  const ignoredEntries = new Set(namedRecords(ignored.stdout));
  const candidates = namedRecords(named.stdout).filter((file) => isIgnored(file, ignoredEntries));
  if (candidates.length > MAX_INCLUDED_FILES) return { kind: 'refused', reason: TOO_MANY_INCLUDED };
  const sizes = await Promise.all(candidates.map((file) => regularFileSize(path.join(root, file))));
  const paths = candidates.filter((_, index) => sizes[index] !== null);
  const bytes = sizes.reduce<number>((total, size) => total + (size ?? 0), 0);
  if (bytes > MAX_INCLUDED_BYTES) return { kind: 'refused', reason: TOO_LARGE_INCLUDED };
  return paths.length === 0 ? { kind: 'none' } : { kind: 'files', paths: paths.sort() };
}

export async function copyIncludedFiles(root: string, folder: string, paths: readonly string[], byteLimit: number = MAX_INCLUDED_BYTES): Promise<IncludedCopy> {
  const roots = await realRoots(root, folder);
  if (typeof roots === 'string') return { copied: [], skipped: paths.map((file) => ({ path: file, reason: roots })) };
  const copy: IncludedCopy = { copied: [], skipped: [] };
  let bytesLeft = byteLimit;
  for (const file of paths) {
    const outcome = await copyOne(roots, file, bytesLeft);
    if (typeof outcome === 'string') {
      copy.skipped.push({ path: file, reason: outcome });
      continue;
    }
    copy.copied.push(file);
    bytesLeft -= outcome;
  }
  return copy;
}

interface CopyRoots {
  source: string;
  destination: string;
}

async function realRoots(root: string, folder: string): Promise<CopyRoots | string> {
  try {
    return { source: await realpath(root), destination: await realpath(folder) };
  } catch (error) {
    return notCopied(error);
  }
}

const NOT_REGULAR = 'not a regular file';
const OVER_BYTE_LIMIT = 'larger than what is left of the copy limit';
const CHANGED_WHILE_READ = 'changed while it was read';
const SOURCE_FOLDER_REFUSALS: Record<FolderProblem, string> = { link: 'a folder on its path is a symbolic link', notFolder: NOT_REGULAR };
const DESTINATION_FOLDER_REFUSALS: Record<FolderProblem, string> = {
  link: 'a folder on its path in the new worktree is a symbolic link',
  notFolder: 'a file in the new worktree is where its folder would be',
};
const SOURCE_NOT_REGULAR_CODES: ReadonlySet<string> = new Set(['ELOOP', 'ENOENT', 'ENOTDIR']);

async function copyOne(roots: CopyRoots, file: string, bytesLeft: number): Promise<number | string> {
  if (!isCopiedPath(file)) return 'not a path inside the repository';
  const folderParts = file.split('/').slice(0, -1);
  const destination = path.join(roots.destination, file);
  try {
    const sourceProblem = await folderProblem(roots.source, folderParts);
    if (sourceProblem !== null) return SOURCE_FOLDER_REFUSALS[sourceProblem];
    const before = await folderProblem(roots.destination, folderParts);
    if (before !== null) return DESTINATION_FOLDER_REFUSALS[before];
    const read = await readRegularFile(path.join(roots.source, file), bytesLeft);
    if (typeof read === 'string') return read;
    await mkdir(path.dirname(destination), { recursive: true });
    const after = await folderProblem(roots.destination, folderParts);
    if (after !== null) return DESTINATION_FOLDER_REFUSALS[after];
    await writeFile(destination, read.content, { flag: 'wx', mode: read.mode });
    return read.content.length;
  } catch (error) {
    return errorCode(error) === 'EEXIST' ? 'the new worktree already has this file' : notCopied(error);
  }
}

function notCopied(error: unknown): string {
  return `could not be copied (${errorCode(error)})`;
}

type FolderProblem = 'link' | 'notFolder';

async function folderProblem(root: string, folderParts: readonly string[]): Promise<FolderProblem | null> {
  let current = root;
  for (const part of folderParts) {
    current = path.join(current, part);
    const stat = await lstat(current).catch(() => null);
    if (stat === null) return null;
    if (stat.isSymbolicLink()) return 'link';
    if (!stat.isDirectory()) return 'notFolder';
  }
  return null;
}

const PERMISSION_BITS = 0o777;

async function readRegularFile(file: string, maxBytes: number): Promise<{ content: Buffer; mode: number } | string> {
  const opened = await openWithoutFollowing(file);
  if (opened === null) return NOT_REGULAR;
  try {
    const stat = await opened.stat();
    if (!stat.isFile()) return NOT_REGULAR;
    if (stat.size > maxBytes) return OVER_BYTE_LIMIT;
    const content = await readAtMost(opened, stat.size + 1);
    return content.length > stat.size ? CHANGED_WHILE_READ : { content, mode: stat.mode & PERMISSION_BITS };
  } finally {
    await opened.close();
  }
}

async function openWithoutFollowing(file: string): Promise<FileHandle | null> {
  try {
    return await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (SOURCE_NOT_REGULAR_CODES.has(errorCode(error))) return null;
    throw error;
  }
}

async function regularFileSize(file: string): Promise<number | null> {
  try {
    const stat = await lstat(file);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}

const REFUSED_SEGMENTS: ReadonlySet<string> = new Set(['', '.', '..', '.git']);

function isCopiedPath(file: string): boolean {
  return isRepoFilePath(file) && !file.split('/').some((segment) => REFUSED_SEGMENTS.has(segment));
}

function isIgnored(file: string, ignoredEntries: ReadonlySet<string>): boolean {
  return ignoredEntries.has(file) || enclosingFolders(file).some((folder) => ignoredEntries.has(folder));
}

function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}
