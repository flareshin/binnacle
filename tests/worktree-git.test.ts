import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createWorktree, fetchBaseBranches, listBaseBranches, parseStatusEntries, parseStatusPaths, preferredBase, removeWorktree } from '../src/main/worktreeOps.ts';
import { worktreeFolder } from '../src/shared/worktreeFolder.ts';
import { readOriginKey } from '../src/main/gatedRegistry.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

test('a repo without a remote offers its local branches as bases', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('solo');
  box.fixtureGit(repo, 'branch', 'develop');
  assert.deepEqual(await fetchBaseBranches(box.git, repo), { ok: true, source: 'local', bases: ['develop', 'main'], preferred: 'main', fetchFailed: null });
});

test('a cloned repo offers fetched remote branches without origin/HEAD', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, 'clone');
  box.fixtureGit(upstream, 'branch', 'release');
  const result = await fetchBaseBranches(box.git, path.join(box.dir, 'clone'));
  assert.deepEqual(result, { ok: true, source: 'remote', bases: ['origin/main', 'origin/release'], preferred: 'origin/main', fetchFailed: null });
});

test('the preferred base is the branch origin/HEAD names, else origin main or master, else the remote copy of the checked-out branch, else none', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  box.fixtureGit(upstream, 'branch', 'alpha');
  box.fixtureGit(upstream, 'branch', 'release');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, 'clone');
  const preferred = async () => {
    const listed = await listBaseBranches(box.git, clone);
    assert.ok(listed.ok);
    return preferredBase(box.git, clone, listed);
  };

  assert.equal(await preferred(), 'origin/main');
  box.fixtureGit(clone, 'remote', 'set-head', 'origin', 'release');
  assert.equal(await preferred(), 'origin/release');
  box.fixtureGit(clone, 'remote', 'set-head', 'origin', '--delete');
  box.fixtureGit(clone, 'checkout', '-q', '-b', 'alpha', 'origin/alpha');
  assert.equal(await preferred(), 'origin/main');
  box.fixtureGit(clone, 'update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(await preferred(), 'origin/alpha');
  box.fixtureGit(clone, 'checkout', '-q', '-b', 'local-only');
  assert.equal(await preferred(), null);
});

test('a detached project folder with a remote prefers the branch origin/HEAD names, and never an origin/HEAD that is listed as a branch', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  box.fixtureGit(upstream, 'branch', 'alpha');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, 'clone');
  box.fixtureGit(clone, 'checkout', '-q', '--detach');
  const listed = async () => {
    const bases = await listBaseBranches(box.git, clone);
    assert.ok(bases.ok);
    return bases;
  };

  assert.equal(await preferredBase(box.git, clone, await listed()), 'origin/main');
  box.fixtureGit(clone, 'update-ref', '--no-deref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/alpha');
  box.fixtureGit(clone, 'update-ref', '-d', 'refs/remotes/origin/main');
  const withPlainHead = await listed();
  assert.deepEqual(withPlainHead.bases.toSorted(), ['origin/HEAD', 'origin/alpha']);
  assert.equal(await preferredBase(box.git, clone, withPlainHead), null);
});

test('listing the bases for a diff or a new worktree asks git nothing about a preferred base', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('solo');
  const asked: string[] = [];
  const listed = await listBaseBranches((command, cwd, params) => {
    asked.push(command);
    return box.git(command, cwd, params);
  }, repo);
  assert.deepEqual(listed, { ok: true, source: 'local', bases: ['main'] });
  assert.deepEqual(asked, ['remoteBranches', 'localBranches']);
});

test('without a remote the preferred base is the branch the project folder has checked out, and none when its HEAD is detached', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('solo');
  box.fixtureGit(repo, 'branch', 'alpha');
  const preferred = async () => {
    const listed = await fetchBaseBranches(box.git, repo);
    assert.ok(listed.ok);
    assert.deepEqual(listed.bases, ['alpha', 'main']);
    return listed.preferred;
  };

  assert.equal(await preferred(), 'main');
  box.fixtureGit(repo, 'checkout', '-q', 'alpha');
  assert.equal(await preferred(), 'alpha');
  box.fixtureGit(repo, 'checkout', '-q', '--detach');
  assert.equal(await preferred(), null);
});

test('an unreachable remote still lists the branches already known, labelled not fetched with git\'s reason', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, 'clone');
  renameSync(upstream, `${upstream}-moved`);
  const result = await fetchBaseBranches(box.git, path.join(box.dir, 'clone'));
  assert.ok(result.ok);
  assert.equal(result.source, 'remote');
  assert.deepEqual(result.bases, ['origin/main']);
  assert.match(result.fetchFailed ?? '', /.+/);
});

test('a worktree is created next to the repo on a new branch from the chosen base', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const result = await createWorktree(box.git, existsSync, { root: repo, base: 'main', branch: 'feat/login' });
  assert.deepEqual(result, { ok: true, path: path.join(box.dir, 'web-app-feat-login'), baseRef: 'refs/heads/main' });
  assert.equal(box.fixtureGit(path.join(box.dir, 'web-app-feat-login'), 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'feat/login');
});

