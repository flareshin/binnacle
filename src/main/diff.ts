import { DIFF_FULL_LINE_CEILING, DIFF_LINE_CAP, type DiffFile, type DiffSummary, type FileDiff } from '../shared/diff.ts';
import type { GitResult, GitRunner } from './git.ts';
import { fullBaseRef, gitFailureLine, listBaseBranches } from './worktreeOps.ts';

const DEFAULT_BRANCHES = ['main', 'master'] as const;
const ORIGIN_PREFIX = 'origin/';
const OUTPUT_LIMIT_CODE = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
const NOT_LISTED = 'This file is not in the last diff list; refresh the diff';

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
    this.#listed.delete(worktreeId);
    const target = this.#target(worktreeId);
    if (target === null) return { kind: 'failed', base: null, error: 'Unknown worktree' };
    const resolved = target.recordedBase === null ? await integrationBase(this.#git, target.projectRoot, target.mainBranch) : { ok: true as const, base: target.recordedBase };
    if (!resolved.ok) return { kind: 'failed', base: null, error: resolved.error };
    const base = resolved.base;

    const numstat = await this.#git('diffNumstat', target.worktreePath, { base });
    if (!numstat.ok) return { kind: 'failed', base, error: diffFailure(numstat) };
    const status = await this.#git('changedFiles', target.worktreePath);
    if (!status.ok) return { kind: 'failed', base, error: `git status failed: ${gitFailureLine(status)}` };

    const files = [...parseNumstatZ(numstat.stdout), ...untrackedPaths(status.stdout).map(untrackedFile)];
    this.#listed.set(worktreeId, { base, files: new Map(files.map((file) => [file.path, file])) });
    const added = files.reduce((sum, file) => sum + file.added, 0);
    const deleted = files.reduce((sum, file) => sum + file.deleted, 0);
    return { kind: 'read', base, files, added, deleted };
  }

  async file(worktreeId: string, path: string, full: boolean): Promise<FileDiff> {
    const listed = this.#listed.get(worktreeId);
    const file = listed?.files.get(path);
    const target = this.#target(worktreeId);
    if (!listed || !file || target === null) return { kind: 'failed', path, error: NOT_LISTED };
    if (file.change === 'untracked') return { kind: 'untracked', path };
    if (file.binary) return { kind: 'binary', path };

    const patch = await this.#git('diffFile', target.worktreePath, { base: listed.base, file: path });
    if (!patch.ok) return { kind: 'failed', path, error: diffFailure(patch) };
    const lines = patchLines(patch.stdout);
    const cap = full ? DIFF_FULL_LINE_CEILING : DIFF_LINE_CAP;
    if (lines.length <= cap) return { kind: 'lines', path, lines, totalLines: lines.length, limit: null };
    return { kind: 'lines', path, lines: lines.slice(0, cap), totalLines: lines.length, limit: full ? 'ceiling' : 'preview' };
  }
}

export async function integrationBase(git: GitRunner, projectRoot: string, mainBranch: string | null): Promise<IntegrationBase> {
  const listed = await listBaseBranches(git, projectRoot);
  if (!listed.ok) return listed;
  if (listed.source === 'remote') return originBase(git, projectRoot, listed.bases);
  const local = [...DEFAULT_BRANCHES, ...(mainBranch === null ? [] : [mainBranch])].find((name) => listed.bases.includes(name));
  return local ? { ok: true, base: fullBaseRef('local', local) } : { ok: false, error: 'No local default branch (main or master) to diff against' };
}

async function originBase(git: GitRunner, projectRoot: string, remoteBases: readonly string[]): Promise<IntegrationBase> {
  const originBranches = remoteBases.filter((name) => name.startsWith(ORIGIN_PREFIX) && name !== `${ORIGIN_PREFIX}HEAD`);
  const head = await git('originHead', projectRoot);
  const named = head.ok ? head.stdout.trim() : '';
  if (originBranches.includes(named)) return { ok: true, base: fullBaseRef('remote', named) };
  const fallback = DEFAULT_BRANCHES.map((name) => `${ORIGIN_PREFIX}${name}`).find((name) => originBranches.includes(name));
  if (fallback) return { ok: true, base: fullBaseRef('remote', fallback) };
  return { ok: false, error: 'origin/HEAD is not set and origin has no main or master branch' };
}

export function parseNumstatZ(stdout: string): DiffFile[] {
  return stdout
    .split('\0')
    .filter((entry) => entry.length > 0)
    .flatMap((entry) => {
      const match = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(entry);
      if (!match) return [];
      const binary = match[1] === '-' && match[2] === '-';
      return [{ path: match[3]!, change: 'diffed' as const, added: binary ? 0 : Number(match[1]), deleted: binary ? 0 : Number(match[2]), binary }];
    });
}

export function untrackedPaths(porcelainZ: string): string[] {
  const fields = porcelainZ.split('\0').filter((field) => field.length > 0);
  const paths: string[] = [];
  for (let index = 0; index < fields.length; index++) {
    const code = fields[index]!.slice(0, 2);
    if (code === '??') paths.push(fields[index]!.slice(3));
    if (code.includes('R') || code.includes('C')) index++;
  }
  return paths;
}

function untrackedFile(path: string): DiffFile {
  return { path, change: 'untracked', added: 0, deleted: 0, binary: false };
}

function patchLines(stdout: string): string[] {
  const lines = stdout.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function diffFailure(result: Extract<GitResult, { ok: false }>): string {
  if (result.code === OUTPUT_LIMIT_CODE) return 'The diff is larger than the 8 MB git output limit';
  return `git diff failed: ${gitFailureLine(result)}`;
}
