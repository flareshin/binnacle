import { execFile } from 'node:child_process';
import type { SpawnEnv } from './spawnEnv.ts';

export const GIT_BINARY = '/usr/bin/git';
export const GIT_GLOBAL_ARGS = ['-c', 'core.fsmonitor=false'] as const;
export const ALLOWED_GIT_SUBCOMMANDS = ['worktree', 'status', 'diff', 'log', 'fetch', 'rev-parse'] as const;

export const GIT_COMMAND_TABLE = {
  worktreeList: ['worktree', 'list', '--porcelain'],
  showToplevel: ['rev-parse', '--show-toplevel'],
} as const satisfies Record<string, readonly [(typeof ALLOWED_GIT_SUBCOMMANDS)[number], ...string[]]>;

export type GitCommandName = keyof typeof GIT_COMMAND_TABLE;

export function gitArgv(name: GitCommandName): string[] {
  if (!Object.hasOwn(GIT_COMMAND_TABLE, name)) throw new Error(`git command not in table: ${String(name)}`);
  return [...GIT_GLOBAL_ARGS, ...GIT_COMMAND_TABLE[name]];
}

export type GitResult = { ok: true; stdout: string } | { ok: false; code: number | string | null; stderr: string };

export function runGit(name: GitCommandName, cwd: string, env: SpawnEnv): Promise<GitResult> {
  const argv = gitArgv(name);
  return new Promise((resolve) => {
    execFile(GIT_BINARY, argv, { cwd, env, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) resolve({ ok: false, code: error.code ?? null, stderr: String(stderr) });
      else resolve({ ok: true, stdout: String(stdout) });
    });
  });
}
