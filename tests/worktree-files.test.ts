import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitArgv, type GitRunner } from '../src/main/git.ts';
import { oneReadAtATime, readWorktreeFiles } from '../src/main/worktreeFiles.ts';
import { MAX_WORKTREE_FILES } from '../src/shared/worktreeFiles.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

const gitReturning = (stdout: string): GitRunner => () => Promise.resolve({ ok: true, stdout });

test('the file list is one fixed read: tracked and untracked files, ignore rules applied, no optional lock', () => {
  assert.deepEqual(gitArgv('listedFiles'), ['-c', 'core.fsmonitor=false', '--no-optional-locks', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate']);
});

test('paths come back sorted; left out are paths with a control, direction or zero-width character, a double quote or a trailing slash', async () => {
  const listed = ['src/a.ts', 'my docs/한글.md', ' leading space.md', 'bad\nname.txt', 'bad\u001b[31m.txt', 'rtl\u202egnp.exe', 'zero\u200bwidth.ts', 'a" @/etc/passwd b.md', 'nested-repo/'];
  const read = await readWorktreeFiles(gitReturning(`${listed.join('\0')}\0`), '/repos/x');
  assert.deepEqual(read, { kind: 'read', files: [' leading space.md', 'my docs/한글.md', 'src/a.ts'], truncated: false });
});

test('a list over the cap is cut and says so; a list at the cap does not', async () => {
  const names = (count: number) => Array.from({ length: count }, (_, index) => `f${index}`).join('\0');
  const over = await readWorktreeFiles(gitReturning(names(MAX_WORKTREE_FILES + 1)), '/repos/x');
  assert.equal(over.kind === 'read' && over.files.length, 20000);
  assert.equal(over.kind === 'read' && over.truncated, true);
  assert.equal(over.kind === 'read' && over.files.includes('f0'), false);
  assert.equal(over.kind === 'read' && over.files.includes('f20000'), true);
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

test('output over the git buffer is read as far as it came: the half-written last path is dropped and the list says it was cut', async () => {
  const overBuffer: GitRunner = () => Promise.resolve({ ok: false, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stderr: '', stdoutSoFar: 'src/a.ts\0src/b.ts\0src/half-writ' });
  assert.deepEqual(await readWorktreeFiles(overBuffer, '/repos/huge'), { kind: 'read', files: ['src/a.ts', 'src/b.ts'], truncated: true });
});

test('real git: a listing larger than the 8 MiB buffer still comes back as a cut list', async (t) => {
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
