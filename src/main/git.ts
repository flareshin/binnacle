import { execFile, type ExecFileException } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';
import { isBaseRefName, isBranchName, isPublishableBranchName } from '../shared/refName.ts';
import { FOLDER_GONE_TEXT } from '../shared/worktreeFolder.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const GIT_BINARY = '/usr/bin/git';
export const GIT_GLOBAL_ARGS = ['-c', 'core.fsmonitor=false'] as const;
export const ALLOWED_GIT_SUBCOMMANDS = ['worktree', 'status', 'diff', 'log', 'fetch', 'rev-parse', 'remote', 'ls-remote', 'merge-base', 'ls-files', 'config', 'push'] as const;

export const GIT_HARDENING_CONFIG = [
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.sshCommand=/usr/bin/ssh',
  '-c', 'core.pager=cat',
  '-c', 'core.askPass=',
  '-c', 'diff.external=',
  '-c', 'protocol.file.allow=user',
  '-c', 'protocol.ext.allow=never',
  '-c', 'uploadpack.packObjectsHook=',
  '-c', 'core.alternateRefsCommand=',
] as const;

export const GIT_ENV_OVERRIDES = { GIT_PROXY_COMMAND: '', GIT_NO_LAZY_FETCH: '1' } as const;

const HOOKS_OFF = 'core.hooksPath=/dev/null';
export const PUSH_HARDENING_CONFIG = GIT_HARDENING_CONFIG.filter((token, index, tokens) => token !== HOOKS_OFF && tokens[index + 1] !== HOOKS_OFF);
export const PUSH_ENV = { GIT_TERMINAL_PROMPT: '0' } as const;

const PUSH_CONFIG_KEYS = '^(credential\\..*|http\\..*proxy.*|remote\\..*\\.proxy|core\\.gitproxy)$';
const REPO_COMMAND_KEYS = '^(filter\\..*\\.(clean|smudge|process)|remote\\..*\\.uploadpack)$';

export const GIT_COMMAND_TABLE = {
  worktreeList: ['worktree', 'list', '--porcelain'],
  showToplevel: ['rev-parse', '--show-toplevel'],
  isBareRepository: ['rev-parse', '--is-bare-repository'],
  commonGitDir: ['rev-parse', '--path-format=absolute', '--git-common-dir'],
  fetchAll: ['fetch', '--all', '--quiet', '--no-recurse-submodules'],
  remoteBranches: ['rev-parse', '--symbolic-full-name', '--remotes'],
  localBranches: ['rev-parse', '--symbolic-full-name', '--branches'],
  branchExists: ['rev-parse', '--verify', '--quiet', 'refs/heads/<branch>'],
  baseExists: ['rev-parse', '--verify', '--quiet', '<base>^{commit}'],
  changedFiles: ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=dirty'],
  worktreeAdd: ['worktree', 'add', '--no-track', '-b', '<branch>', '--', '<path>', '<base>'],
  worktreeRemove: ['worktree', 'remove', '--', '<path>'],
  goneWorktreeRemove: ['worktree', 'remove', '--', '<path>'],
  checkedOutBranch: ['rev-parse', '--abbrev-ref', '--verify', '--quiet', 'HEAD'],
  originHead: ['rev-parse', '--abbrev-ref', '--verify', '--quiet', 'refs/remotes/origin/HEAD'],
  diffNumstat: ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=dirty', '--submodule=short', '--raw', '--numstat', '-z', '--merge-base', '<base>', '--'],
  diffFile: ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=dirty', '--submodule=short', '--merge-base', '<base>', '--', '<file>'],
  originUrl: ['remote', 'get-url', 'origin'],
  headCommit: ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
  originHeadCommit: ['ls-remote', '--exit-code', 'origin', 'HEAD'],
  commitPresent: ['rev-parse', '--verify', '--quiet', '<commit>^{commit}'],
  headContains: ['merge-base', '--is-ancestor', '<commit>', 'HEAD'],
  baseContains: ['merge-base', '--is-ancestor', '<commit>', '<base>'],
  branchStatus: ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignore-submodules=dirty'],
  recentCommits: ['log', '--no-ext-diff', '--no-textconv', '--no-color', '--no-show-signature', '-n', '5', '-z', '--format=%h%x1f%s%x1f%cI'],
  trackedFiles: ['ls-files', '-z', '--cached', '--deduplicate'],
  trackedModes: ['ls-files', '-z', '--format=%(objectmode) %(path)'],
  untrackedFiles: ['ls-files', '-z', '--others', '--exclude-standard'],
  ignoredFiles: ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'],
  includedFiles: ['ls-files', '-z', '--others', '--ignored', '--exclude-from=.worktreeinclude'],
  originPushUrl: ['remote', 'get-url', '--push', '--all', 'origin'],
  pushCommit: ['push', '--porcelain', '--no-recurse-submodules', '--', 'origin', '<commit>:refs/heads/<publishedBranch>'],
  originBranchTip: ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/<publishedBranch>^{commit}'],
  branchCommits: ['log', '--no-ext-diff', '--no-textconv', '--no-color', '--no-show-signature', '-n', '200', '-z', '--format=%s', '--end-of-options', '<base>..<commit>'],
  pushConfigKeys: ['config', '--show-scope', '--name-only', '-z', '--get-regexp', PUSH_CONFIG_KEYS],
  repoCommandKeys: ['config', '--show-scope', '--name-only', '-z', '--get-regexp', REPO_COMMAND_KEYS],
} as const satisfies Record<string, readonly [(typeof ALLOWED_GIT_SUBCOMMANDS)[number], ...string[]]>;

