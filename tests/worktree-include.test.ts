import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { copyIncludedFiles, includePlan, readIncludedFiles } from '../src/main/worktreeInclude.ts';
import { GIT_OUTPUT_LIMIT_CODE, type GitRunner } from '../src/main/git.ts';
import { INCLUDED_PATHS_SHOWN, MAX_INCLUDED_BYTES, MAX_INCLUDED_FILES, TOO_LARGE_INCLUDED, TOO_MANY_INCLUDED, includePlanText, unlistedIncludedText } from '../src/shared/worktreeInclude.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

function put(repo: string, file: string, content = 'x\n'): void {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), content);
}

function repoWith(t: test.TestContext, ignore: string, include: string | null): { box: GitSandbox; repo: string } {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  box.commitFile(repo, '.gitignore', ignore);
  if (include !== null) put(repo, '.worktreeinclude', include);
  return { box, repo };
}

function newWorktree(box: GitSandbox, repo: string, branch = 'feat'): string {
  const folder = path.join(box.dir, `web-app-${branch}`);
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', branch, folder);
  return folder;
}

test('the files to copy are the git-ignored files that .worktreeinclude names: a later ! line takes one back, a folder line names the files under it, and a file that is tracked, not ignored or inside another repository is left out', async (t) => {
  const { box, repo } = repoWith(t, '.env\n.env.*\nlocal/\nnode_modules/\n', '# secrets\n.env\n.env.*\n!.env.secret\nlocal/\nconfig/tracked.json\nnotes.txt\n');
  put(repo, 'config/tracked.json');
  box.fixtureGit(repo, 'add', 'config/tracked.json');
  box.fixtureGit(repo, 'commit', '-q', '-m', 'tracked');
  for (const file of ['.env', '.env.local', '.env.secret', 'local/sub/key.json', 'notes.txt', 'node_modules/a/index.js']) put(repo, file);
  mkdirSync(path.join(repo, 'nested'));
  box.fixtureGit(path.join(repo, 'nested'), 'init', '-q');
  put(repo, 'nested/.env');

  assert.deepEqual(await readIncludedFiles(box.git, repo), { kind: 'files', paths: ['.env', '.env.local', 'local/sub/key.json'] });
});

test('a repository with no .worktreeinclude, one that is a symbolic link, and one that names nothing ignored have nothing to copy, and git is not asked when the file is not a regular file', async (t) => {
  const { box, repo } = repoWith(t, '.env\n', null);
  put(repo, '.env');
  const asked: string[] = [];
  const counting: GitRunner = (name, cwd, params) => {
    asked.push(name);
    return box.git(name, cwd, params);
  };
  assert.deepEqual(await readIncludedFiles(counting, repo), { kind: 'none' });

  put(box.dir, 'outside-include', '.env\n');
  symlinkSync(path.join(box.dir, 'outside-include'), path.join(repo, '.worktreeinclude'));
  assert.deepEqual(await readIncludedFiles(counting, repo), { kind: 'none' });
  assert.deepEqual(asked, []);

  rmSync(path.join(repo, '.worktreeinclude'));
  put(repo, '.worktreeinclude', 'README.md\nmissing.txt\n');
  assert.deepEqual(await readIncludedFiles(counting, repo), { kind: 'none' });
});

test('a symbolic link that .worktreeinclude names is not a file to copy', async (t) => {
  const { box, repo } = repoWith(t, '.env\nlinked\n', '.env\nlinked\n');
  put(repo, '.env');
  put(box.dir, 'owner-key', 'key\n');
  symlinkSync(path.join(box.dir, 'owner-key'), path.join(repo, 'linked'));
  assert.deepEqual(await readIncludedFiles(box.git, repo), { kind: 'files', paths: ['.env'] });
});

