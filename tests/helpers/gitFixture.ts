import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitRunnerFor, type GitRunner } from '../../src/main/git.ts';

export interface GitSandbox {
  dir: string;
  env: Record<string, string>;
  git: GitRunner;
  fixtureGit(cwd: string, ...args: string[]): string;
  commitFile(repo: string, file: string, content: string): void;
  initRepo(name: string): string;
  cleanup(): void;
}

export function gitSandbox(): GitSandbox {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-git-')));
  const home = path.join(dir, 'home');
  mkdirSync(home);
  const env = { HOME: home, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', LANG: 'C' };
  const fixtureGit = (cwd: string, ...args: string[]) =>
    execFileSync('/usr/bin/git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'init.defaultBranch=main', ...args], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const commitFile = (repo: string, file: string, content: string) => {
    writeFileSync(path.join(repo, file), content);
    fixtureGit(repo, 'add', file);
    fixtureGit(repo, 'commit', '-q', '-m', `add ${file}`);
  };
  const initRepo = (name: string) => {
    const repo = path.join(dir, name);
    mkdirSync(repo);
    fixtureGit(repo, 'init', '-q');
    commitFile(repo, 'README.md', 'readme\n');
    return repo;
  };
  return { dir, env, git: gitRunnerFor(env), fixtureGit, commitFile, initRepo, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