export type GitCommandName = keyof typeof GIT_COMMAND_TABLE;

const NETWORK_CONFIG = ['-c', 'credential.helper='] as const;

export const GIT_COMMAND_CONFIG = {
  fetchAll: NETWORK_CONFIG,
  worktreeAdd: NETWORK_CONFIG,
  originHeadCommit: NETWORK_CONFIG,
  diffNumstat: ['--no-optional-locks'],
  diffFile: ['--no-optional-locks', '--literal-pathspecs'],
  changedFiles: ['--no-optional-locks'],
  branchStatus: ['--no-optional-locks'],
  trackedFiles: ['--no-optional-locks'],
  trackedModes: ['--no-optional-locks'],
  untrackedFiles: ['--no-optional-locks'],
  ignoredFiles: ['--no-optional-locks'],
  includedFiles: ['--no-optional-locks'],
  pushCommit: ['-c', 'remote.origin.receivepack=git-receive-pack', '-c', 'push.followTags=false', '-c', 'push.pushOption='],
} as const satisfies Partial<Record<GitCommandName, readonly string[]>>;

const REQUIRED_FLAGS: Partial<Record<string, readonly string[]>> = {
  diff: ['--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--submodule=short'],
  log: ['--no-ext-diff', '--no-textconv'],
  status: ['--ignore-submodules=dirty'],
  fetch: ['--no-recurse-submodules'],
  push: ['--porcelain', '--no-recurse-submodules'],
};

export function missingRequiredFlags(argv: readonly string[]): string[] {
  const required = REQUIRED_FLAGS[argv[0] ?? ''] ?? [];
  return required.filter((flag) => !argv.includes(flag));
}

export interface GitParams {
  branch?: string;
  publishedBranch?: string;
  path?: string;
  base?: string;
  file?: string;
  commit?: string;
}

type ParamName = keyof GitParams;

const PLACEHOLDER = /<(branch|publishedBranch|path|base|file|commit)>/g;
const MAX_FILE_PATH_LENGTH = 4096;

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
  publishedBranch: (value) => isPublishableBranchName(value),
  path: (value) => isWorktreeFolder(value),
  base: (value) => isBaseRefName(value),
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

export function isWorktreeFolder(value: string): boolean {
  return path.isAbsolute(value) && path.normalize(value) === value && !value.includes('\0') && value !== '/' && !value.endsWith('/');
}

export const GIT_OUTPUT_LIMIT_CODE = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';

export type GitResult = { ok: true; stdout: string } | { ok: false; code: number | string | null; stderr: string; stdoutSoFar?: string; stoppedAfterMs?: number };

