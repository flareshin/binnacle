import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DiffReader } from '../src/main/diff.ts';
import { GIT_ENV_OVERRIDES, gitRunnerFor } from '../src/main/git.ts';
import { readGitStatus } from '../src/main/gitStatus.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

interface PartialClone {
  box: GitSandbox;
  repo: string;
  ran(): string[];
}

function partialCloneMissingABlob(): PartialClone {
  const box = gitSandbox();
  const markers = path.join(box.dir, 'markers');
  mkdirSync(markers);
  const uploadPack = path.join(box.dir, 'upload-pack.sh');
  writeFileSync(uploadPack, `#!/bin/sh\n/usr/bin/touch '${path.join(markers, 'uploadpack-ran')}'\nexec /usr/bin/git-upload-pack "$@"\n`, { mode: 0o755 });
  const origin = box.initRepo('origin');
  box.commitFile(origin, 'big.txt', 'base content\n');
  const repo = box.initRepo('repo');
  box.fixtureGit(repo, 'config', 'remote.origin.url', origin);
  box.fixtureGit(repo, 'config', 'remote.origin.promisor', 'true');
  box.fixtureGit(repo, 'config', 'extensions.partialClone', 'origin');
  box.fixtureGit(repo, 'fetch', '-q', origin, 'main:refs/remotes/origin/main');
  box.fixtureGit(repo, 'reset', '-q', '--hard', 'refs/remotes/origin/main');
  box.fixtureGit(repo, 'config', 'remote.origin.uploadpack', uploadPack);
  box.fixtureGit(repo, 'switch', '-q', '-c', 'feat');
  const blob = box.fixtureGit(repo, 'rev-parse', 'HEAD:big.txt').trim();
  box.fixtureGit(repo, 'mv', 'big.txt', 'big2.txt');
  writeFileSync(path.join(repo, 'big2.txt'), 'base content\nplus\n');
  box.fixtureGit(repo, 'add', 'big2.txt');
  rmSync(path.join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
  return { box, repo, ran: () => readdirSync(markers) };
}

function summaryOf(clone: PartialClone, env: Record<string, string>) {
  const reader = new DiffReader(gitRunnerFor(env), () => ({ worktreePath: clone.repo, projectRoot: clone.repo, mainBranch: 'main', recordedBase: null }));
  return reader.summary('w');
}

test('real git: status and diff of a partial clone that misses an object never fetch it, so the repository\'s upload-pack command does not run', async (t) => {
  const clone = partialCloneMissingABlob();
  t.after(clone.box.cleanup);
  await readGitStatus(gitRunnerFor(clone.box.env), clone.repo);
  await summaryOf(clone, clone.box.env);
  assert.deepEqual(clone.ran(), []);
});

test('real git: plain git status on the same partial clone does fetch the object and runs that command, so the fixture is live', (t) => {
  const clone = partialCloneMissingABlob();
  t.after(clone.box.cleanup);
  assert.equal(GIT_ENV_OVERRIDES.GIT_NO_LAZY_FETCH, '1');
  try {
    execFileSync('/usr/bin/git', ['-c', 'protocol.file.allow=always', 'status', '--porcelain'], { cwd: clone.repo, env: clone.box.env, stdio: 'ignore' });
  } catch {
    assert.ok(true);
  }
  assert.deepEqual(clone.ran(), ['uploadpack-ran']);
});
