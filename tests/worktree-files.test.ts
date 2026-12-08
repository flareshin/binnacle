import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitArgv, type GitRunner } from '../src/main/git.ts';
import { oneReadAtATime, readWorktreeFiles } from '../src/main/worktreeFiles.ts';
import { MAX_WORKTREE_FILES } from '../src/shared/worktreeFiles.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

const gitReturning = (tracked: string, untracked = ''): GitRunner => (command) => Promise.resolve({ ok: true, stdout: command === 'trackedFiles' ? tracked : untracked });

test('the file list is two fixed reads, tracked files and untracked files with ignore rules applied, neither taking an optional lock', () => {
  assert.deepEqual(gitArgv('trackedFiles'), ['-c', 'core.fsmonitor=false', '--no-optional-locks', 'ls-files', '-z', '--cached', '--deduplicate']);
  assert.deepEqual(gitArgv('untrackedFiles'), ['-c', 'core.fsmonitor=false', '--no-optional-locks', 'ls-files', '-z', '--others', '--exclude-standard']);
});

test('paths come back sorted; left out are paths with a control, direction, zero-width or other ignorable character, a double quote or a trailing slash', async () => {
  const listed = ['src/a.ts', 'my docs/한글.md', 'bad\nname.txt', 'bad\u001b[31m.txt', 'rtl\u202egnp.exe', 'zero\u200bwidth.ts', 'non\u200cjoiner.ts', 'src/a\u200d.ts', 'src/a\u206f.ts', 'src/a\ufe0f.ts'];
  const read = await readWorktreeFiles(gitReturning(`${listed.join('\0')}\0`, ' leading space.md\0a" @/etc/passwd b.md\0nested-repo/\0'), '/repos/x');
  assert.deepEqual(read, { kind: 'read', files: [' leading space.md', 'my docs/한글.md', 'src/a.ts'], truncated: false });
});

test('a list over the cap keeps tracked files before untracked ones and says it was cut; a list at the cap does not', async () => {
  const names = (count: number) => Array.from({ length: count }, (_, index) => `f${index}`).join('\0');
  const over = await readWorktreeFiles(gitReturning(names(MAX_WORKTREE_FILES), 'untracked-a\0untracked-b\0'), '/repos/x');
  assert.equal(over.kind === 'read' && over.files.length, 20000);
  assert.equal(over.kind === 'read' && over.truncated, true);
  assert.equal(over.kind === 'read' && over.files.includes('f0'), true);
  assert.equal(over.kind === 'read' && over.files.includes('f19999'), true);
  assert.equal(over.kind === 'read' && over.files.includes('untracked-a'), false);
  const mixed = await readWorktreeFiles(gitReturning('tracked\0', names(MAX_WORKTREE_FILES)), '/repos/x');
  assert.equal(mixed.kind === 'read' && mixed.files.includes('tracked'), true);
  assert.equal(mixed.kind === 'read' && mixed.files.includes('f19999'), false);
  const exact = await readWorktreeFiles(gitReturning(`${names(MAX_WORKTREE_FILES)}\0`), '/repos/x');
  assert.equal(exact.kind === 'read' && exact.truncated, false);
  assert.equal(exact.kind === 'read' && exact.files.length, 20000);
});

test('an unknown worktree and a failed git call both read as failed, with the git line', async () => {
  const neverCalled: GitRunner = () => Promise.reject(new Error('git must not run'));
  assert.deepEqual(await readWorktreeFiles(neverCalled, null), { kind: 'failed', error: 'Unknown worktree' });
  const failing: GitRunner = () => Promise.resolve({ ok: false, code: 128, stderr: 'fatal: not a git repository\n' });
  assert.deepEqual(await readWorktreeFiles(failing, '/tmp/x'), { kind: 'failed', error: 'git ls-files failed: fatal: not a git repository' });
  const gone: GitRunner = () => Promise.resolve({ ok: false, code: 'ENOENT', stderr: '', stdoutSoFar: '' });
  assert.deepEqual(await readWorktreeFiles(gone, '/tmp/gone'), { kind: 'failed', error: 'the worktree folder was not found' });
  const untrackedFails: GitRunner = (command) => Promise.resolve(command === 'trackedFiles' ? { ok: true, stdout: 'a.ts\0' } : { ok: false, code: null, stderr: '', stdoutSoFar: 'half.ts\0' });
  assert.deepEqual(await readWorktreeFiles(untrackedFails, '/tmp/x'), { kind: 'failed', error: 'git ls-files failed: exit null' });
});