test('more files than the limit, more bytes than the limit, or a listing git cuts off are refused whole, and a git failure is refused with its line', async (t) => {
  const { box, repo } = repoWith(t, 'cache/\n', 'cache/\n');
  for (let index = 0; index <= MAX_INCLUDED_FILES; index++) put(repo, `cache/${index}.txt`);
  assert.deepEqual(await readIncludedFiles(box.git, repo), { kind: 'refused', reason: TOO_MANY_INCLUDED });
  rmSync(path.join(repo, 'cache/0.txt'));
  const atLimit = await readIncludedFiles(box.git, repo);
  assert.equal(atLimit.kind === 'files' && atLimit.paths.length, MAX_INCLUDED_FILES);

  rmSync(path.join(repo, 'cache'), { recursive: true });
  put(repo, 'cache/at-limit.bin', 'x'.repeat(MAX_INCLUDED_BYTES));
  assert.deepEqual(await readIncludedFiles(box.git, repo), { kind: 'files', paths: ['cache/at-limit.bin'] });
  put(repo, 'cache/one-more.bin', 'x');
  assert.deepEqual(await readIncludedFiles(box.git, repo), { kind: 'refused', reason: TOO_LARGE_INCLUDED });

  const cutOff: GitRunner = async (name, cwd, params) => (name === 'includedFiles' ? { ok: false, code: GIT_OUTPUT_LIMIT_CODE, stderr: '', stdoutSoFar: 'cache/a\0' } : box.git(name, cwd, params));
  assert.deepEqual(await readIncludedFiles(cutOff, repo), { kind: 'refused', reason: TOO_MANY_INCLUDED });
  const failing = (failed: string): GitRunner => async (name, cwd, params) => (name === failed ? { ok: false, code: 128, stderr: 'fatal: broken index\n' } : box.git(name, cwd, params));
  assert.deepEqual(await readIncludedFiles(failing('includedFiles'), repo), { kind: 'refused', reason: 'Could not read what .worktreeinclude names: fatal: broken index' });
  assert.deepEqual(await readIncludedFiles(failing('ignoredFiles'), repo), { kind: 'refused', reason: 'Could not list the git-ignored files: fatal: broken index' });
});

test('the copy keeps the content and the permission bits, makes the folders it needs, and leaves the repository copy in place', async (t) => {
  const { box, repo } = repoWith(t, '.env\nlocal/\n', '.env\nlocal/\n');
  put(repo, '.env', 'TOKEN=invented\n');
  chmodSync(path.join(repo, '.env'), 0o600);
  put(repo, 'local/sub/key.json', '{"k":1}\n');
  const folder = newWorktree(box, repo);

  assert.deepEqual(await copyIncludedFiles(repo, folder, ['.env', 'local/sub/key.json']), { copied: ['.env', 'local/sub/key.json'], skipped: [] });
  assert.equal(readFileSync(path.join(folder, '.env'), 'utf8'), 'TOKEN=invented\n');
  assert.equal(statSync(path.join(folder, '.env')).mode & 0o777, 0o600);
  assert.equal(readFileSync(path.join(folder, 'local/sub/key.json'), 'utf8'), '{"k":1}\n');
  assert.equal(readFileSync(path.join(repo, '.env'), 'utf8'), 'TOKEN=invented\n');
});

test('a file the new worktree already has is not overwritten', async (t) => {
  const { box, repo } = repoWith(t, 'settings.json\n', 'settings.json\n');
  put(repo, 'settings.json', 'from the repository\n');
  const folder = newWorktree(box, repo);
  put(folder, 'settings.json', 'from the branch\n');

  assert.deepEqual(await copyIncludedFiles(repo, folder, ['settings.json']), { copied: [], skipped: [{ path: 'settings.json', reason: 'the new worktree already has this file' }] });
  assert.equal(readFileSync(path.join(folder, 'settings.json'), 'utf8'), 'from the branch\n');
});

test('nothing is written through a folder of the new worktree that is a symbolic link to somewhere else, existing or not', async (t) => {
  const { box, repo } = repoWith(t, 'build/\n', 'build/\n');
  put(repo, 'build/out.txt', 'built\n');
  put(repo, 'build/deep/out.txt', 'built\n');
  const folder = newWorktree(box, repo);
  const elsewhere = path.join(box.dir, 'owner-folder');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, path.join(folder, 'build'));

  const leadsOutside = 'a folder on its path in the new worktree is a symbolic link';
  assert.deepEqual(await copyIncludedFiles(repo, folder, ['build/out.txt', 'build/deep/out.txt']), { copied: [], skipped: [{ path: 'build/out.txt', reason: leadsOutside }, { path: 'build/deep/out.txt', reason: leadsOutside }] });
  assert.deepEqual([existsSync(path.join(elsewhere, 'out.txt')), existsSync(path.join(elsewhere, 'deep'))], [false, false]);

  rmSync(path.join(folder, 'build'));
  symlinkSync(path.join(box.dir, 'not-there'), path.join(folder, 'build'));
  assert.deepEqual(await copyIncludedFiles(repo, folder, ['build/out.txt']), { copied: [], skipped: [{ path: 'build/out.txt', reason: leadsOutside }] });
  assert.equal(existsSync(path.join(box.dir, 'not-there')), false);
});

