import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { filterDriverOverrides, GIT_ENV_OVERRIDES, GIT_HARDENING_CONFIG, GIT_OUTPUT_LIMIT_CODE, gitArgv, hardenedGitArgv, repoCommandKeys } from '../src/main/git.ts';
import { readGitStatus } from '../src/main/gitStatus.ts';
import { DiffReader } from '../src/main/diff.ts';
import { checkKeelUpdate } from '../src/main/keelUpdate.ts';
import { createWorktree, fetchBaseBranches, listChangedFiles, removeWorktree } from '../src/main/worktreeOps.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

const HOOKS_PATH_KEY = 'core.hooksPath';
const LISTING_OVERFLOW_CHARS = 9 * 1024 * 1024;

test('the hardening every git call carries is pinned: no hooks, plain ssh, no pager or askpass, no external diff, no ext transport, file transport only when asked directly, no pack-objects hook, no alternate refs command, no proxy command', () => {
  assert.deepEqual(GIT_HARDENING_CONFIG, [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.sshCommand=/usr/bin/ssh',
    '-c', 'core.pager=cat',
    '-c', 'core.askPass=',
    '-c', 'diff.external=',
    '-c', 'protocol.file.allow=user',
    '-c', 'protocol.ext.allow=never',
    '-c', 'uploadpack.packObjectsHook=',
    '-c', 'core.alternateRefsCommand=',
  ]);
  assert.deepEqual(GIT_ENV_OVERRIDES, { GIT_PROXY_COMMAND: '', GIT_NO_LAZY_FETCH: '1' });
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
  assert.equal((await listChangedFiles(box.git, repo))?.length, 1);
  const reader = new DiffReader(box.git, () => ({ worktreePath: repo, projectRoot: repo, mainBranch: 'main', recordedBase: null }));
  const summary = await reader.summary('w1');
  assert.deepEqual(summary.kind === 'read' && summary.files.map((file) => [file.path, file.added]), [['notes.txt', 1]]);
  const file = await reader.file('w1', 'notes.txt', 'diffed', false);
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
    notListed: 0,
    preferred: 'origin/main',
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

function markerScript(box: GitSandbox, name: string, marker: string, body: string): string {
  const script = path.join(box.dir, name);
  writeFileSync(script, `#!/bin/sh\n/usr/bin/touch '${marker}'\n${body}\n`, { mode: 0o755 });
  return script;
}

function addSubmodule(box: GitSandbox, superproject: string, upstream: string, name: string): void {
  box.fixtureGit(superproject, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', upstream, name);
  box.fixtureGit(superproject, 'commit', '-q', '-m', `add ${name}`);
}

test('real git: a proxy command the repo config sets for git:// does not run when binnacle fetches or asks origin for HEAD, while plain git fetch runs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('proxied');
  const marker = path.join(box.dir, 'proxy-ran');
  box.fixtureGit(repo, 'remote', 'add', 'origin', 'git://127.0.0.1:1/never.git');
  box.fixtureGit(repo, 'config', 'core.gitProxy', markerScript(box, 'proxy.sh', marker, 'exit 1'));

  assert.equal((await box.git('fetchAll', repo)).ok, false);
  assert.equal((await box.git('originHeadCommit', repo)).ok, false);
  assert.equal(existsSync(marker), false);

  assert.throws(() => box.fixtureGit(repo, 'fetch', '-q', 'origin'));
  assert.equal(existsSync(marker), true);
});

test('real git: an alternate refs command the repo config sets does not run when binnacle fetches from a clone that borrows objects, and the fetch still brings the new commit, while plain git fetch runs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('lender');
  const clone = path.join(box.dir, 'borrower');
  box.fixtureGit(box.dir, 'clone', '-q', '--shared', upstream, clone);
  const marker = path.join(box.dir, 'alternate-refs-ran');
  box.fixtureGit(clone, 'config', 'core.alternateRefsCommand', markerScript(box, 'alternate-refs.sh', marker, 'exit 0'));
  box.commitFile(upstream, 'second.txt', 'second\n');
  const upstreamHead = box.fixtureGit(upstream, 'rev-parse', 'HEAD').trim();

  assert.equal((await box.git('fetchAll', clone)).ok, true);
  assert.equal(box.fixtureGit(clone, 'rev-parse', 'refs/remotes/origin/main').trim(), upstreamHead);
  assert.equal(existsSync(marker), false);

  box.commitFile(upstream, 'third.txt', 'third\n');
  box.fixtureGit(clone, 'fetch', '-q', 'origin');
  assert.equal(existsSync(marker), true);
});

test('real git: a clean filter a submodule\'s own config sets does not run when binnacle reads the superproject\'s status and diff, the superproject\'s own change is still counted, while plain git status runs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const library = box.initRepo('library');
  writeFileSync(path.join(library, '.gitattributes'), '*.txt filter=x\n');
  box.fixtureGit(library, 'add', '.gitattributes');
  box.commitFile(library, 'notes.txt', 'one\n');
  const superproject = box.initRepo('superproject');
  addSubmodule(box, superproject, library, 'lib');
  const marker = path.join(box.dir, 'submodule-filter-ran');
  const checkedOut = path.join(superproject, 'lib');
  box.fixtureGit(checkedOut, 'config', 'filter.x.clean', markerCommand(marker));
  utimesSync(path.join(checkedOut, 'notes.txt'), new Date(), new Date(Date.now() + 5000));
  writeFileSync(path.join(superproject, 'README.md'), 'readme\nmore\n');

  const reading = await readGitStatus(box.git, superproject);
  assert.equal(reading.kind === 'read' && reading.unstaged, 1);
  assert.equal((await listChangedFiles(box.git, superproject))?.length, 1);
  const reader = new DiffReader(box.git, () => ({ worktreePath: superproject, projectRoot: superproject, mainBranch: 'main', recordedBase: null }));
  const summary = await reader.summary('w1');
  assert.deepEqual(summary.kind === 'read' && summary.files.map((file) => [file.path, file.added]), [['README.md', 1]]);
  assert.equal((await reader.file('w1', 'README.md', 'diffed', false)).kind, 'lines');
  assert.deepEqual(await box.git('diffFile', superproject, { base: 'main', file: 'lib' }), { ok: true, stdout: '' });
  assert.equal(existsSync(marker), false);

  box.fixtureGit(superproject, 'status', '--porcelain');
  assert.equal(existsSync(marker), true);
});

