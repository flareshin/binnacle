import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ArtifactReader } from '../src/main/artifacts.ts';
import { DiffReader } from '../src/main/diff.ts';
import { GIT_ENV_OVERRIDES, gitArgv, gitRunnerFor, hardenedGitArgv } from '../src/main/git.ts';
import { readGitStatus } from '../src/main/gitStatus.ts';
import { listChangedFiles, removeWorktree } from '../src/main/worktreeOps.ts';
import { changedFilesMessage } from '../src/shared/worktreeFolder.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

const SUBMODULE = 'lib';
const ALLOW_FILE = ['-c', 'protocol.file.allow=always'] as const;
const LATER_MTIME_MS = 5000;
const QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', '-c', 'diff.external=', '-c', 'filter.clean.clean=/bin/cat', '-c', 'filter.sclean.clean=/bin/cat', '-c', 'filter.process.process=', '-c', 'filter.smudge.smudge=/bin/cat'] as const;

interface Fixture {
  box: GitSandbox;
  superproject: string;
  checkout: string;
  markers: string;
  ran(): string[];
}

function marker(fixture: { markers: string }, name: string): string {
  return `/usr/bin/touch '${path.join(fixture.markers, name)}'`;
}

function script(box: GitSandbox, name: string, body: string): string {
  const file = path.join(box.dir, 'scripts', name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
}

function laterMtime(file: string): void {
  utimesSync(file, new Date(), new Date(Date.now() + LATER_MTIME_MS));
}

const SUBMODULE_ATTRIBUTES = ['clean.txt filter=clean', 'process.txt filter=process', 'smudge.txt filter=smudge', 'textconv.txt diff=textconv', 'a-command.txt diff=command', ''].join('\n');
const SUBMODULE_FILES = ['clean.txt', 'process.txt', 'smudge.txt', 'textconv.txt', 'a-command.txt', 'plain.txt'];
const SUPERPROJECT_ATTRIBUTES = ['super-clean.ts filter=sclean', 'super-textconv.ts diff=stextconv', 'super-command.ts diff=scommand', ''].join('\n');
const SUPERPROJECT_FILES = ['super-clean.ts', 'super-command.ts', 'super-textconv.ts'];

function hostileFixture(): Fixture {
  const box = gitSandbox();
  const markers = path.join(box.dir, 'markers');
  mkdirSync(markers);
  const fixture = { box, markers };
  const library = box.initRepo('library');
  writeFileSync(path.join(library, '.gitattributes'), SUBMODULE_ATTRIBUTES);
  box.fixtureGit(library, 'add', '.gitattributes');
  for (const file of SUBMODULE_FILES) box.commitFile(library, file, 'one\n');

  const superproject = box.initRepo('superproject');
  writeFileSync(path.join(superproject, '.gitattributes'), SUPERPROJECT_ATTRIBUTES);
  box.fixtureGit(superproject, 'add', '.gitattributes');
  for (const file of SUPERPROJECT_FILES) box.commitFile(superproject, file, 'one\n');
  box.fixtureGit(superproject, ...ALLOW_FILE, 'submodule', 'add', '-q', library, SUBMODULE);
  box.fixtureGit(superproject, 'config', '-f', '.gitmodules', `submodule.${SUBMODULE}.ignore`, 'none');
  box.fixtureGit(superproject, 'add', '.gitmodules');
  box.fixtureGit(superproject, 'commit', '-q', '-m', 'add lib');
  const checkout = path.join(superproject, SUBMODULE);

  const inSubmodule = (key: string, value: string) => box.fixtureGit(checkout, 'config', key, value);
  inSubmodule('filter.clean.clean', `${marker(fixture, 'submodule-filter-clean')}; /bin/cat`);
  inSubmodule('filter.process.process', script(box, 'process.sh', `${marker(fixture, 'submodule-filter-process')}\nexit 1`));
  inSubmodule('filter.smudge.smudge', `${marker(fixture, 'submodule-filter-smudge')}; /bin/cat`);
  inSubmodule('diff.textconv.textconv', script(box, 'textconv.sh', `${marker(fixture, 'submodule-textconv')}\n/bin/cat "$1"`));
  inSubmodule('diff.command.command', script(box, 'command.sh', marker(fixture, 'submodule-diff-driver-command')));
  inSubmodule('diff.external', script(box, 'sub-external.sh', marker(fixture, 'submodule-diff-external')));
  inSubmodule('core.fsmonitor', script(box, 'fsmonitor.sh', marker(fixture, 'submodule-fsmonitor')));
  inSubmodule('core.hooksPath', path.join(box.dir, 'submodule-hooks'));
  for (const hook of ['post-index-change', 'reference-transaction', 'post-checkout']) script(box, path.join('..', 'submodule-hooks', hook), marker(fixture, `submodule-hook-${hook}`));

  const inSuperproject = (key: string, value: string) => box.fixtureGit(superproject, 'config', key, value);
  inSuperproject('diff.submodule', 'diff');
  inSuperproject('diff.ignoreSubmodules', 'none');
  inSuperproject(`submodule.${SUBMODULE}.ignore`, 'none');
  inSuperproject('status.submoduleSummary', 'true');
  inSuperproject('submodule.recurse', 'true');
  inSuperproject(`submodule.${SUBMODULE}.update`, `!${marker(fixture, 'superproject-submodule-update')}`);
  inSuperproject('diff.external', script(box, 'external.sh', marker(fixture, 'superproject-diff-external')));
  inSuperproject('core.fsmonitor', script(box, 'super-fsmonitor.sh', marker(fixture, 'superproject-fsmonitor')));
  inSuperproject('filter.sclean.clean', `${marker(fixture, 'superproject-filter-clean')}; /bin/cat`);
  inSuperproject('diff.stextconv.textconv', script(box, 'super-textconv.sh', `${marker(fixture, 'superproject-textconv')}\n/bin/cat "$1"`));
  inSuperproject('diff.scommand.command', script(box, 'super-command.sh', marker(fixture, 'superproject-diff-driver-command')));
  inSuperproject('core.hooksPath', path.join(box.dir, 'superproject-hooks'));
  for (const hook of ['post-index-change', 'reference-transaction']) script(box, path.join('..', 'superproject-hooks', hook), marker(fixture, `superproject-hook-${hook}`));

  return { box, superproject, checkout, markers, ran: () => readdirSync(markers).sort() };
}

function moveSubmodulePointer(fixture: Fixture): void {
  const { box, checkout } = fixture;
  for (const file of SUBMODULE_FILES) writeFileSync(path.join(checkout, file), 'one\ntwo\n');
  box.fixtureGit(checkout, ...QUIET, 'commit', '-q', '-am', 'two');
  for (const file of SUBMODULE_FILES) {
    writeFileSync(path.join(checkout, file), 'one\ntwo\nthree\n');
    laterMtime(path.join(checkout, file));
  }
  writeFileSync(path.join(checkout, 'untracked.md'), 'new\n');
}

function plainGit(fixture: Fixture, cwd: string, ...args: string[]): void {
  try {
    execFileSync('/usr/bin/git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd, env: fixture.box.env, stdio: 'ignore' });
  } catch {
    return;
  }
}

function diffReader(fixture: Fixture, git = fixture.box.git): DiffReader {
  return new DiffReader(git, () => ({ worktreePath: fixture.superproject, projectRoot: fixture.superproject, mainBranch: 'main', recordedBase: null }));
}

const SUBMODULE_COMMIT_LINE = /^[-+]Subproject commit [0-9a-f]{40}$/;

test('real git: with ignore-submodules=dirty and the submodule=short pin, binnacle lists a moved submodule pointer, as one changed path in status and as a diff of its two commits, and runs no command a hostile submodule or superproject config names', async (t) => {
  const fixture = hostileFixture();
  t.after(fixture.box.cleanup);
  moveSubmodulePointer(fixture);
  writeFileSync(path.join(fixture.superproject, 'README.md'), 'readme\nmore\n');
  for (const file of SUPERPROJECT_FILES) writeFileSync(path.join(fixture.superproject, file), 'one\ntwo\n');
  const trace = path.join(fixture.box.dir, 'trace');
  const git = gitRunnerFor({ ...fixture.box.env, GIT_TRACE: trace });
  assert.deepEqual(fixture.ran(), []);

  const reading = await readGitStatus(git, fixture.superproject);
  assert.equal(reading.kind === 'read' && reading.unstaged, 5);
  assert.equal(reading.kind === 'read' && reading.untracked, 0);
  assert.equal((await listChangedFiles(git, fixture.superproject))?.length, 5);
  const reader = diffReader(fixture, git);
  const summary = await reader.summary('w1');
  assert.deepEqual(summary.kind === 'read' && summary.files.map((file) => [file.path, file.change, file.added, file.deleted]), [['README.md', 'diffed', 1, 0], [SUBMODULE, 'diffed', 1, 1], ...SUPERPROJECT_FILES.map((file) => [file, 'diffed', 1, 0])]);
  const pointer = await reader.file('w1', SUBMODULE, 'diffed', false);
  assert.equal(pointer.kind, 'lines');
  const changed = pointer.kind === 'lines' ? pointer.lines.filter((line) => /^[-+][^-+]/.test(line)) : [];
  assert.equal(changed.length, 2);
  for (const line of changed) assert.match(line, SUBMODULE_COMMIT_LINE);
  for (const file of ['README.md', ...SUPERPROJECT_FILES]) assert.equal((await reader.file('w1', file, 'diffed', false)).kind, 'lines', file);
  const artifacts = await new ArtifactReader(git, () => fixture.superproject).list('w1');
  assert.deepEqual(artifacts.kind === 'read' && artifacts.items.map((item) => item.name), ['README.md']);

  assert.deepEqual(fixture.ran(), []);
  const traced = readFileSync(trace, 'utf8').split('\n');
  assert.ok(traced.some((line) => line.includes('trace: built-in: git status --porcelain=v2')));
  assert.ok(traced.some((line) => line.includes('trace: built-in: git status --porcelain=v1')));
  assert.ok(traced.some((line) => line.includes('trace: built-in: git diff') && line.includes('--numstat')));
  assert.ok(traced.some((line) => line.includes('trace: built-in: git diff') && line.endsWith(` -- ${SUBMODULE}`)));
  assert.deepEqual(traced.filter((line) => /run_command|start_command/.test(line)), []);
});

test('real git: without the submodule=short pin, the superproject\'s diff.submodule=diff makes a file diff of the pointer start git diff inside the submodule, which runs the diff driver command the submodule\'s own config names; that is why every diff entry carries the pin', async (t) => {
  const fixture = hostileFixture();
  t.after(fixture.box.cleanup);
  moveSubmodulePointer(fixture);
  const pinned = gitArgv('diffFile', { base: 'main', file: SUBMODULE });
  assert.ok(pinned.includes('--submodule=short'));
  const unpinned = pinned.filter((argument) => argument !== '--submodule=short');

  execFileSync('/usr/bin/git', hardenedGitArgv(unpinned), { cwd: fixture.superproject, env: { ...fixture.box.env, ...GIT_ENV_OVERRIDES }, stdio: 'ignore' });
  assert.deepEqual(fixture.ran(), ['submodule-diff-driver-command']);
});

test('real git: every planted command is live: plain git runs each one that binnacle\'s status and diff left alone', async (t) => {
  const fixture = hostileFixture();
  t.after(fixture.box.cleanup);
  moveSubmodulePointer(fixture);
  const { superproject, checkout } = fixture;

  plainGit(fixture, superproject, 'status');
  plainGit(fixture, superproject, 'diff', '--merge-base', 'main', '--', SUBMODULE);
  plainGit(fixture, checkout, 'diff', 'HEAD~1', '--', 'plain.txt');
  plainGit(fixture, checkout, 'diff', 'HEAD~1', '--', 'a-command.txt');
  plainGit(fixture, checkout, 'diff', '--no-ext-diff', 'HEAD~1', '--', 'textconv.txt');
  plainGit(fixture, checkout, 'add', 'clean.txt');
  plainGit(fixture, checkout, 'add', 'process.txt');
  for (const file of SUPERPROJECT_FILES) writeFileSync(path.join(superproject, file), 'one\ntwo\n');
  plainGit(fixture, superproject, 'diff', '--', 'super-command.ts');
  plainGit(fixture, superproject, 'diff', '--no-ext-diff', '--', 'super-textconv.ts');
  plainGit(fixture, superproject, 'add', 'super-clean.ts');
  plainGit(fixture, checkout, 'commit', '-q', '--allow-empty', '-m', 'empty');
  rmSync(path.join(checkout, 'smudge.txt'));
  plainGit(fixture, checkout, 'checkout', '-q', '--', 'smudge.txt');
  plainGit(fixture, superproject, ...ALLOW_FILE, 'submodule', 'update');
  plainGit(fixture, superproject, 'commit', '-q', '--allow-empty', '-m', 'empty');

  const ran = fixture.ran();
  for (const expected of [
    'submodule-filter-clean',
    'submodule-filter-process',
    'submodule-filter-smudge',
    'submodule-textconv',
    'submodule-diff-driver-command',
    'submodule-diff-external',
    'submodule-fsmonitor',
    'submodule-hook-reference-transaction',
    'superproject-diff-external',
    'superproject-diff-driver-command',
    'superproject-filter-clean',
    'superproject-textconv',
    'superproject-fsmonitor',
    'superproject-hook-reference-transaction',
    'superproject-submodule-update',
  ]) {
    assert.ok(ran.includes(expected), `${expected} did not run under plain git; ran: ${ran.join(', ')}`);
  }
});

test('real git: a staged pointer, a pointer committed on the branch, a submodule added on the branch and a submodule never checked out each read as binnacle shows other files, and nothing planted runs', async (t) => {
  const fixture = hostileFixture();
  t.after(fixture.box.cleanup);
  const { box, superproject } = fixture;
  const reader = diffReader(fixture);
  const listed = async () => {
    const summary = await reader.summary('w1');
    return summary.kind === 'read' ? summary.files.map((file) => [file.path, file.stage, file.added, file.deleted]) : summary;
  };

  box.fixtureGit(superproject, ...QUIET, 'switch', '-q', '-c', 'feat');
  moveSubmodulePointer(fixture);
  box.fixtureGit(superproject, ...QUIET, 'add', SUBMODULE);
  const staged = await readGitStatus(box.git, superproject);
  assert.deepEqual(staged.kind === 'read' && [staged.staged, staged.unstaged], [1, 0]);
  assert.deepEqual(await listed(), [[SUBMODULE, 'staged', 1, 1]]);

  box.fixtureGit(superproject, ...QUIET, 'commit', '-q', '-m', 'move lib');
  const committed = await readGitStatus(box.git, superproject);
  assert.deepEqual(committed.kind === 'read' && [committed.staged, committed.unstaged, committed.untracked], [0, 0, 0]);
  assert.equal((await listChangedFiles(box.git, superproject))?.length, 0);
  assert.deepEqual(await listed(), [[SUBMODULE, 'committed', 1, 1]]);

  const other = box.initRepo('other');
  box.fixtureGit(superproject, ...QUIET, ...ALLOW_FILE, 'submodule', 'add', '-q', other, 'other');
  const added = await readGitStatus(box.git, superproject);
  assert.deepEqual(added.kind === 'read' && [added.staged, added.unstaged], [2, 0]);
  assert.deepEqual(await listed(), [['.gitmodules', 'staged', 3, 0], ['other', 'staged', 1, 0], [SUBMODULE, 'committed', 1, 1]]);
  const addedFile = await reader.file('w1', 'other', 'diffed', false);
  assert.deepEqual(addedFile.kind === 'lines' && addedFile.lines.filter((line) => /^[-+][^-+]/.test(line)).map((line) => line.slice(0, 18)), ['+Subproject commit']);

  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '-q', '--no-recurse-submodules', superproject, clone);
  const cloned = await readGitStatus(box.git, clone);
  assert.deepEqual(cloned.kind === 'read' && [cloned.staged, cloned.unstaged, cloned.untracked], [0, 0, 0]);
  assert.equal((await listChangedFiles(box.git, clone))?.length, 0);
  rmSync(path.join(superproject, 'other'), { recursive: true, force: true });
  const missing = await readGitStatus(box.git, superproject);
  assert.deepEqual(missing.kind === 'read' && [missing.staged, missing.unstaged, missing.untracked], [2, 1, 0]);
  assert.deepEqual(await listed(), [['.gitmodules', 'staged', 3, 0], [SUBMODULE, 'committed', 1, 1]]);

  assert.deepEqual(fixture.ran(), []);
});

test('real git: a moved submodule pointer now counts as a change, so removing the worktree is refused until it is committed or reset', async (t) => {
  const fixture = hostileFixture();
  t.after(fixture.box.cleanup);
  moveSubmodulePointer(fixture);

  assert.deepEqual(await removeWorktree(fixture.box.git, fixture.superproject, fixture.superproject, false), { ok: false, error: changedFilesMessage(1), changedFiles: 1 });
  assert.equal(existsSync(fixture.superproject), true);
  assert.deepEqual(fixture.ran(), []);
});
