import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DiffReader, integrationBase, parseNumstatZ, untrackedPaths } from '../src/main/diff.ts';
import { DIFF_FULL_LINE_CEILING, DIFF_LINE_CAP, diffHeaderText, diffLimitText, emptyDiffText, numstatChanged, patchLineKinds, withoutFileHeader } from '../src/shared/diff.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

function readerFor(box: GitSandbox, worktreePath: string, projectRoot = worktreePath, mainBranch: string | null = 'main') {
  return new DiffReader(box.git, (worktreeId) => (worktreeId === 'w1' ? { worktreePath, projectRoot, mainBranch, recordedBase: null } : null));
}

test('a repo without a remote diffs against its local main, listing tracked changes with counts and untracked files by name', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('solo');
  writeFileSync(path.join(repo, 'README.md'), 'readme\nchanged\n');
  writeFileSync(path.join(repo, 'notes.txt'), 'new\n');
  const reader = readerFor(box, repo);

  const summary = await reader.summary('w1');
  assert.deepEqual(summary, {
    kind: 'read',
    base: 'refs/heads/main',
    files: [
      { path: 'README.md', change: 'diffed', added: 1, deleted: 0, binary: false },
      { path: 'notes.txt', change: 'untracked', added: 0, deleted: 0, binary: false },
    ],
    added: 1,
    deleted: 0,
  });
  assert.equal(diffHeaderText(summary), 'DIFF vs main · 2 files +1 −0 · 1 untracked, lines not counted');

  const file = await reader.file('w1', 'README.md', false);
  assert.equal(file.kind, 'lines');
  assert.ok(file.kind === 'lines' && file.lines.includes('+changed'));
  assert.deepEqual(await reader.file('w1', 'notes.txt', false), { kind: 'untracked', path: 'notes.txt' });
});

test('a staged binary file is listed as binary and its diff is the binary line, not bytes', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('bin');
  writeFileSync(path.join(repo, 'logo.bin'), Buffer.from([0, 1, 2, 0, 255, 0]));
  box.fixtureGit(repo, 'add', 'logo.bin');
  const reader = readerFor(box, repo);
  const summary = await reader.summary('w1');
  assert.ok(summary.kind === 'read');
  assert.deepEqual(summary.files, [{ path: 'logo.bin', change: 'diffed', added: 0, deleted: 0, binary: true }]);
  assert.deepEqual(await reader.file('w1', 'logo.bin', false), { kind: 'binary', path: 'logo.bin' });
});

test('a clean worktree reads as an empty list, and the empty text names the base', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('clean');
  const summary = await readerFor(box, repo).summary('w1');
  assert.deepEqual(summary, { kind: 'read', base: 'refs/heads/main', files: [], added: 0, deleted: 0 });
  assert.equal(emptyDiffText('refs/heads/main'), 'No changes against main');
  assert.equal(emptyDiffText('refs/remotes/origin/main'), 'No changes against origin/main');
});

test('a clone diffs against origin/HEAD from the merge base, so newer upstream commits do not show as deletions', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, 'clone');
  const clone = path.join(box.dir, 'clone');
  box.commitFile(upstream, 'later.txt', 'upstream moved ahead\n');
  box.fixtureGit(clone, 'fetch', '-q');
  writeFileSync(path.join(clone, 'README.md'), 'readme\nlocal\n');

  const head = await box.git('originHead', clone);
  assert.deepEqual(head, { ok: true, stdout: 'origin/main\n' });
  const summary = await readerFor(box, clone).summary('w1');
  assert.ok(summary.kind === 'read', JSON.stringify(summary));
  assert.equal(summary.base, 'refs/remotes/origin/main');
  assert.deepEqual(summary.files.map((file) => file.path), ['README.md']);
});

test('without origin/HEAD the base falls back to origin/main', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, 'clone');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(clone, 'remote', 'set-head', 'origin', '-d');
  assert.deepEqual(await integrationBase(box.git, clone, 'main'), { ok: true, base: 'refs/remotes/origin/main' });
});

test('a local repo whose only branch is the main worktree branch uses that branch, and none at all is a failure', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('trunk');
  box.fixtureGit(repo, 'branch', '-m', 'main', 'trunk');
  assert.deepEqual(await integrationBase(box.git, repo, 'trunk'), { ok: true, base: 'refs/heads/trunk' });
  const failed = await readerFor(box, repo, repo, null).summary('w1');
  assert.deepEqual(failed, { kind: 'failed', base: null, error: 'No local default branch (main or master) to diff against' });
});

