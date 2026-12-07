import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitArgv, type GitRunner } from '../src/main/git.ts';
import { readWorktreeFiles } from '../src/main/worktreeFiles.ts';
import { MAX_WORKTREE_FILES } from '../src/shared/worktreeFiles.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

const gitReturning = (stdout: string): GitRunner => () => Promise.resolve({ ok: true, stdout });

test('the file list is one fixed read: tracked and untracked files, ignore rules applied, no optional lock', () => {
  assert.deepEqual(gitArgv('listedFiles'), ['-c', 'core.fsmonitor=false', '--no-optional-locks', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate']);
});

test('paths come back sorted; a path with a control character is left out', async () => {
  const read = await readWorktreeFiles(gitReturning('src/a.ts\0my docs/한글.md\0bad\nname.txt\0bad\u001b[31m.txt\0'), '/repos/x');
  assert.deepEqual(read, { kind: 'read', files: ['my docs/한글.md', 'src/a.ts'], truncated: false });
});

test('a list over the cap is cut and says so; a list at the cap does not', async () => {
  const names = (count: number) => Array.from({ length: count }, (_, index) => `f${index}`).join('\0');
  const over = await readWorktreeFiles(gitReturning(names(MAX_WORKTREE_FILES + 1)), '/repos/x');
  assert.equal(over.kind === 'read' && over.files.length, 20000);
  assert.equal(over.kind === 'read' && over.truncated, true);
  const exact = await readWorktreeFiles(gitReturning(names(MAX_WORKTREE_FILES)), '/repos/x');
  assert.equal(exact.kind === 'read' && exact.truncated, false);
});

test('an unknown worktree and a failed git call both read as failed, with the git line', async () => {
  const neverCalled: GitRunner = () => Promise.reject(new Error('git must not run'));
  assert.deepEqual(await readWorktreeFiles(neverCalled, null), { kind: 'failed', error: 'Unknown worktree' });
  const failing: GitRunner = () => Promise.resolve({ ok: false, code: 128, stderr: 'fatal: not a git repository\n' });
  assert.deepEqual(await readWorktreeFiles(failing, '/tmp/x'), { kind: 'failed', error: 'git ls-files failed: fatal: not a git repository' });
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
