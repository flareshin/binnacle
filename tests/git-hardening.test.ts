import assert from 'node:assert/strict';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { filterDriverOverrides, GIT_HARDENING_CONFIG, gitArgv, hardenedGitArgv, repoCommandKeys } from '../src/main/git.ts';
import { readGitStatus } from '../src/main/gitStatus.ts';
import { DiffReader } from '../src/main/diff.ts';
import { checkKeelUpdate } from '../src/main/keelUpdate.ts';
import { countChangedFiles, createWorktree, fetchBaseBranches } from '../src/main/worktreeOps.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

const HOOKS_PATH_KEY = 'core.hooksPath';

test('the hardening every git call carries is pinned: no hooks, plain ssh, no pager or askpass, no external diff, no ext transport, file transport only when asked directly, no pack-objects hook', () => {
  assert.deepEqual(GIT_HARDENING_CONFIG, [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.sshCommand=/usr/bin/ssh',
    '-c', 'core.pager=cat',
    '-c', 'core.askPass=',
    '-c', 'diff.external=',
    '-c', 'protocol.file.allow=user',
    '-c', 'protocol.ext.allow=never',
    '-c', 'uploadpack.packObjectsHook=',
  ]);
  assert.deepEqual(hardenedGitArgv(gitArgv('branchStatus')), [...GIT_HARDENING_CONFIG, ...gitArgv('branchStatus')]);
  assert.deepEqual(hardenedGitArgv(gitArgv('diffFile', { base: 'main', file: 'a.txt' }), filterDriverOverrides(['x'])), [
    ...GIT_HARDENING_CONFIG,
    '-c', 'filter.x.clean=', '-c', 'filter.x.smudge=', '-c', 'filter.x.process=', '-c', 'filter.x.required=false',
    ...gitArgv('diffFile', { base: 'main', file: 'a.txt' }),
  ]);
});

test('the repo config listing asks for filter commands and upload-pack commands with their scope', () => {
  assert.deepEqual(gitArgv('repoCommandKeys'), [
    '-c', 'core.fsmonitor=false',
    'config', '--show-scope', '--name-only', '-z', '--get-regexp', '^(filter\\..*\\.(clean|smudge|process)|remote\\..*\\.uploadpack)$',
  ]);
});

test('each filter driver the repo configures is named once and an upload-pack command it sets is noticed; the owner\'s own global and system config is left alone', () => {
  const listed = [
    'global', 'filter.lfs.clean',
    'global', 'filter.lfs.process',
    'local', 'filter.x.clean',
    'local', 'filter.x.smudge',
    'worktree', 'filter.My.Dot.process',
    'system', 'filter.sys.clean',
    'local', 'remote.origin.uploadpack',
    'command', 'filter.cmd_line.smudge',
    '',
  ].join('\0');
  assert.deepEqual(repoCommandKeys(listed), { filterDrivers: ['x', 'My.Dot', 'cmd_line'], uploadPackSet: true });
  assert.deepEqual(repoCommandKeys('global\0remote.origin.uploadpack\0'), { filterDrivers: [], uploadPackSet: false });
  assert.deepEqual(repoCommandKeys(''), { filterDrivers: [], uploadPackSet: false });
  assert.deepEqual(filterDriverOverrides(['x', 'My.Dot']), [
    '-c', 'filter.x.clean=', '-c', 'filter.x.smudge=', '-c', 'filter.x.process=', '-c', 'filter.x.required=false',
    '-c', 'filter.My.Dot.clean=', '-c', 'filter.My.Dot.smudge=', '-c', 'filter.My.Dot.process=', '-c', 'filter.My.Dot.required=false',
  ]);
});

test('a driver name that could not be placed safely in an argument refuses the git call', () => {
  for (const name of ['bad name', 'a=b', '-x', '.x', 'x\ny', 'x'.repeat(65), '"q"', '']) {
    assert.throws(() => repoCommandKeys(`local\0filter.${name}.clean\0`), /refused/, JSON.stringify(name));
  }
  assert.deepEqual(repoCommandKeys(`global\0filter.bad name.clean\0`), { filterDrivers: [], uploadPackSet: false });
});

function markerCommand(marker: string): string {
  return `/usr/bin/touch '${marker}'; /bin/cat`;
}

function repoWithHostileFilter(box: GitSandbox, name: string, driver: string): { repo: string; marker: string } {
  const repo = box.initRepo(name);
  writeFileSync(path.join(repo, '.gitattributes'), `*.txt filter=${driver}\n`);
  box.fixtureGit(repo, 'add', '.gitattributes');
  box.commitFile(repo, 'notes.txt', 'one\n');
  const marker = path.join(box.dir, `${name}-filter-ran`);
  box.fixtureGit(repo, 'config', `filter.${driver}.clean`, markerCommand(marker));
  writeFileSync(path.join(repo, 'notes.txt'), 'two\n');
  utimesSync(path.join(repo, 'notes.txt'), new Date(), new Date(Date.now() + 5000));
  return { repo, marker };
}