test('a branch made from a remote base tracks nothing, so it does not read as pushed and up to date', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, 'clone');
  const result = await createWorktree(box.git, existsSync, { root: clone, base: 'origin/main', branch: 'feat/login' });
  assert.deepEqual(result, { ok: true, path: path.join(box.dir, 'clone-feat-login'), baseRef: 'refs/remotes/origin/main' });
  assert.equal(box.fixtureGit(clone, 'for-each-ref', '--format=%(upstream)', 'refs/heads/feat/login').trim(), '');
  assert.equal(box.fixtureGit(clone, 'for-each-ref', '--format=%(upstream)', 'refs/heads/main').trim(), 'refs/remotes/origin/main');
});

test('an existing branch, an existing folder and an unlisted base are refused', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  box.fixtureGit(repo, 'branch', 'taken');
  assert.deepEqual(await createWorktree(box.git, existsSync, { root: repo, base: 'main', branch: 'taken' }), { ok: false, error: 'Branch exists: taken' });
  mkdirSync(worktreeFolder(repo, 'fresh'));
  assert.deepEqual(await createWorktree(box.git, existsSync, { root: repo, base: 'main', branch: 'fresh' }), { ok: false, error: 'Folder exists' });
  assert.deepEqual(await createWorktree(box.git, existsSync, { root: repo, base: 'nope', branch: 'other' }), { ok: false, error: 'Unknown base branch' });
  assert.deepEqual(await createWorktree(box.git, existsSync, { root: repo, base: 'main', branch: '--force' }), { ok: false, error: 'Invalid branch name' });
});

test('a dirty worktree is not removed and reports its changed file count', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const created = await createWorktree(box.git, existsSync, { root: repo, base: 'main', branch: 'dirty' });
  assert.ok(created.ok);
  writeFileSync(path.join(created.path, 'README.md'), 'changed\n');
  mkdirSync(path.join(created.path, '.claude'));
  writeFileSync(path.join(created.path, '.claude', 'settings.local.json'), '{}\n');
  assert.deepEqual(await removeWorktree(box.git, repo, created.path, false), {
    ok: false,
    error: 'Commit or discard the 2 changed files first',
    changedFiles: 2,
  });
  assert.equal(existsSync(created.path), true);
});

test('a clean worktree is removed and its branch stays', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const created = await createWorktree(box.git, existsSync, { root: repo, base: 'main', branch: 'clean' });
  assert.ok(created.ok);
  assert.deepEqual(await removeWorktree(box.git, repo, created.path, false), { ok: true });
  assert.equal(existsSync(created.path), false);
  assert.equal(box.fixtureGit(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/clean').length > 0, true);
});

test('status -z entries count renames once', () => {
  assert.equal(parseStatusEntries(''), 0);
  assert.equal(parseStatusEntries(' M a.txt\0?? b.txt\0'), 2);
  assert.deepEqual(parseStatusPaths(' M a.txt\0R  new name.txt\0old.txt\0?? dir/b.txt\0'), ['a.txt', 'new name.txt', 'dir/b.txt']);
  assert.equal(parseStatusEntries('R  new.txt\0old.txt\0 M c.txt\0'), 2);
});

test('the folder preview sits next to the repo with slashes flattened', () => {
  assert.equal(worktreeFolder('/repos/web-app', 'feat/login'), '/repos/web-app-feat-login');
  assert.equal(worktreeFolder('/web-app', 'x'), '/web-app-x');
});

test('a worktree is created from the full ref of the base, so a local branch that shadows a remote name is not picked', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '--quiet', upstream, clone);
  box.fixtureGit(clone, 'checkout', '--quiet', '-b', 'origin/main');
  box.commitFile(clone, 'shadow.txt', 'local branch named like the remote one\n');
  box.fixtureGit(clone, 'checkout', '--quiet', 'main');
  const created = await createWorktree(box.git, existsSync, { root: clone, base: 'origin/main', branch: 'feat' });
  assert.ok(created.ok, JSON.stringify(created));
  assert.equal(created.baseRef, 'refs/remotes/origin/main');
  assert.equal(existsSync(path.join(created.path, 'shadow.txt')), false);
});

test('the origin key of a worktree is read with remote get-url origin and normalized like keel; no origin gives null', async (t) => {
  const sandbox = gitSandbox();
  t.after(() => sandbox.cleanup());
  const repo = sandbox.initRepo('keyed');
  assert.equal(await readOriginKey(sandbox.git, repo), null);
  sandbox.fixtureGit(repo, 'remote', 'add', 'origin', 'git@github.com:Acme/App.git');
  assert.equal(await readOriginKey(sandbox.git, repo), 'acme/app');
  assert.equal(await readOriginKey(sandbox.git, path.join(sandbox.dir, 'missing')), null);
});

test('real git: a worktree is made from a local base branch whose name is not ASCII', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('solo');
  box.fixtureGit(repo, 'branch', '기능/테스트');
  const listed = await fetchBaseBranches(box.git, repo);
  assert.ok(listed.ok);
  assert.deepEqual(listed.bases, ['main', '기능/테스트']);

  const created = await createWorktree(box.git, existsSync, { root: repo, base: '기능/테스트', branch: 'feat-x' });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.ok && created.baseRef, 'refs/heads/기능/테스트');
  assert.equal(box.fixtureGit(created.ok ? created.path : repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'feat-x');
});