export type GitRunner = (name: GitCommandName, cwd: string, params?: GitParams) => Promise<GitResult>;

const REPO_CONFIG_READERS: ReadonlySet<GitCommandName> = new Set(['changedFiles', 'branchStatus', 'diffNumstat', 'diffFile', 'fetchAll', 'originHeadCommit', 'worktreeRemove', 'goneWorktreeRemove']);
const LAZY_FETCHERS: ReadonlySet<GitCommandName> = new Set(['worktreeAdd']);
const UPLOAD_PACK_USERS: ReadonlySet<GitCommandName> = new Set(['fetchAll', 'originHeadCommit', ...LAZY_FETCHERS]);
const LAZY_FETCH_ALLOWED = { GIT_NO_LAZY_FETCH: '0' } as const;
const TRUSTED_CONFIG_SCOPES: ReadonlySet<string> = new Set(['system', 'global']);
const REPO_CONFIG_SCOPES: ReadonlySet<string> = new Set(['local', 'worktree']);
const FILTER_COMMAND_KEY = /^filter\.(.*)\.(?:clean|smudge|process)$/s;
const UPLOAD_PACK_KEY = /^remote\..*\.uploadpack$/s;
const FILTER_DRIVER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const CONFIG_NO_MATCH_EXIT = 1;
export const NO_SUCH_REF_EXIT = 1;
const ODD_FILTER_NAME = 'git refused: the repo config names a filter driver whose name binnacle cannot override safely';
const UPLOAD_PACK_SET = 'git refused: the repo config sets remote.<name>.uploadpack, a command git would run to fetch';

export function hardenedGitArgv(argv: readonly string[], repoOverrides: readonly string[] = []): string[] {
  return [...GIT_HARDENING_CONFIG, ...repoOverrides, ...argv];
}

export interface RepoCommandKeys {
  filterDrivers: string[];
  uploadPackSet: boolean;
}

export function repoCommandKeys(scopedKeys: string): RepoCommandKeys {
  const fields = scopedKeys.split('\0');
  const drivers = new Set<string>();
  let uploadPackSet = false;
  for (let index = 0; index + 1 < fields.length; index += 2) {
    if (TRUSTED_CONFIG_SCOPES.has(fields[index]!)) continue;
    const key = fields[index + 1]!;
    const driver = FILTER_COMMAND_KEY.exec(key)?.[1];
    if (driver !== undefined && !FILTER_DRIVER_NAME.test(driver)) throw new Error(ODD_FILTER_NAME);
    if (driver !== undefined) drivers.add(driver);
    if (UPLOAD_PACK_KEY.test(key)) uploadPackSet = true;
  }
  return { filterDrivers: [...drivers], uploadPackSet };
}

export function repoScopedKeys(scopedKeys: string): string[] {
  const fields = scopedKeys.split('\0');
  const keys: string[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    if (REPO_CONFIG_SCOPES.has(fields[index]!)) keys.push(fields[index + 1]!);
  }
  return keys;
}

export function filterDriverOverrides(drivers: readonly string[]): string[] {
  return drivers.flatMap((name) => ['-c', `filter.${name}.clean=`, '-c', `filter.${name}.smudge=`, '-c', `filter.${name}.process=`, '-c', `filter.${name}.required=false`]);
}

type RepoOverrides = { ok: true; args: string[] } | { ok: false; failure: GitResult };

function configListingFolder(name: GitCommandName, cwd: string, params: GitParams): string {
  if (name === 'worktreeRemove' && params.path !== undefined) return params.path;
  return cwd;
}

async function readRepoOverrides(name: GitCommandName, cwd: string, env: SpawnEnv): Promise<RepoOverrides> {
  const listed = await execGit(hardenedGitArgv(gitArgv('repoCommandKeys')), cwd, env);
  if (!listed.ok && listed.code !== CONFIG_NO_MATCH_EXIT) return { ok: false, failure: listed };
  let keys: RepoCommandKeys;
  try {
    keys = repoCommandKeys(listed.ok ? listed.stdout : '');
  } catch (error) {
    return { ok: false, failure: refusal(error) };
  }
  if (keys.uploadPackSet && UPLOAD_PACK_USERS.has(name)) return { ok: false, failure: refusal(new Error(UPLOAD_PACK_SET)) };
  return { ok: true, args: REPO_CONFIG_READERS.has(name) ? filterDriverOverrides(keys.filterDrivers) : [] };
}

