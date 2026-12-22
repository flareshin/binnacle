import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  changeCounts,
  DIFF_FULL_LINE_CEILING,
  DIFF_LINE_CAP,
  fileGroupRank,
  listedFileKey,
  patchLineKinds,
  UNTRACKED_DIFF_MAX_BYTES,
  untrackedPatchLines,
  type DiffFile,
  type DiffMode,
  type DiffSummary,
  type FileChange,
  type FileDiff,
  type ShowInFinderResult,
  type TrackedStage,
} from '../shared/diff.ts';
import { unusableDiffBaseText, type BaseSource } from '../shared/refName.ts';
import { hasDotOrEmptyPart, readWholeText } from './artifactFile.ts';
import { GIT_OUTPUT_LIMIT_CODE, NO_SUCH_REF_EXIT, type GitResult, type GitRunner } from './git.ts';
import type { CommandRun } from './keelSetup.ts';
import type { Logger } from './log.ts';
import { openWorktreeCommand } from './openWorktree.ts';
import { DEFAULT_BRANCHES, fullBaseRef, gitFailureText, isStartableBase, readBaseBranches } from './worktreeOps.ts';

const ORIGIN_PREFIX = 'origin/';
const NOT_LISTED = 'This file is not in the last diff list; refresh the diff';
const NESTED_REPOSITORY = 'This is a folder git does not go into (a repository of its own), so it has no lines to show.';
const UNTRACKED_TOO_LARGE = `The file is larger than ${UNTRACKED_DIFF_MAX_BYTES / (1024 * 1024)} MB; binnacle shows a new file's lines up to that size.`;
export const FILE_NOT_ON_DISK = 'The file is not on disk (it was deleted), so Finder has nothing to show.';
export const FINDER_FAILED = 'macOS could not show the file in Finder';

export interface DiffTarget {
  worktreePath: string;
  projectRoot: string;
  mainBranch: string | null;
  recordedBase: string | null;
}

export type IntegrationBase = { ok: true; base: string } | { ok: false; error: string };

interface ListedDiff {
  base: string;
  files: Map<string, DiffFile>;
}

export class DiffReader {
  readonly #git: GitRunner;
  readonly #target: (worktreeId: string) => DiffTarget | null;
  readonly #listed = new Map<string, ListedDiff>();

  constructor(git: GitRunner, target: (worktreeId: string) => DiffTarget | null) {
    this.#git = git;
    this.#target = target;
  }

  async summary(worktreeId: string): Promise<DiffSummary> {
    const read = await this.#readSummary(worktreeId);
    if (read.kind === 'failed') this.#listed.delete(worktreeId);
    return read;
  }

  async #readSummary(worktreeId: string): Promise<DiffSummary> {
    const target = this.#target(worktreeId);
    if (target === null) return { kind: 'failed', base: null, error: 'Unknown worktree' };
    const resolved = await diffBase(this.#git, target);
    if (!resolved.ok) return { kind: 'failed', base: null, error: resolved.error };
    const base = resolved.base;

    const numstat = await this.#git('diffNumstat', target.worktreePath, { base });
    if (!numstat.ok) return { kind: 'failed', base, error: diffFailure(numstat) };
    const status = await this.#git('changedFiles', target.worktreePath);
    if (!status.ok) return { kind: 'failed', base, error: gitFailureText('git status failed', status) };

    const stages = statusStages(status.stdout);
    const deletions = deletedPaths(status.stdout);
    const tracked = parseNumstatZ(numstat.stdout).map((entry) => ({ ...entry, stage: stages.get(entry.path) ?? ('committed' as const), deletion: deletions.has(entry.path) }));
    const entries = [...tracked, ...untrackedPaths(status.stdout).map(untrackedEntry)];
    const files = inListOrder(await Promise.all(entries.map((entry) => withBodyStamp(target.worktreePath, entry))));
    this.#listed.set(worktreeId, { base, files: new Map(files.map((file) => [listedFileKey(file), file])) });
    const added = files.reduce((sum, file) => sum + file.added, 0);
    const deleted = files.reduce((sum, file) => sum + file.deleted, 0);
    return { kind: 'read', base, files, added, deleted };
  }

