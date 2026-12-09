import assert from 'node:assert/strict';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { deletedPaths, DiffReader, statusStages } from '../src/main/diff.ts';
import type { GitRunner } from '../src/main/git.ts';
import type { DiffFile } from '../src/shared/diff.ts';
import { fileGroups } from '../src/renderer/state/diffList.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

function readerFor(git: GitRunner, worktreePath: string) {
  return new DiffReader(git, (worktreeId) => (worktreeId === 'w1' ? { worktreePath, projectRoot: worktreePath, mainBranch: 'main', recordedBase: null } : null));
}

function featureRepo(box: GitSandbox): string {
  const repo = box.initRepo('stages');
  for (const name of ['staged.txt', 'unstaged.txt', 'both.txt', 'moved.txt', 'gone.txt']) box.commitFile(repo, name, 'one\n');
  box.fixtureGit(repo, 'checkout', '-q', '-b', 'feature');
  box.commitFile(repo, 'committed.txt', 'on the branch\n');
  writeFileSync(path.join(repo, 'staged.txt'), 'one\nstaged\n');
  box.fixtureGit(repo, 'add', 'staged.txt');
  writeFileSync(path.join(repo, 'unstaged.txt'), 'one\nunstaged\n');
  writeFileSync(path.join(repo, 'both.txt'), 'one\nstaged\n');
  box.fixtureGit(repo, 'add', 'both.txt');
  writeFileSync(path.join(repo, 'both.txt'), 'one\nstaged\nthen more\n');
  box.fixtureGit(repo, 'mv', 'moved.txt', 'renamed.txt');
  box.fixtureGit(repo, 'rm', '-q', 'gone.txt');
  writeFileSync(path.join(repo, 'fresh.txt'), 'new\n');
  return repo;
}

test('each listed file carries the stage git status gives it, and main lists staged, unstaged, untracked, then committed files', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = featureRepo(box);
  const summary = await readerFor(box.git, repo).summary('w1');
  assert.ok(summary.kind === 'read', JSON.stringify(summary));
  assert.deepEqual(
    summary.files.map((file) => `${file.stage} ${file.change} ${file.path}`),
    [
      'staged diffed gone.txt',
      'staged diffed moved.txt',
      'staged diffed renamed.txt',
      'staged diffed staged.txt',
      'partly-staged diffed both.txt',
      'unstaged diffed unstaged.txt',
      'untracked untracked fresh.txt',
      'committed diffed committed.txt',
    ],
  );
});

test('a file left conflicted by a merge is listed as conflicted, under Unstaged', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('merging');
  box.commitFile(repo, 'keep.txt', 'one\n');
  box.fixtureGit(repo, 'checkout', '-q', '-b', 'other');
  box.commitFile(repo, 'keep.txt', 'other\n');
  box.fixtureGit(repo, 'checkout', '-q', 'main');
  box.commitFile(repo, 'keep.txt', 'mine\n');
  assert.throws(() => box.fixtureGit(repo, 'merge', '-q', 'other'));
  const summary = await readerFor(box.git, repo).summary('w1');
  assert.ok(summary.kind === 'read', JSON.stringify(summary));
  assert.deepEqual(summary.files.map((file) => `${file.stage} ${file.path}`), ['conflicted keep.txt']);
  assert.deepEqual(fileGroups(summary.files).map((group) => group.heading), ['Unstaged']);
});

test('status codes: the index column alone is staged, the worktree column alone unstaged, both partly staged, each unmerged code conflicted, and a rename gives its source the stage of the column it is in', () => {
  const stages = statusStages('M  a.ts\0 M b.ts\0MM c.ts\0AM d.ts\0 D e.ts\0D  f.ts\0UU g.ts\0AA h.ts\0DD i.ts\0AU j.ts\0UA k.ts\0DU l.ts\0UD m.ts\0RM new.ts\0old.ts\0 R moved-unstaged.ts\0left-unstaged.ts\0C  copy.ts\0origin.ts\0?? fresh.txt\0');
  assert.deepEqual(Object.fromEntries(stages), {
    'a.ts': 'staged',
    'b.ts': 'unstaged',
    'c.ts': 'partly-staged',
    'd.ts': 'partly-staged',
    'e.ts': 'unstaged',
    'f.ts': 'staged',
    'g.ts': 'conflicted',
    'h.ts': 'conflicted',
    'i.ts': 'conflicted',
    'j.ts': 'conflicted',
    'k.ts': 'conflicted',
    'l.ts': 'conflicted',
    'm.ts': 'conflicted',
    'new.ts': 'partly-staged',
    'old.ts': 'staged',
    'moved-unstaged.ts': 'unstaged',
    'left-unstaged.ts': 'unstaged',
    'copy.ts': 'staged',
  });
});

test('the file list groups under Staged, Unstaged, Untracked and Committed with counts, a partly staged file once under Unstaged, and no empty group', () => {
  const file = (filePath: string, stage: DiffFile['stage']): DiffFile => ({ path: filePath, change: stage === 'untracked' ? 'untracked' : 'diffed', stage, deletion: false, added: 1, deleted: 0, binary: false, bodyStamp: null });
  const groups = fileGroups([file('s', 'staged'), file('p', 'partly-staged'), file('u', 'unstaged'), file('n', 'untracked'), file('c', 'committed')]);
  assert.deepEqual(
    groups.map((group) => [group.heading, group.files.map((listed) => listed.path)]),
    [
      ['Staged', ['s']],
      ['Unstaged', ['p', 'u']],
      ['Untracked', ['n']],
      ['Committed', ['c']],
    ],
  );
  assert.deepEqual(
    fileGroups([file('n', 'untracked')]).map((group) => group.heading),
    ['Untracked'],
  );
});