test('a worktree with no merge base is a failure with git\'s reason, never the empty diff', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('orphan');
  box.fixtureGit(repo, 'checkout', '-q', '--orphan', 'other');
  box.commitFile(repo, 'other.txt', 'unrelated\n');
  const summary = await readerFor(box, repo).summary('w1');
  assert.equal(summary.kind, 'failed');
  assert.ok(summary.kind === 'failed' && summary.base === 'refs/heads/main' && /git diff failed: .+/.test(summary.error), JSON.stringify(summary));
});

test('only a file from the last list can be diffed, and its name is a literal path, not pathspec magic', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('magic');
  box.commitFile(repo, ':(glob)*', 'one\n');
  box.commitFile(repo, 'other.txt', 'two\n');
  writeFileSync(path.join(repo, ':(glob)*'), 'one\nmore\n');
  writeFileSync(path.join(repo, 'other.txt'), 'two\nmore\n');
  const reader = readerFor(box, repo);

  assert.deepEqual(await reader.file('w1', 'other.txt', false), {
    kind: 'failed',
    path: 'other.txt',
    error: 'This file is not in the last diff list; refresh the diff',
  });
  await reader.summary('w1');
  const magic = await reader.file('w1', ':(glob)*', false);
  assert.ok(magic.kind === 'lines');
  assert.equal(magic.lines.filter((line) => line.startsWith('diff --git ')).length, 1);
  assert.equal(magic.lines.some((line) => line.includes('other.txt')), false);
  assert.deepEqual(await reader.file('w1', '/etc/passwd', false), { kind: 'failed', path: '/etc/passwd', error: 'This file is not in the last diff list; refresh the diff' });
});

test('a file diff longer than the cap shows the first 2000 lines until the full diff is asked for', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('big');
  writeFileSync(path.join(repo, 'big.txt'), Array.from({ length: 2500 }, (_, index) => `line ${index}`).join('\n') + '\n');
  box.fixtureGit(repo, 'add', 'big.txt');
  const reader = readerFor(box, repo);
  await reader.summary('w1');

  const capped = await reader.file('w1', 'big.txt', false);
  assert.ok(capped.kind === 'lines');
  assert.equal(DIFF_LINE_CAP, 2000);
  assert.equal(capped.lines.length, 2000);
  assert.equal(capped.limit, 'preview');
  assert.ok(capped.totalLines > 2500);

  const full = await reader.file('w1', 'big.txt', true);
  assert.ok(full.kind === 'lines');
  assert.equal(full.limit, null);
  assert.equal(full.lines.length, capped.totalLines);
});

test('an unknown worktree is a failure', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  assert.deepEqual(await readerFor(box, box.dir).summary('w9'), { kind: 'failed', base: null, error: 'Unknown worktree' });
});

test('numstat and status parsing: binary dashes, tabs in names, renames skip their source', () => {
  assert.deepEqual(parseNumstatZ('3\t1\ta.ts\0-\t-\tlogo.png\x000\t2\tname\twith tab\0'), [
    { path: 'a.ts', change: 'diffed', added: 3, deleted: 1, binary: false },
    { path: 'logo.png', change: 'diffed', added: 0, deleted: 0, binary: true },
    { path: 'name\twith tab', change: 'diffed', added: 0, deleted: 2, binary: false },
  ]);
  assert.deepEqual(untrackedPaths(' M a.ts\0R  new.ts\0old.ts\0?? fresh.txt\0?? dir/x\0'), ['fresh.txt', 'dir/x']);
});

test('patch lines: header lines are meta, and + and - count only inside hunks', () => {
  const lines = ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1 +1,2 @@', ' same', '-old', '+new', '++plus'];
  assert.deepEqual(patchLineKinds(lines), ['meta', 'meta', 'meta', 'hunk', 'context', 'deleted', 'added', 'added']);
});