test('real git: a clean filter the repo config sets does not run when binnacle reads status and diff, while plain git status runs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const { repo, marker } = repoWithHostileFilter(box, 'filtered', 'x');

  const reading = await readGitStatus(box.git, repo);
  assert.equal(reading.kind === 'read' && reading.unstaged, 1);
  assert.equal(await countChangedFiles(box.git, repo), 1);
  const reader = new DiffReader(box.git, () => ({ worktreePath: repo, projectRoot: repo, mainBranch: 'main', recordedBase: null }));
  const summary = await reader.summary('w1');
  assert.deepEqual(summary.kind === 'read' && summary.files.map((file) => [file.path, file.added]), [['notes.txt', 1]]);
  const file = await reader.file('w1', 'notes.txt', false);
  assert.equal(file.kind, 'lines');
  assert.equal(existsSync(marker), false);

  box.fixtureGit(repo, 'status', '--porcelain');
  assert.equal(existsSync(marker), true);
});

test('real git: a filter driver name binnacle cannot override refuses the status read and runs nothing', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const { repo, marker } = repoWithHostileFilter(box, 'odd-driver', 'x y');

  assert.deepEqual(await readGitStatus(box.git, repo), { kind: 'unknown', detail: 'git status failed (refused)' });
  const listed = await box.git('changedFiles', repo);
  assert.equal(listed.ok, false);
  assert.match(!listed.ok ? listed.stderr : '', /refused/);
  assert.equal(existsSync(marker), false);
});

test('real git: hooks in a hooks folder the repo config names do not run when binnacle adds a worktree, while plain git worktree add runs them', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('hooked');
  const hooks = path.join(box.dir, 'planted-hooks');
  mkdirSync(hooks);
  const marker = path.join(box.dir, 'hook-ran');
  for (const hook of ['reference-transaction', 'post-checkout']) writeFileSync(path.join(hooks, hook), `#!/bin/sh\n/usr/bin/touch '${marker}'\n`, { mode: 0o755 });
  box.fixtureGit(repo, 'config', HOOKS_PATH_KEY, hooks);

  const created = await createWorktree(box.git, existsSync, { root: repo, base: 'main', branch: 'feat-x' });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(existsSync(marker), false);

  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'control', path.join(box.dir, 'control'), 'main');
  assert.equal(existsSync(marker), true);
});

test('real git: an upload-pack command the clone\'s config sets refuses binnacle\'s fetch and its question to origin, so it does not run, while plain git fetch runs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, clone);
  box.fixtureGit(upstream, 'branch', 'release');
  const marker = path.join(box.dir, 'upload-pack-ran');
  box.fixtureGit(clone, 'config', 'remote.origin.uploadpack', `/usr/bin/touch '${marker}'; git-upload-pack`);

  assert.deepEqual(await fetchBaseBranches(box.git, clone), {
    ok: true,
    source: 'remote',
    bases: ['origin/main'],
    fetchFailed: 'git refused: the repo config sets remote.<name>.uploadpack, a command git would run to fetch',
  });
  assert.deepEqual(await checkKeelUpdate(box.git, clone), {
    kind: 'unknown',
    detail: 'origin not reached: git refused: the repo config sets remote.<name>.uploadpack, a command git would run to fetch',
  });
  assert.equal(existsSync(marker), false);
  assert.equal((await readGitStatus(box.git, clone)).kind, 'read');

  box.fixtureGit(clone, 'fetch', '-q', 'origin');
  assert.equal(existsSync(marker), true);
});

test('real git: an ssh command the repo config sets does not run when binnacle fetches over ssh, while plain git fetch runs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('ssh-remote');
  const marker = path.join(box.dir, 'ssh-command-ran');
  box.fixtureGit(repo, 'remote', 'add', 'origin', 'ssh://git@127.0.0.1:1/never.git');
  box.fixtureGit(repo, 'config', 'core.sshCommand', `/usr/bin/touch '${marker}'; false`);

  assert.equal((await box.git('fetchAll', repo)).ok, false);
  assert.equal((await box.git('originHeadCommit', repo)).ok, false);
  assert.equal(existsSync(marker), false);

  assert.throws(() => box.fixtureGit(repo, 'fetch', '-q', 'origin'));
  assert.equal(existsSync(marker), true);
});