test('a file asked for while the next summary is still being read is diffed from the list before it, not refused', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('listing');
  writeFileSync(path.join(repo, 'README.md'), 'readme\nchanged\n');
  let releaseStatus = () => {};
  const released = new Promise<void>((resolve) => (releaseStatus = resolve));
  let markHeld = () => {};
  const statusHeld = new Promise<void>((resolve) => (markHeld = resolve));
  let holdStatus = false;
  const git: GitRunner = async (command, cwd, params) => {
    if (command === 'changedFiles' && holdStatus) {
      markHeld();
      await released;
    }
    return box.git(command, cwd, params);
  };
  const reader = readerFor(git, repo);
  await reader.summary('w1');
  holdStatus = true;
  const next = reader.summary('w1');
  await statusHeld;
  const during = await reader.file('w1', 'README.md', 'diffed', false);
  releaseStatus();
  await next;
  assert.equal(during.kind, 'lines', JSON.stringify(during));
});

test('real git: a file removed from the index but kept on disk is listed as a staged deletion and as untracked, and each entry reads its own body', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('kept');
  box.commitFile(repo, 'kept.txt', 'one\ntwo\n');
  box.fixtureGit(repo, 'checkout', '-q', '-b', 'feature');
  box.fixtureGit(repo, 'rm', '-q', '--cached', 'kept.txt');
  writeFileSync(path.join(repo, 'kept.txt'), 'one\ntwo\nthree\n');
  const reader = readerFor(box.git, repo);
  const summary = await reader.summary('w1');
  assert.ok(summary.kind === 'read', JSON.stringify(summary));
  assert.deepEqual(
    summary.files.map((file) => `${file.stage} ${file.change} ${file.path}`),
    ['staged diffed kept.txt', 'untracked untracked kept.txt'],
  );

  const staged = await reader.file('w1', 'kept.txt', 'diffed', false);
  assert.ok(staged.kind === 'lines', JSON.stringify(staged));
  assert.deepEqual(staged.lines.slice(-3), ['@@ -1,2 +0,0 @@', '-one', '-two']);
  assert.deepEqual(await reader.file('w1', 'kept.txt', 'untracked', false), { kind: 'lines', path: 'kept.txt', lines: ['@@ -0,0 +1,3 @@', '+one', '+two', '+three'], totalLines: 4, limit: null, notShown: { added: 0, deleted: 0 } });
});

test('real git: a deleted file is marked a deletion whether the deletion is staged, unstaged or under a staged change, and a staged rename marks its source', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('deletions');
  for (const name of ['gone.txt', 'moved.txt', 'unstaged-gone.txt', 'staged-then-gone.txt', 'kept.txt']) box.commitFile(repo, name, 'one\n');
  box.fixtureGit(repo, 'checkout', '-q', '-b', 'feature');
  box.fixtureGit(repo, 'rm', '-q', 'gone.txt');
  box.fixtureGit(repo, 'mv', 'moved.txt', 'renamed.txt');
  writeFileSync(path.join(repo, 'kept.txt'), 'one\nchanged\n');
  rmSync(path.join(repo, 'unstaged-gone.txt'));
  writeFileSync(path.join(repo, 'staged-then-gone.txt'), 'one\nstaged\n');
  box.fixtureGit(repo, 'add', 'staged-then-gone.txt');
  rmSync(path.join(repo, 'staged-then-gone.txt'));
  const summary = await readerFor(box.git, repo).summary('w1');
  assert.ok(summary.kind === 'read', JSON.stringify(summary));
  assert.deepEqual(
    summary.files.map((file) => `${file.stage} ${file.path} ${file.deletion ? 'deletion' : 'kept'}`),
    ['staged gone.txt deletion', 'staged moved.txt deletion', 'staged renamed.txt kept', 'unstaged kept.txt kept', 'partly-staged staged-then-gone.txt deletion', 'unstaged unstaged-gone.txt deletion'],
  );
});

test('real git: a file renamed in the working tree, its new name added with intent only, lists the old name as an unstaged deletion', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('worktree-rename');
  box.commitFile(repo, 'before.txt', 'one\ntwo\nthree\n');
  box.fixtureGit(repo, 'checkout', '-q', '-b', 'feature');
  renameSync(path.join(repo, 'before.txt'), path.join(repo, 'after.txt'));
  box.fixtureGit(repo, 'add', '-N', 'after.txt');
  const summary = await readerFor(box.git, repo).summary('w1');
  assert.ok(summary.kind === 'read', JSON.stringify(summary));
  assert.deepEqual(
    summary.files.map((file) => `${file.stage} ${file.path} ${file.deletion ? 'deletion' : 'kept'} +${file.added} -${file.deleted}`),
    ['unstaged after.txt kept +3 -0', 'unstaged before.txt deletion +0 -3'],
  );
});

test('status codes: a D in either column is a deletion, an unmerged code is not, and a rename in either column deletes its source', () => {
  const deleted = deletedPaths('D  a.ts\0 D b.ts\0MD c.ts\0AD d.ts\0M  e.ts\0 M f.ts\0DD g.ts\0UD h.ts\0DU i.ts\0RM new.ts\0old.ts\0RD gone-new.ts\0gone-old.ts\0 R moved-unstaged.ts\0left-unstaged.ts\0C  copy.ts\0origin.ts\0?? fresh.txt\0');
  assert.deepEqual([...deleted], ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'old.ts', 'gone-new.ts', 'gone-old.ts', 'left-unstaged.ts']);
});