test('a worktree with a recorded base diffs against that base, not the default branch', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('recorded');
  box.fixtureGit(repo, 'branch', 'release');
  box.commitFile(repo, 'later.txt', 'on main only\n');
  const reader = new DiffReader(box.git, (worktreeId) => (worktreeId === 'w1' ? { worktreePath: repo, projectRoot: repo, mainBranch: 'main', recordedBase: 'refs/heads/release' } : null));
  const summary = await reader.summary('w1');
  assert.deepEqual(summary, {
    kind: 'read',
    base: 'refs/heads/release',
    files: [{ path: 'later.txt', change: 'diffed', added: 1, deleted: 0, binary: false }],
    added: 1,
    deleted: 0,
  });
});

test('the full file diff stops at a hard ceiling of 20000 lines and says so', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('huge');
  writeFileSync(path.join(repo, 'huge.txt'), Array.from({ length: 25000 }, (_, index) => `line ${index}`).join('\n') + '\n');
  box.fixtureGit(repo, 'add', 'huge.txt');
  const reader = readerFor(box, repo);
  await reader.summary('w1');
  const full = await reader.file('w1', 'huge.txt', true);
  assert.ok(full.kind === 'lines');
  assert.equal(DIFF_FULL_LINE_CEILING, 20000);
  assert.equal(full.lines.length, 20000);
  assert.equal(full.limit, 'ceiling');
  assert.ok(full.totalLines > 25000);
  assert.equal(diffLimitText(full), `Showing the first 20000 of ${full.totalLines} lines; binnacle shows no more than 20000 lines of one file.`);
  assert.equal(diffLimitText({ ...full, lines: full.lines.slice(0, 2000), limit: 'preview' }), `Showing the first 2000 of ${full.totalLines} lines.`);
});

test('a refresh re-reads an open file diff only when its numstat changed', () => {
  const file = { path: 'a.ts', change: 'diffed' as const, added: 3, deleted: 1, binary: false };
  assert.equal(numstatChanged(file, { ...file }), false);
  assert.equal(numstatChanged(file, { ...file, added: 4 }), true);
  assert.equal(numstatChanged(file, { ...file, deleted: 0 }), true);
  assert.equal(numstatChanged(file, { ...file, binary: true }), true);
  assert.equal(numstatChanged(undefined, file), true);
});

test('a file diff is shown without git\'s four file header lines, and keeps rename, mode and hunk lines that look like them', () => {
  const lines = ['diff --git a/a.txt b/a.txt', 'index 1..2 100644', '--- a/a.txt', '+++ b/a.txt', '@@ -1,3 +1,3 @@', ' keep', '--- was a dashed line', '+++ is a plussed line', 'index of the book'];
  const shown = withoutFileHeader(lines);
  assert.deepEqual(shown.lines, ['@@ -1,3 +1,3 @@', ' keep', '--- was a dashed line', '+++ is a plussed line', 'index of the book']);
  assert.deepEqual(shown.kinds, ['hunk', 'context', 'deleted', 'added', 'context']);
  assert.equal(shown.hidden, 4);

  const renamed = withoutFileHeader(['diff --git a/old.txt b/new.txt', 'similarity index 100%', 'rename from old.txt', 'rename to new.txt']);
  assert.deepEqual(renamed.lines, ['similarity index 100%', 'rename from old.txt', 'rename to new.txt']);
  assert.equal(renamed.hidden, 1);

  const modeOnly = withoutFileHeader(['diff --git a/run.sh b/run.sh', 'old mode 100644', 'new mode 100755']);
  assert.deepEqual(modeOnly.lines, ['old mode 100644', 'new mode 100755']);

  const headerOnly = withoutFileHeader(['diff --git a/a.txt b/a.txt', 'index 1..2 100644']);
  assert.deepEqual(headerOnly, { lines: ['diff --git a/a.txt b/a.txt', 'index 1..2 100644'], kinds: ['meta', 'meta'], hidden: 0 });
});

test('the diff header counts untracked files apart, since their lines are not in the totals', () => {
  const file = (path: string, change: string) => ({ path, added: 0, deleted: 0, binary: false, change });
  assert.equal(diffHeaderText({ kind: 'read', base: 'refs/remotes/origin/main', added: 2, deleted: 1, files: [file('a', 'modified'), file('b', 'untracked'), file('c', 'untracked')] } as never), 'DIFF vs origin/main · 3 files +2 −1 · 2 untracked, lines not counted');
  assert.equal(diffHeaderText({ kind: 'read', base: 'refs/heads/main', added: 2, deleted: 1, files: [file('a', 'modified')] } as never), 'DIFF vs main · 1 file +2 −1');
});