test('real git: tracked and untracked files are listed, ignored ones are not, and the read rewrites no index and runs no hook', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('files-repo');
  box.fixtureGit(repo, 'config', 'core.untrackedCache', 'true');
  box.commitFile(repo, '.gitignore', 'build/\n');
  mkdirSync(path.join(repo, 'build'));
  mkdirSync(path.join(repo, 'my docs'));
  writeFileSync(path.join(repo, 'build', 'out.js'), 'x');
  writeFileSync(path.join(repo, 'my docs', '한글.md'), 'x');
  const marker = path.join(box.dir, 'hook-ran');
  const hook = path.join(repo, '.git', 'hooks', 'post-index-change');
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\n/usr/bin/touch '${marker}'\n`, { mode: 0o755 });
  utimesSync(path.join(repo, 'README.md'), new Date(), new Date(Date.now() + 5000));
  const indexBefore = readFileSync(path.join(repo, '.git', 'index'));

  const read = await readWorktreeFiles(box.git, repo);
  assert.deepEqual(read, { kind: 'read', files: ['.gitignore', 'README.md', 'my docs/한글.md'], truncated: false });
  assert.equal(existsSync(marker), false);
  assert.deepEqual(readFileSync(path.join(repo, '.git', 'index')), indexBefore);
});

test('either read over the git buffer is used as far as it came, without its half-written last path, and marked cut; a path both reads return is listed once', async () => {
  const overBuffer: GitRunner = (command) => Promise.resolve(command === 'trackedFiles' ? { ok: true, stdout: 'tracked.ts\0' } : { ok: false, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stderr: '', stdoutSoFar: 'src/a.ts\0src/b.ts\0src/half-writ' });
  assert.deepEqual(await readWorktreeFiles(overBuffer, '/repos/huge'), { kind: 'read', files: ['src/a.ts', 'src/b.ts', 'tracked.ts'], truncated: true });
  const trackedOverBuffer: GitRunner = (command) => Promise.resolve(command === 'untrackedFiles' ? { ok: true, stdout: 'notes.md\0' } : { ok: false, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stderr: '', stdoutSoFar: 'src/a.ts\0src/half-writ' });
  assert.deepEqual(await readWorktreeFiles(trackedOverBuffer, '/repos/huge'), { kind: 'read', files: ['notes.md', 'src/a.ts'], truncated: true });
  const addedBetweenReads = gitReturning('src/a.ts\0just-added.ts\0', 'just-added.ts\0notes.md\0');
  assert.deepEqual(await readWorktreeFiles(addedBetweenReads, '/repos/x'), { kind: 'read', files: ['just-added.ts', 'notes.md', 'src/a.ts'], truncated: false });
});

test('real git: untracked paths past the 8 MiB buffer come back as a cut list that still holds the tracked file', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('huge-repo');
  const longName = 'n'.repeat(200);
  for (let folder = 0; folder < 45; folder += 1) {
    mkdirSync(path.join(repo, `d${folder}`));
    for (let file = 0; file < 1000; file += 1) writeFileSync(path.join(repo, `d${folder}`, `${longName}-${file}`), '');
  }
  const read = await readWorktreeFiles(box.git, repo);
  assert.equal(read.kind, 'read');
  assert.equal(read.kind === 'read' && read.truncated, true);
  assert.equal(read.kind === 'read' && read.files.length, MAX_WORKTREE_FILES);
  assert.equal(read.kind === 'read' && read.files.includes('README.md'), true);
});

test('a second request for the same worktree while one is running shares that read; a later one reads again', async () => {
  const started: string[] = [];
  let finish: () => void = () => {};
  const read = oneReadAtATime((worktreeId) => {
    started.push(worktreeId);
    return new Promise((resolve) => (finish = () => resolve({ kind: 'read', files: [worktreeId], truncated: false })));
  });
  const first = read('w1');
  const second = read('w1');
  assert.deepEqual(started, ['w1']);
  finish();
  assert.deepEqual(await first, await second);
  void read('w1');
  void read('w2');
  assert.deepEqual(started, ['w1', 'w1', 'w2']);
});