for (const recurse of [['fetch.recurseSubmodules', 'true'], ['submodule.lib.fetchRecurseSubmodules', 'true']] as const) {
  test(`real git: with ${recurse[0]}=true in the clone's config, binnacle's fetch does not go into the submodule and run the upload-pack command its config sets, while plain git fetch does`, async (t) => {
    const box = gitSandbox();
    t.after(box.cleanup);
    const library = box.initRepo('library');
    const upstream = box.initRepo('upstream');
    addSubmodule(box, upstream, library, 'lib');
    const clone = path.join(box.dir, 'clone');
    box.fixtureGit(box.dir, 'clone', '-q', upstream, clone);
    box.fixtureGit(clone, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init');
    const marker = path.join(box.dir, 'submodule-upload-pack-ran');
    box.fixtureGit(path.join(clone, 'lib'), 'config', 'remote.origin.uploadpack', `/usr/bin/touch '${marker}'; git-upload-pack`);
    box.fixtureGit(clone, 'config', recurse[0], recurse[1]);
    box.commitFile(upstream, 'second.txt', 'second\n');
    const upstreamHead = box.fixtureGit(upstream, 'rev-parse', 'HEAD').trim();

    assert.equal((await box.git('fetchAll', clone)).ok, true);
    assert.equal(box.fixtureGit(clone, 'rev-parse', 'refs/remotes/origin/main').trim(), upstreamHead);
    assert.equal(existsSync(marker), false);

    box.fixtureGit(clone, '-c', 'protocol.file.allow=always', 'fetch', '-q', 'origin');
    assert.equal(existsSync(marker), true);
  });
}

function worktreeWithOwnFilter(box: GitSandbox): { root: string; worktree: string; marker: string } {
  const root = box.initRepo('owned');
  writeFileSync(path.join(root, '.gitattributes'), '*.txt filter=x\n');
  box.fixtureGit(root, 'add', '.gitattributes');
  box.commitFile(root, 'notes.txt', 'one\n');
  const worktree = path.join(box.dir, 'owned-feat');
  box.fixtureGit(root, 'worktree', 'add', '-q', '-b', 'feat', worktree, 'main');
  box.fixtureGit(root, 'config', 'extensions.worktreeConfig', 'true');
  const marker = path.join(box.dir, 'worktree-filter-ran');
  box.fixtureGit(worktree, 'config', '--worktree', 'filter.x.clean', markerCommand(marker));
  utimesSync(path.join(worktree, 'notes.txt'), new Date(), new Date(Date.now() + 5000));
  return { root, worktree, marker };
}

test('real git: a clean filter in the removed worktree\'s own config.worktree does not run when binnacle removes that worktree, and the removal succeeds, while plain git worktree remove runs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const { root, worktree, marker } = worktreeWithOwnFilter(box);

  assert.deepEqual(await removeWorktree(box.git, root, worktree, false), { ok: true });
  assert.equal(existsSync(worktree), false);
  assert.equal(existsSync(marker), false);

  const other = gitSandbox();
  t.after(other.cleanup);
  const control = worktreeWithOwnFilter(other);
  other.fixtureGit(control.root, 'worktree', 'remove', control.worktree);
  assert.equal(existsSync(control.marker), true);
});