test('a source swapped for a symbolic link after the listing, a source folder that became a link out of the repository, a folder and a path that climbs out are skipped while the other files are copied', async (t) => {
  const { box, repo } = repoWith(t, '.env\nswapped\nlocal/\n', '.env\nswapped\nlocal/\n');
  put(repo, '.env', 'A=1\n');
  put(box.dir, 'owner-key', 'key\n');
  symlinkSync(path.join(box.dir, 'owner-key'), path.join(repo, 'swapped'));
  put(box.dir, 'owner-local/key.json', 'key\n');
  symlinkSync(path.join(box.dir, 'owner-local'), path.join(repo, 'local'));
  const folder = newWorktree(box, repo);

  const tooLong = 'x'.repeat(5000);
  const result = await copyIncludedFiles(repo, folder, ['swapped', 'local/key.json', 'local', '../outside.txt', tooLong, 'gone.txt', '.env']);
  assert.deepEqual(result.copied, ['.env']);
  assert.deepEqual(result.skipped, [
    { path: 'swapped', reason: 'not a regular file' },
    { path: 'local/key.json', reason: 'a folder on its path is a symbolic link' },
    { path: 'local', reason: 'not a regular file' },
    { path: '../outside.txt', reason: 'not a path inside the repository' },
    { path: tooLong, reason: 'not a path inside the repository' },
    { path: 'gone.txt', reason: 'not a regular file' },
  ]);
  assert.equal(existsSync(path.join(folder, 'swapped')), false);
  assert.equal(lstatSync(path.join(folder, '.env')).isFile(), true);
  assert.equal(existsSync(path.join(box.dir, 'outside.txt')), false);
});

test('nothing is written through a folder of the new worktree that is a symbolic link to another folder of the same worktree, or where the worktree has a file', async (t) => {
  const { box, repo } = repoWith(t, 'cfg/\nlogs/\n', 'cfg/\nlogs/\n');
  put(repo, 'cfg/.env', 'A=1\n');
  put(repo, 'logs/run/out.txt', 'log\n');
  const folder = newWorktree(box, repo);
  mkdirSync(path.join(folder, 'app/cfg'), { recursive: true });
  symlinkSync('app/cfg', path.join(folder, 'cfg'));
  put(folder, 'logs', 'a file named logs\n');

  assert.deepEqual(await copyIncludedFiles(repo, folder, ['cfg/.env', 'logs/run/out.txt']), {
    copied: [],
    skipped: [
      { path: 'cfg/.env', reason: 'a folder on its path in the new worktree is a symbolic link' },
      { path: 'logs/run/out.txt', reason: 'a file in the new worktree is where its folder would be' },
    ],
  });
  assert.equal(existsSync(path.join(folder, 'app/cfg/.env')), false);
  assert.equal(readFileSync(path.join(folder, 'logs'), 'utf8'), 'a file named logs\n');
});

