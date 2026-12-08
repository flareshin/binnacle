import { execFile } from 'node:child_process';
import path from 'node:path';
import type { SpawnEnv } from './spawnEnv.ts';

export const GIT_BINARY = '/usr/bin/git';
export const GIT_GLOBAL_ARGS = ['-c', 'core.fsmonitor=false'] as const;
export const ALLOWED_GIT_SUBCOMMANDS = ['worktree', 'status', 'diff', 'log', 'fetch', 'rev-parse', 'remote', 'ls-remote', 'merge-base', 'ls-files'] as const;

export const GIT_COMMAND_TABLE = {
  worktreeList: ['worktree', 'list', '--porcelain'],
  showToplevel: ['rev-parse', '--show-toplevel'],
  fetchAll: ['fetch', '--all', '--quiet'],
  remoteBranches: ['rev-parse', '--symbolic-full-name', '--remotes'],
  localBranches: ['rev-parse', '--symbolic-full-name', '--branches'],
  branchExists: ['rev-parse', '--verify', '--quiet', 'refs/heads/<branch>'],
  changedFiles: ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
  worktreeAdd: ['worktree', 'add', '-b', '<branch>', '--', '<path>', '<base>'],
  worktreeRemove: ['worktree', 'remove', '--', '<path>'],
  originHead: ['rev-parse', '--abbrev-ref', '--verify', '--quiet', 'refs/remotes/origin/HEAD'],
  diffNumstat: ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--numstat', '-z', '--merge-base', '<base>', '--'],
  diffFile: ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--merge-base', '<base>', '--', '<file>'],
  originUrl: ['remote', 'get-url', 'origin'],
  headCommit: ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
  originHeadCommit: ['ls-remote', '--exit-code', 'origin', 'HEAD'],
  commitPresent: ['rev-parse', '--verify', '--quiet', '<commit>^{commit}'],
  headContains: ['merge-base', '--is-ancestor', '<commit>', 'HEAD'],
  branchStatus: ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'],
  recentCommits: ['log', '--no-ext-diff', '--no-textconv', '--no-color', '--no-show-signature', '-n', '5', '-z', '--format=%h%x1f%s%x1f%cI'],
  trackedFiles: ['ls-files', '-z', '--cached', '--deduplicate'],
  untrackedFiles: ['ls-files', '-z', '--others', '--exclude-standard'],
} as const satisfies Record<string, readonly [(typeof ALLOWED_GIT_SUBCOMMANDS)[number], ...string[]]>;

export type GitCommandName = keyof typeof GIT_COMMAND_TABLE;

const NETWORK_CONFIG = ['-c', 'core.sshCommand=ssh', '-c', 'credential.helper=', '-c', 'protocol.ext.allow=never'] as const;

export const GIT_COMMAND_CONFIG = {
  fetchAll: NETWORK_CONFIG,
  originHeadCommit: NETWORK_CONFIG,
  diffFile: ['--literal-pathspecs'],
  changedFiles: ['--no-optional-locks'],
  branchStatus: ['--no-optional-locks'],
  trackedFiles: ['--no-optional-locks'],
  untrackedFiles: ['--no-optional-locks'],
} as const satisfies Partial<Record<GitCommandName, readonly string[]>>;

const REQUIRED_FLAGS: Partial<Record<string, readonly string[]>> = {
  diff: ['--no-ext-diff', '--no-textconv'],
  log: ['--no-ext-diff', '--no-textconv'],
};

export function missingRequiredFlags(argv: readonly string[]): string[] {
  const required = REQUIRED_FLAGS[argv[0] ?? ''] ?? [];
  return required.filter((flag) => !argv.includes(flag));
}

export interface GitParams {
  branch?: string;
  path?: string;
  base?: string;
  file?: string;
  commit?: string;
}

type ParamName = keyof GitParams;

const PLACEHOLDER = /<(branch|path|base|file|commit)>/g;
const MAX_FILE_PATH_LENGTH = 4096;
const REF_CHARACTERS = /^[A-Za-z0-9._\/-]+$/;
const MAX_REF_LENGTH = 200;

export function gitArgv(name: GitCommandName, params: GitParams = {}): string[] {
  if (!Object.hasOwn(GIT_COMMAND_TABLE, name)) throw new Error(`git command not in table: ${String(name)}`);
  const entry: readonly string[] = GIT_COMMAND_TABLE[name];
  const missing = missingRequiredFlags(entry);
  if (missing.length > 0) throw new Error(`git command ${name} lacks ${missing.join(' ')}`);
  const args = entry.map((token) => token.replace(PLACEHOLDER, (_match, param: ParamName) => checkedParam(param, params[param])));
  const config: readonly string[] = GIT_COMMAND_CONFIG[name as keyof typeof GIT_COMMAND_CONFIG] ?? [];
  return [...GIT_GLOBAL_ARGS, ...config, ...args];
}

function checkedParam(name: ParamName, value: string | undefined): string {
  if (value === undefined) throw new Error(`git parameter missing: ${name}`);
  const valid = PARAM_CHECKS[name](value);
  if (!valid) throw new Error(`git parameter refused: ${name}`);
  return value;
}

const PARAM_CHECKS: Record<ParamName, (value: string) => boolean> = {
  branch: (value) => isBranchName(value),
  path: (value) => isWorktreeFolder(value),
  base: (value) => isRefName(value),
  file: (value) => isRepoFilePath(value),
  commit: (value) => isCommitId(value),
};

const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export function isCommitId(value: string): boolean {
  return COMMIT_ID.test(value);
}

export function isRepoFilePath(value: string): boolean {
  return value.length > 0 && value.length <= MAX_FILE_PATH_LENGTH && !value.includes('\0') && !value.startsWith('/');
}

export function isBranchName(value: string): boolean {
  return isRefName(value) && !value.startsWith('refs/');
}

export function isRefName(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_REF_LENGTH &&
    REF_CHARACTERS.test(value) &&
    !value.startsWith('-') &&
    !value.startsWith('/') &&
    !value.endsWith('/') &&
    !value.endsWith('.') &&
    !value.endsWith('.lock') &&
    !value.includes('..') &&
    !value.includes('//') &&
    !value.split('/').some((part) => part.startsWith('.') || part.startsWith('-'))
  );
}

export function isWorktreeFolder(value: string): boolean {
  return path.isAbsolute(value) && path.normalize(value) === value && !value.includes('\0') && value !== '/' && !value.endsWith('/');
}

export const GIT_OUTPUT_LIMIT_CODE = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';

export type GitResult = { ok: true; stdout: string } | { ok: false; code: number | string | null; stderr: string; stdoutSoFar?: string };

export type GitRunner = (name: GitCommandName, cwd: string, params?: GitParams) => Promise<GitResult>;

export function runGit(name: GitCommandName, cwd: string, env: SpawnEnv, params: GitParams = {}): Promise<GitResult> {
  let argv: string[];
  try {
    argv = gitArgv(name, params);
  } catch (error) {
    return Promise.resolve({ ok: false, code: 'refused', stderr: error instanceof Error ? error.message : String(error) });
  }
  return new Promise((resolve) => {
    execFile(GIT_BINARY, argv, { cwd, env: { ...env }, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) resolve({ ok: false, code: error.code ?? null, stderr: String(stderr), stdoutSoFar: String(stdout) });
      else resolve({ ok: true, stdout: String(stdout) });
    });
  });
}

export function gitRunnerFor(env: SpawnEnv): GitRunner {
  return (name, cwd, params) => runGit(name, cwd, env, params);
}
