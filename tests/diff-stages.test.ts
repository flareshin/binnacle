import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DiffReader, statusStages } from '../src/main/diff.ts';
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

test('status codes: the index column alone is staged, the worktree column alone unstaged, both partly staged, each unmerged code conflicted, and a staged rename stages its source too', () => {
  const stages = statusStages('M  a.ts\0 M b.ts\0MM c.ts\0AM d.ts\0 D e.ts\0D  f.ts\0UU g.ts\0AA h.ts\0DD i.ts\0AU j.ts\0UA k.ts\0DU l.ts\0UD m.ts\0RM new.ts\0old.ts\0C  copy.ts\0origin.ts\0?? fresh.txt\0');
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
    'copy.ts': 'staged',
  });
});

test('the file list groups under Staged, Unstaged, Untracked and Committed with counts, a partly staged file once under Unstaged, and no empty group', () => {
  const file = (filePath: string, stage: DiffFile['stage']): DiffFile => ({ path: filePath, change: stage === 'untracked' ? 'untracked' : 'diffed', stage, added: 1, deleted: 0, binary: false, bodyStamp: null });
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
  const during = await reader.file('w1', 'README.md', false);
  releaseStatus();
  await next;
  assert.equal(during.kind, 'lines', JSON.stringify(during));
});