test('a named pipe, a file that cannot be opened and a file larger than what is left of the limit are skipped with the reason, the other files are copied, and a worktree folder that is not there skips every file', async (t) => {
  const { box, repo } = repoWith(t, 'pipe\nlocked.env\nbig.bin\nsmall.env\nlast.env\n', 'pipe\nlocked.env\nbig.bin\nsmall.env\nlast.env\n');
  execFileSync('/usr/bin/mkfifo', [path.join(repo, 'pipe')]);
  put(repo, 'locked.env', 'L=1\n');
  chmodSync(path.join(repo, 'locked.env'), 0o000);
  put(repo, 'small.env', '12345678');
  put(repo, 'big.bin', '123456789');
  put(repo, 'last.env', '123');
  const folder = newWorktree(box, repo);

  assert.deepEqual(await copyIncludedFiles(repo, folder, ['pipe', 'locked.env', 'small.env', 'big.bin', 'last.env'], 10), {
    copied: ['small.env'],
    skipped: [
      { path: 'pipe', reason: 'not a regular file' },
      { path: 'locked.env', reason: 'could not be copied (EACCES)' },
      { path: 'big.bin', reason: 'larger than what is left of the copy limit' },
      { path: 'last.env', reason: 'larger than what is left of the copy limit' },
    ],
  });
  assert.deepEqual([existsSync(path.join(folder, 'pipe')), existsSync(path.join(folder, 'big.bin')), existsSync(path.join(folder, 'last.env'))], [false, false, false]);
  assert.deepEqual(await copyIncludedFiles(repo, folder, ['last.env'], 3), { copied: ['last.env'], skipped: [] });

  const gone = path.join(box.dir, 'no-such-worktree');
  assert.deepEqual(await copyIncludedFiles(repo, gone, ['small.env', 'last.env']), {
    copied: [],
    skipped: [
      { path: 'small.env', reason: 'could not be copied (ENOENT)' },
      { path: 'last.env', reason: 'could not be copied (ENOENT)' },
    ],
  });
  assert.equal(existsSync(gone), false);
});

test('a file is read into a buffer of its own size, not one as large as the copy limit, and a file that grew after its size was read is skipped and not written', async (t) => {
  const { box, repo } = repoWith(t, 'small.env\ngrown.env\n', 'small.env\ngrown.env\n');
  put(repo, 'small.env', 'A=1\n');
  put(repo, 'grown.env', 'B=22222\n');
  const folder = newWorktree(box, repo);

  const allocate = t.mock.method(Buffer, 'alloc');
  assert.deepEqual(await copyIncludedFiles(repo, folder, ['small.env']), { copied: ['small.env'], skipped: [] });
  const largest = Math.max(...allocate.mock.calls.map((call) => Number(call.arguments[0])));
  allocate.mock.restore();
  assert.equal(largest, 'A=1\n'.length + 1);

  const handle = await open(path.join(repo, 'grown.env'), 'r');
  const handlePrototype = Object.getPrototypeOf(handle) as FileHandle;
  const realStat = handlePrototype.stat as (this: FileHandle) => Promise<Stats>;
  await handle.close();
  t.mock.method(handlePrototype, 'stat', async function (this: FileHandle) {
    const stat = await realStat.call(this);
    stat.size = 3;
    return stat;
  });
  assert.deepEqual(await copyIncludedFiles(repo, folder, ['grown.env']), {
    copied: [],
    skipped: [{ path: 'grown.env', reason: 'changed while it was read' }],
  });
  assert.equal(existsSync(path.join(folder, 'grown.env')), false);
});

test('the sheet is told the count and the first paths, or the refusal, and nothing when there is nothing to copy', () => {
  const paths = Array.from({ length: INCLUDED_PATHS_SHOWN + 3 }, (_, index) => `secrets/${index}.env`);
  assert.equal(includePlan({ kind: 'none' }), null);
  assert.deepEqual(includePlan({ kind: 'refused', reason: TOO_MANY_INCLUDED }), { kind: 'refused', reason: TOO_MANY_INCLUDED });
  assert.deepEqual(includePlan({ kind: 'files', paths }), { kind: 'copy', count: INCLUDED_PATHS_SHOWN + 3, paths: paths.slice(0, INCLUDED_PATHS_SHOWN) });

  assert.equal(includePlanText(1), '1 git-ignored file named in .worktreeinclude is copied into the new worktree.');
  assert.equal(includePlanText(11), '11 git-ignored files named in .worktreeinclude are copied into the new worktree.');
  assert.equal(unlistedIncludedText(11, 8), 'and 3 more');
  assert.equal(unlistedIncludedText(8, 8), null);
  assert.equal(TOO_MANY_INCLUDED, '.worktreeinclude names more than 500 git-ignored files. None is copied.');
  assert.equal(TOO_LARGE_INCLUDED, '.worktreeinclude names more than 50 MB of git-ignored files. None is copied.');
});