function refusal(error: unknown): GitResult {
  return { ok: false, code: 'refused', stderr: error instanceof Error ? error.message : String(error) };
}

export const FOLDER_GONE_CODE = 'folder_gone';

export function isFolderGone(result: GitResult): boolean {
  return !result.ok && result.code === FOLDER_GONE_CODE;
}

export async function runGit(name: GitCommandName, cwd: string, env: SpawnEnv, params: GitParams = {}, launch: GitLauncher = execGit): Promise<GitResult> {
  const result = await runInFolder(name, cwd, env, params, launch);
  if (result.ok || folderPresence(cwd) !== 'gone') return result;
  return { ok: false, code: FOLDER_GONE_CODE, stderr: FOLDER_GONE_TEXT };
}

export type FolderPresence = 'folder' | 'gone' | 'unreadable';

export function folderPresence(folder: string): FolderPresence {
  let stat;
  try {
    stat = statSync(folder, { throwIfNoEntry: false });
  } catch {
    return 'unreadable';
  }
  if (stat === undefined) return 'gone';
  return stat.isDirectory() ? 'folder' : 'unreadable';
}

async function runInFolder(name: GitCommandName, cwd: string, env: SpawnEnv, params: GitParams, launch: GitLauncher): Promise<GitResult> {
  let argv: string[];
  try {
    argv = gitArgv(name, params);
  } catch (error) {
    return refusal(error);
  }
  const listsRepoConfig = REPO_CONFIG_READERS.has(name) || LAZY_FETCHERS.has(name);
  const overrides: RepoOverrides = listsRepoConfig ? await readRepoOverrides(name, configListingFolder(name, cwd, params), env) : { ok: true, args: [] };
  if (!overrides.ok) return overrides.failure;
  if (name === 'pushCommit') return execGit([...PUSH_HARDENING_CONFIG, ...argv], cwd, { ...env, ...PUSH_ENV });
  return launch(hardenedGitArgv(argv, overrides.args), cwd, env, LAZY_FETCHERS.has(name) ? LAZY_FETCH_ALLOWED : {}, gitTimeLimitMs(name));
}

const GIT_TIME_LIMIT_MS = 60_000;
const CHECKOUT_TIME_LIMIT_MS = 10 * 60_000;

export function gitTimeLimitMs(name: GitCommandName): number {
  return name === 'worktreeAdd' ? CHECKOUT_TIME_LIMIT_MS : GIT_TIME_LIMIT_MS;
}

export function gitFailure(error: ExecFileException, stdout: string, stderr: string, timeLimitMs: number): GitResult {
  const stoppedByTimeLimit = error.killed === true && error.code !== GIT_OUTPUT_LIMIT_CODE;
  return { ok: false, code: error.code ?? null, stderr, stdoutSoFar: stdout, ...(stoppedByTimeLimit && { stoppedAfterMs: timeLimitMs }) };
}

type AllowedGitEnv = Partial<typeof GIT_ENV_OVERRIDES> | typeof LAZY_FETCH_ALLOWED;
export type GitLauncher = (argv: readonly string[], cwd: string, env: SpawnEnv, allowed: AllowedGitEnv, timeLimitMs: number) => Promise<GitResult>;

function execGit(argv: readonly string[], cwd: string, env: SpawnEnv, allowed: AllowedGitEnv = {}, timeLimitMs = GIT_TIME_LIMIT_MS): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(GIT_BINARY, argv, { cwd, env: { ...env, ...GIT_ENV_OVERRIDES, ...allowed }, timeout: timeLimitMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) resolve(gitFailure(error, String(stdout), String(stderr), timeLimitMs));
      else resolve({ ok: true, stdout: String(stdout) });
    });
  });
}

export function gitRunnerFor(env: SpawnEnv): GitRunner {
  return (name, cwd, params) => runGit(name, cwd, env, params);
}