test('real git: when the repo config listing fails with anything other than no match, the git call is refused and the filter does not run, while plain git status runs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const { repo, marker } = repoWithHostileFilter(box, 'unlistable', 'x');
  appendFileSync(path.join(repo, '.git', 'config'), `[filter "${'n'.repeat(LISTING_OVERFLOW_CHARS)}"]\n\tclean = cat\n`);

  const listed = await box.git('changedFiles', repo);
  assert.equal(existsSync(marker), false);
  assert.deepEqual(!listed.ok && listed.code, GIT_OUTPUT_LIMIT_CODE);

  box.fixtureGit(repo, 'status', '--porcelain');
  assert.equal(existsSync(marker), true);
});

test('real git: with the hardening on, a clone with a submodule still fetches from a local path, reads origin HEAD, adds and removes a worktree, and reads status and diff', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const library = box.initRepo('library');
  const upstream = box.initRepo('upstream');
  addSubmodule(box, upstream, library, 'lib');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, clone);
  box.commitFile(upstream, 'second.txt', 'second\n');
  const upstreamHead = box.fixtureGit(upstream, 'rev-parse', 'HEAD').trim();

  assert.equal((await box.git('fetchAll', clone)).ok, true);
  assert.equal(box.fixtureGit(clone, 'rev-parse', 'refs/remotes/origin/main').trim(), upstreamHead);
  const remoteHead = await box.git('originHeadCommit', clone);
  assert.equal(remoteHead.ok && remoteHead.stdout, `${upstreamHead}\tHEAD\n`);

  const created = await createWorktree(box.git, existsSync, { root: clone, base: 'origin/main', branch: 'feat-y' });
  assert.ok(created.ok, JSON.stringify(created));
  writeFileSync(path.join(created.path, 'README.md'), 'readme\nmore\n');
  const reading = await readGitStatus(box.git, created.path);
  assert.equal(reading.kind === 'read' && reading.unstaged, 1);
  const reader = new DiffReader(box.git, () => ({ worktreePath: created.path, projectRoot: clone, mainBranch: 'main', recordedBase: null }));
  const summary = await reader.summary('w1');
  assert.deepEqual(summary.kind === 'read' && summary.files.map((file) => [file.path, file.added]), [['README.md', 1]]);

  writeFileSync(path.join(created.path, 'README.md'), 'readme\n');
  assert.deepEqual(await removeWorktree(box.git, clone, created.path, false), { ok: true });
  assert.equal(existsSync(created.path), false);
});
