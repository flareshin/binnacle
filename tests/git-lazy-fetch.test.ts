import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DiffReader } from '../src/main/diff.ts';
import { KEEL_GIT_ENV, keelEnv } from '../src/main/gateCheck.ts';
import { GIT_ENV_OVERRIDES, gitRunnerFor } from '../src/main/git.ts';
import { readGitStatus } from '../src/main/gitStatus.ts';
import { createWorktree, leftBranchNote } from '../src/main/worktreeOps.ts';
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

function bloblessClone(): { box: GitSandbox; clone: string; origin: string } {
  const box = gitSandbox();
  const origin = box.initRepo('origin');
  box.commitFile(origin, 'a.txt', 'a\n');
  box.fixtureGit(origin, 'config', 'uploadpack.allowFilter', 'true');
  box.fixtureGit(box.dir, '-c', 'protocol.file.allow=always', 'clone', '-q', '--filter=blob:none', '--no-checkout', `file://${origin}`, 'clone');
  return { box, origin, clone: path.join(box.dir, 'clone') };
}

test('real git: a new worktree in a blobless clone is checked out, because adding a worktree is the one call that may fetch missing objects', async (t) => {
  const { box, clone } = bloblessClone();
  t.after(box.cleanup);
  const folder = path.join(box.dir, 'wt');
  const added = await box.git('worktreeAdd', clone, { branch: 'feat', path: folder, base: 'origin/main' });
  assert.deepEqual(added.ok, true, JSON.stringify(added));
  assert.equal(readFileSync(path.join(folder, 'a.txt'), 'utf8'), 'a\n');
});

test('real git: a new worktree is refused when the repository sets an upload-pack command, and that command does not run', async (t) => {
  const { box, clone } = bloblessClone();
  t.after(box.cleanup);
  const marker = path.join(box.dir, 'uploadpack-ran');
  const uploadPack = path.join(box.dir, 'upload-pack.sh');
  writeFileSync(uploadPack, `#!/bin/sh\n/usr/bin/touch '${marker}'\nexec /usr/bin/git-upload-pack "$@"\n`, { mode: 0o755 });
  box.fixtureGit(clone, 'config', 'remote.origin.uploadpack', uploadPack);
  const added = await box.git('worktreeAdd', clone, { branch: 'feat', path: path.join(box.dir, 'wt'), base: 'origin/main' });
  assert.equal(added.ok, false);
  assert.match(added.ok ? '' : added.stderr, /uploadpack/);
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(path.join(box.dir, 'wt')), false);
});

test('keel is run with git told not to fetch missing objects, not to run a file-system monitor and not to run hooks, whatever the session environment says', () => {
  assert.deepEqual(KEEL_GIT_ENV, {
    GIT_NO_LAZY_FETCH: '1',
    GIT_PROXY_COMMAND: '',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'core.fsmonitor',
    GIT_CONFIG_VALUE_0: 'false',
    GIT_CONFIG_KEY_1: 'core.hooksPath',
    GIT_CONFIG_VALUE_1: '/dev/null',
  });
  assert.deepEqual(keelEnv({ PATH: '/usr/bin', GIT_NO_LAZY_FETCH: '0', GIT_CONFIG_COUNT: '9' }), { PATH: '/usr/bin', ...KEEL_GIT_ENV });
});

test('real git: when a blobless clone cannot reach its remote, the failed worktree add says that git left the branch behind and how to remove it', async (t) => {
  const { box, clone } = bloblessClone();
  t.after(box.cleanup);
  box.fixtureGit(clone, 'config', 'remote.origin.url', `file://${path.join(box.dir, 'gone')}`);
  const created = await createWorktree(box.git, existsSync, { root: clone, base: 'origin/main', branch: 'feat' });
  assert.equal(created.ok, false);
  assert.ok(!created.ok && created.error.endsWith(leftBranchNote('feat')), created.ok ? '' : created.error);
  assert.equal((await box.git('branchExists', clone, { branch: 'feat' })).ok, true);
  assert.match(created.ok ? '' : created.error, /^git worktree add failed: fatal: /);
  const again = await createWorktree(box.git, existsSync, { root: clone, base: 'origin/main', branch: 'feat' });
  assert.deepEqual(again, { ok: false, error: 'Branch exists: feat' });
});