  async file(worktreeId: string, path: string, change: FileChange, full: boolean): Promise<FileDiff> {
    const listed = this.#listed.get(worktreeId);
    const file = listed?.files.get(listedFileKey({ path, change }));
    const target = this.#target(worktreeId);
    if (!listed || !file || target === null) return { kind: 'failed', path, error: NOT_LISTED };
    if (file.change === 'untracked') return untrackedDiff(target.worktreePath, path, full);
    if (file.binary) return { kind: 'binary', path };

    const patch = await this.#git('diffFile', target.worktreePath, { base: listed.base, file: path });
    if (!patch.ok) return { kind: 'failed', path, error: diffFailure(patch) };
    return cappedDiff(path, patchLines(patch.stdout), full);
  }

  listedFilePath(worktreeId: string, path: string): string | null {
    const target = this.#target(worktreeId);
    const listedFiles = [...(this.#listed.get(worktreeId)?.files.values() ?? [])];
    if (target === null || !listedFiles.some((file) => file.path === path) || hasDotOrEmptyPart(path)) return null;
    return join(target.worktreePath, path);
  }
}

export interface FinderReveal {
  open: (argv: readonly string[]) => Promise<CommandRun>;
  log: Logger;
}

export async function showDiffFileInFinder(reader: Pick<DiffReader, 'listedFilePath'>, reveal: FinderReveal, worktreeId: string, path: string): Promise<ShowInFinderResult> {
  const file = reader.listedFilePath(worktreeId, path);
  const command = file === null ? null : openWorktreeCommand('finder', file);
  if (file === null || command === null) return { ok: false, error: NOT_LISTED };
  if (!(await isOnDisk(file))) return { ok: false, error: FILE_NOT_ON_DISK };
  const run = await reveal.open(command);
  reveal.log('diff.shown_in_finder', { worktreeId, exitCode: run.exitCode, failure: run.failure ?? null });
  return run.exitCode === 0 ? { ok: true } : { ok: false, error: FINDER_FAILED };
}

async function isOnDisk(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return false;
    throw error;
  }
}

async function untrackedDiff(worktreePath: string, path: string, full: boolean): Promise<FileDiff> {
  if (path.endsWith('/')) return { kind: 'refused', path, reason: NESTED_REPOSITORY };
  const read = await readWholeText(worktreePath, path, { maxBytes: UNTRACKED_DIFF_MAX_BYTES, tooLarge: UNTRACKED_TOO_LARGE });
  if (read.kind === 'refused') return { kind: 'refused', path, reason: read.reason };
  if (read.kind === 'failed') return { kind: 'failed', path, error: read.error };
  return cappedDiff(path, untrackedPatchLines(read.text), full);
}

function cappedDiff(path: string, lines: string[], full: boolean): FileDiff {
  const cap = full ? DIFF_FULL_LINE_CEILING : DIFF_LINE_CAP;
  if (lines.length <= cap) return { kind: 'lines', path, lines, totalLines: lines.length, limit: null, notShown: { added: 0, deleted: 0 } };
  const notShown = changeCounts(patchLineKinds(lines).slice(cap));
  return { kind: 'lines', path, lines: lines.slice(0, cap), totalLines: lines.length, limit: full ? 'ceiling' : 'preview', notShown };
}

async function diffBase(git: GitRunner, target: DiffTarget): Promise<IntegrationBase> {
  const recorded = target.recordedBase;
  if (recorded === null || (await isDeletedBase(git, target.worktreePath, recorded))) return integrationBase(git, target.projectRoot, target.mainBranch);
  return { ok: true, base: recorded };
}

async function isDeletedBase(git: GitRunner, worktreePath: string, base: string): Promise<boolean> {
  const found = await git('baseExists', worktreePath, { base });
  return !found.ok && found.code === NO_SUCH_REF_EXIT;
}

export async function integrationBase(git: GitRunner, projectRoot: string, mainBranch: string | null): Promise<IntegrationBase> {
  const listed = await readBaseBranches(git, projectRoot);
  if (!listed.ok) return listed;
  if (listed.source === 'remote') return originBase(git, projectRoot, listed.bases);
  const local = [...DEFAULT_BRANCHES, ...(mainBranch === null ? [] : [mainBranch])].find((name) => listed.bases.includes(name));
  return local ? chosenBase('local', local) : { ok: false, error: 'No local default branch (main or master) to diff against' };
}

function chosenBase(source: BaseSource, name: string): IntegrationBase {
  if (!isStartableBase(source, name)) return { ok: false, error: unusableDiffBaseText(name, source) };
  return { ok: true, base: fullBaseRef(source, name) };
}

async function originBase(git: GitRunner, projectRoot: string, remoteBases: readonly string[]): Promise<IntegrationBase> {
  const originBranches = remoteBases.filter((name) => name.startsWith(ORIGIN_PREFIX) && name !== `${ORIGIN_PREFIX}HEAD`);
  const head = await git('originHead', projectRoot);
  const named = head.ok ? head.stdout.trim() : '';
  if (originBranches.includes(named)) return chosenBase('remote', named);
  const fallback = DEFAULT_BRANCHES.map((name) => `${ORIGIN_PREFIX}${name}`).find((name) => originBranches.includes(name));
  if (fallback) return chosenBase('remote', fallback);
  return { ok: false, error: 'origin/HEAD is not set and origin has no main or master branch' };
}

type ListedEntry = Omit<DiffFile, 'bodyStamp'>;
type NumstatEntry = Omit<ListedEntry, 'stage' | 'deletion'>;

export function parseNumstatZ(stdout: string): NumstatEntry[] {
  const fields = stdout.split('\0');
  const modes = new Map<string, DiffMode>();
  let index = 0;
  while (fields[index]?.startsWith(':')) {
    const header = fields[index++]!;
    const path = fields[index++];
    const match = /^:(\d{6}) (\d{6}) /.exec(header);
    if (!match || !path) continue;
    const mode = diffMode(match[1]!, match[2]!);
    if (mode) modes.set(path, mode);
  }

  const entries: NumstatEntry[] = [];
  for (; index < fields.length; index++) {
    const match = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(fields[index]!);
    if (!match) continue;
    const path = match[3]!;
    const binary = match[1] === '-' && match[2] === '-';
    const mode = modes.get(path);
    entries.push({ path, change: 'diffed', added: binary ? 0 : Number(match[1]), deleted: binary ? 0 : Number(match[2]), binary, ...(mode && { mode }) });
  }
  return entries;
}

function diffMode(before: string, after: string): DiffMode | undefined {
  if (after === '120000') return 'symlink';
  if (before === '120000') return after === '000000' ? 'symlink' : 'was-symlink';
  if (before === '100644' && after === '100755') return 'executable-added';
  if (before === '100755' && after === '100644') return 'executable-removed';
  return undefined;
}

interface StatusRecord {
  code: string;
  path: string;
  source: string | null;
}

const UNTRACKED_CODE = '??';
const UNMERGED_CODES: ReadonlySet<string> = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
const UNCHANGED_COLUMN = ' ';
const DELETED_CODE = 'D';
const RENAMED_CODE = 'R';

export function untrackedPaths(porcelainZ: string): string[] {
  return statusRecords(porcelainZ)
    .filter((record) => record.code === UNTRACKED_CODE)
    .map((record) => record.path);
}

export function statusStages(porcelainZ: string): Map<string, TrackedStage> {
  const stages = new Map<string, TrackedStage>();
  for (const record of statusRecords(porcelainZ)) {
    if (record.code === UNTRACKED_CODE) continue;
    stages.set(record.path, stageOfCode(record.code));
    const oldName = renamedFrom(record);
    if (oldName !== null) stages.set(oldName, record.code.startsWith(RENAMED_CODE) ? 'staged' : 'unstaged');
  }
  return stages;
}

export function deletedPaths(porcelainZ: string): Set<string> {
  const deleted = new Set<string>();
  for (const record of statusRecords(porcelainZ)) {
    if (UNMERGED_CODES.has(record.code)) continue;
    if (record.code.includes(DELETED_CODE)) deleted.add(record.path);
    const oldName = renamedFrom(record);
    if (oldName !== null) deleted.add(oldName);
  }
  return deleted;
}

function renamedFrom(record: StatusRecord): string | null {
  return record.code.includes(RENAMED_CODE) ? record.source : null;
}

function stageOfCode(code: string): TrackedStage {
  if (UNMERGED_CODES.has(code)) return 'conflicted';
  const staged = code[0] !== UNCHANGED_COLUMN;
  const unstaged = code[1] !== UNCHANGED_COLUMN;
  if (staged && unstaged) return 'partly-staged';
  return staged ? 'staged' : 'unstaged';
}

function statusRecords(porcelainZ: string): StatusRecord[] {
  const fields = porcelainZ.split('\0').filter((field) => field.length > 0);
  const records: StatusRecord[] = [];
  for (let index = 0; index < fields.length; index++) {
    const code = fields[index]!.slice(0, 2);
    const movedOrCopied = code.includes('R') || code.includes('C');
    records.push({ code, path: fields[index]!.slice(3), source: movedOrCopied ? (fields[index + 1] ?? null) : null });
    if (movedOrCopied) index++;
  }
  return records;
}

function untrackedEntry(path: string): ListedEntry {
  return { path, change: 'untracked', stage: 'untracked', deletion: false, added: 0, deleted: 0, binary: false };
}

export const UNSTAMPED_PATH = 'no stat: path not inside the worktree';

export async function withBodyStamp(worktreePath: string, entry: ListedEntry): Promise<DiffFile> {
  if (hasDotOrEmptyPart(entry.path)) return { ...entry, bodyStamp: UNSTAMPED_PATH };
  try {
    const stats = await lstat(join(worktreePath, entry.path), { bigint: true });
    const link = entry.change === 'untracked' && stats.isSymbolicLink();
    return { ...entry, ...(link && { mode: 'symlink' }), bodyStamp: `${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}` };
  } catch (error) {
    if (error instanceof Error && 'code' in error) return { ...entry, bodyStamp: `no stat: ${String(error.code)}` };
    throw error;
  }
}

function inListOrder(files: DiffFile[]): DiffFile[] {
  return files.toSorted((left, right) => fileGroupRank(left.stage) - fileGroupRank(right.stage) || compareNaturally(left.path, right.path));
}

const DIGIT_RUN = /(\d+)/;

export function compareNaturally(left: string, right: string): number {
  const leftParts = left.split(DIGIT_RUN);
  const rightParts = right.split(DIGIT_RUN);
  const shared = Math.min(leftParts.length, rightParts.length);
  for (let index = 0; index < shared; index++) {
    const isDigitRun = index % 2 === 1;
    const order = isDigitRun ? compareDigitRuns(leftParts[index]!, rightParts[index]!) : compareCodeUnits(leftParts[index]!, rightParts[index]!);
    if (order !== 0) return order;
  }
  return leftParts.length - rightParts.length || compareCodeUnits(left, right);
}

function compareDigitRuns(left: string, right: string): number {
  const leftValue = left.replace(/^0+/, '');
  const rightValue = right.replace(/^0+/, '');
  return leftValue.length - rightValue.length || compareCodeUnits(leftValue, rightValue);
}

function compareCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function patchLines(stdout: string): string[] {
  const lines = stdout.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function diffFailure(result: Extract<GitResult, { ok: false }>): string {
  if (result.code === GIT_OUTPUT_LIMIT_CODE) return 'The diff is larger than the 8 MB git output limit';
  return gitFailureText('git diff failed', result);
}
