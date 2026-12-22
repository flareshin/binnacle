import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ARTIFACT_REFUSALS } from '../src/main/artifactFile.ts';
import { compareNaturally, DiffReader, FILE_NOT_ON_DISK, FINDER_FAILED, integrationBase, parseNumstatZ, showDiffFileInFinder, UNSTAMPED_PATH, untrackedPaths, withBodyStamp } from '../src/main/diff.ts';
import {
  CHANGED_PART_MAX_LINE_CHARS,
  changedParts,
  DIFF_FULL_LINE_CEILING,
  DIFF_LINE_CAP,
  diffHeaderText,
  diffLimitText,
  isMissingOnDisk,
  emptyDiffText,
  listedFileChanged,
  NO_NEWLINE_MARKER,
  patchLineKinds,
  patchRows,
  UNTRACKED_DIFF_MAX_BYTES,
  untrackedPatchLines,
  withoutFileHeader,
  type DiffSummary,
} from '../src/shared/diff.ts';
import { createWorktree } from '../src/main/worktreeOps.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';
import { stageMarkText } from '../src/renderer/state/diffList.ts';
import { openFileOnRefresh } from '../src/renderer/state/diffSections.ts';
import type { GitRunner } from '../src/main/git.ts';

function readerFor(box: GitSandbox, worktreePath: string, projectRoot = worktreePath, mainBranch: string | null = 'main') {
  return new DiffReader(box.git, (worktreeId) => (worktreeId === 'w1' ? { worktreePath, projectRoot, mainBranch, recordedBase: null } : null));
}

const STAT_STAMP = /^\d+:\d+:\d+$/;

function withoutStamps(summary: DiffSummary): unknown {
  if (summary.kind !== 'read') return summary;
  for (const file of summary.files) {
    assert.match(file.bodyStamp ?? '', STAT_STAMP, `${file.path} carries a stat stamp`);
  }
  return { ...summary, files: summary.files.map(({ bodyStamp: _stamp, ...file }) => file) };
}

test('diff rows distinguish links and executable bit changes even with zero changed lines', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('modes');
  box.fixtureGit(repo, 'config', 'core.filemode', 'true');
  const link = '1\t2\talias\nname';
  chmodSync(path.join(repo, 'README.md'), 0o755);
  symlinkSync('README.md', path.join(repo, link));
  box.fixtureGit(repo, 'add', link);
  const reader = readerFor(box, repo);
  const added = await reader.summary('w1');
  assert.ok(added.kind === 'read');
  assert.deepEqual(added.files.map((file) => [file.path, stageMarkText(file), file.added, file.deleted]), [
    [link, 'symlink', 1, 0],
    ['README.md', 'mode +x', 0, 0],
  ]);

  box.fixtureGit(repo, 'add', 'README.md');
  box.fixtureGit(repo, 'commit', '-qm', 'add link and executable');
  chmodSync(path.join(repo, 'README.md'), 0o644);
  rmSync(path.join(repo, link));
  const removed = await reader.summary('w1');
  assert.ok(removed.kind === 'read');
  assert.deepEqual(removed.files.map(stageMarkText), ['deleted · symlink', 'mode −x']);
  writeFileSync(path.join(repo, link), 'ordinary file\n');
  const replaced = await reader.summary('w1');
  assert.ok(replaced.kind === 'read');
  assert.deepEqual(replaced.files.map(stageMarkText), ['was symlink', 'mode −x']);
});

test('a repo without a remote diffs against its local main, listing tracked changes with counts and untracked files by name with their content', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('solo');
  writeFileSync(path.join(repo, 'README.md'), 'readme\nchanged\n');
  writeFileSync(path.join(repo, 'notes.txt'), 'new\n');
  const reader = readerFor(box, repo);

  const summary = await reader.summary('w1');
  assert.deepEqual(withoutStamps(summary), {
    kind: 'read',
    base: 'refs/heads/main',
    files: [
      { path: 'README.md', change: 'diffed', stage: 'unstaged', deletion: false, added: 1, deleted: 0, binary: false },
      { path: 'notes.txt', change: 'untracked', stage: 'untracked', deletion: false, added: 0, deleted: 0, binary: false },
    ],
    added: 1,
    deleted: 0,
  });
  assert.equal(diffHeaderText(summary), 'DIFF vs main · 2 files +1 −0 · 1 untracked, lines not counted');

  const file = await reader.file('w1', 'README.md', 'diffed', false);
  assert.equal(file.kind, 'lines');
  assert.ok(file.kind === 'lines' && file.lines.includes('+changed'));
  assert.deepEqual(await reader.file('w1', 'notes.txt', 'untracked', false), { kind: 'lines', path: 'notes.txt', lines: ['@@ -0,0 +1 @@', '+new'], totalLines: 2, limit: null, notShown: { added: 0, deleted: 0 } });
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
  assert.deepEqual(withoutStamps(summary), { ...summary, files: [{ path: 'logo.bin', change: 'diffed', stage: 'staged', deletion: false, added: 0, deleted: 0, binary: true }] });
  assert.deepEqual(await reader.file('w1', 'logo.bin', 'diffed', false), { kind: 'binary', path: 'logo.bin' });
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

test('an origin/HEAD naming a branch git would refuse as a base says so in a plain sentence naming the branch, not an internal error and not a silent fallback to origin/main', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  box.fixtureGit(upstream, 'branch', 'release,1');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, 'clone');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(clone, 'remote', 'set-head', 'origin', 'release,1');
  assert.deepEqual(await integrationBase(box.git, clone, 'main'), {
    ok: false,
    error: 'origin/release,1 is the base branch, and binnacle diffs only against a name made of letters, digits, ".", "_", "-" and "/", with no part between slashes starting with "." or "-", 187 characters at most.',
  });
});

test('a repo with no remote whose only branch has a name git would refuse as a base reads as a failure that names the branch and why, never the git parameter guard', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('odd');
  box.fixtureGit(repo, 'branch', '-m', 'main', 'release,1');
  writeFileSync(path.join(repo, 'README.md'), 'readme\nchanged\n');
  const summary = await readerFor(box, repo, repo, 'release,1').summary('w1');
  assert.deepEqual(summary, {
    kind: 'failed',
    base: null,
    error: 'release,1 is the base branch, and binnacle diffs only against a name made of letters, digits, ".", "_", "-" and "/", with no part between slashes starting with "." or "-", 189 characters at most.',
  });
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

test('the diff of a worktree whose folder is gone says the folder is not there', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('present');
  const gone = path.join(box.dir, 'gone');
  assert.deepEqual(await readerFor(box, gone, repo).summary('w1'), { kind: 'failed', base: 'refs/heads/main', error: 'The folder is not there' });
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

  assert.deepEqual(await reader.file('w1', 'other.txt', 'diffed', false), {
    kind: 'failed',
    path: 'other.txt',
    error: 'This file is not in the last diff list; refresh the diff',
  });
  await reader.summary('w1');
  const magic = await reader.file('w1', ':(glob)*', 'diffed', false);
  assert.ok(magic.kind === 'lines');
  assert.equal(magic.lines.filter((line) => line.startsWith('diff --git ')).length, 1);
  assert.equal(magic.lines.some((line) => line.includes('other.txt')), false);
  assert.deepEqual(await reader.file('w1', '/etc/passwd', 'diffed', false), { kind: 'failed', path: '/etc/passwd', error: 'This file is not in the last diff list; refresh the diff' });
});

test('a file diff longer than the cap shows the first 2000 lines until the full diff is asked for', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('big');
  writeFileSync(path.join(repo, 'big.txt'), Array.from({ length: 2500 }, (_, index) => `line ${index}`).join('\n') + '\n');
  box.fixtureGit(repo, 'add', 'big.txt');
  const reader = readerFor(box, repo);
  await reader.summary('w1');

  const capped = await reader.file('w1', 'big.txt', 'diffed', false);
  assert.ok(capped.kind === 'lines');
  assert.equal(DIFF_LINE_CAP, 2000);
  assert.equal(capped.lines.length, 2000);
  assert.equal(capped.limit, 'preview');
  assert.ok(capped.totalLines > 2500);

  const full = await reader.file('w1', 'big.txt', 'diffed', true);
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
  assert.deepEqual(withoutStamps(summary), {
    kind: 'read',
    base: 'refs/heads/release',
    files: [{ path: 'later.txt', change: 'diffed', stage: 'committed', deletion: false, added: 1, deleted: 0, binary: false }],
    added: 1,
    deleted: 0,
  });
});

test('real git: once the branch a worktree was started from is deleted, its diff is read against the default branch, and against the recorded base again when that branch is back', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const upstream = box.initRepo('upstream');
  box.fixtureGit(upstream, 'checkout', '-q', '-b', 'feature-a');
  box.commitFile(upstream, 'a.txt', 'one\n');
  box.fixtureGit(upstream, 'checkout', '-q', 'main');
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '-q', upstream, clone);
  const created = await createWorktree(box.git, existsSync, { root: clone, base: 'origin/feature-a', branch: 'stacked' });
  assert.ok(created.ok);
  box.commitFile(created.path, 'b.txt', 'two\n');
  const reader = new DiffReader(box.git, () => ({ worktreePath: created.path, projectRoot: clone, mainBranch: 'main', recordedBase: created.baseRef }));
  const read = async () => {
    const summary = await reader.summary('w1');
    return summary.kind === 'read' ? { base: summary.base, files: summary.files.map((file) => file.path) } : summary;
  };
  const started = { base: 'refs/remotes/origin/feature-a', files: ['b.txt'] };
  assert.deepEqual(await read(), started);

  box.fixtureGit(upstream, 'branch', '-q', '-D', 'feature-a');
  box.fixtureGit(clone, 'fetch', '-q', '--prune', 'origin');
  assert.deepEqual(await read(), { base: 'refs/remotes/origin/main', files: ['a.txt', 'b.txt'] });
  assert.equal((await reader.file('w1', 'a.txt', 'diffed', false)).kind, 'lines');

  box.fixtureGit(clone, 'update-ref', 'refs/remotes/origin/feature-a', 'stacked~1');
  assert.deepEqual(await read(), started);
});

test('a recorded base git could not look up for another reason is not replaced by the default branch', async () => {
  const asked: string[] = [];
  const git: GitRunner = async (command) => {
    asked.push(command);
    return { ok: false, code: 128, stderr: 'fatal: broken repository\n' };
  };
  const reader = new DiffReader(git, () => ({ worktreePath: '/work/tree', projectRoot: '/work/tree', mainBranch: 'main', recordedBase: 'refs/remotes/origin/feature-a' }));
  assert.deepEqual(await reader.summary('w1'), { kind: 'failed', base: 'refs/remotes/origin/feature-a', error: 'git diff failed: fatal: broken repository' });
  assert.deepEqual(asked, ['baseExists', 'diffNumstat']);
});

test('the full file diff stops at a hard ceiling of 20000 lines and says so', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('huge');
  writeFileSync(path.join(repo, 'huge.txt'), Array.from({ length: 25000 }, (_, index) => `line ${index}`).join('\n') + '\n');
  box.fixtureGit(repo, 'add', 'huge.txt');
  const reader = readerFor(box, repo);
  await reader.summary('w1');
  const full = await reader.file('w1', 'huge.txt', 'diffed', true);
  assert.ok(full.kind === 'lines');
  assert.equal(DIFF_FULL_LINE_CEILING, 20000);
  assert.equal(full.lines.length, 20000);
  assert.equal(full.limit, 'ceiling');
  assert.ok(full.totalLines > 25000);
  const cutLines = full.totalLines - 20000;
  assert.deepEqual(full.notShown, { added: cutLines, deleted: 0 });
  assert.equal(diffLimitText(full), `Showing the first 20000 of ${full.totalLines} diff lines; binnacle shows no more than 20000 lines of one file. Not shown: ${cutLines} added, 0 deleted.`);
});

test('a big file whose every line was rewritten says in the preview that the cut part holds its additions', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('rewritten');
  box.commitFile(repo, 'big.txt', Array.from({ length: 3000 }, (_, index) => `old ${index}`).join('\n') + '\n');
  writeFileSync(path.join(repo, 'big.txt'), Array.from({ length: 3000 }, (_, index) => `new ${index}`).join('\n') + '\n');
  const reader = readerFor(box, repo);
  await reader.summary('w1');

  const preview = await reader.file('w1', 'big.txt', 'diffed', false);
  assert.ok(preview.kind === 'lines');
  const shownBody = withoutFileHeader(preview.lines).kinds.slice(1);
  assert.ok(shownBody.every((kind) => kind === 'deleted'), 'every shown body line is a deletion');
  const deletionsShown = shownBody.length;
  assert.deepEqual(preview.notShown, { added: 3000, deleted: 3000 - deletionsShown });
  assert.equal(diffLimitText(preview), `Showing the first 2000 of ${preview.totalLines} diff lines. Not shown: 3000 added, ${3000 - deletionsShown} deleted.`);
});

test('an open file is read again when its content changed, even with the same line counts, and kept when nothing changed', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('stamp');
  const file = path.join(repo, 'README.md');
  const reader = readerFor(box, repo);
  const fullyShown = { key: 'diffed:README.md', diff: { kind: 'lines' as const, path: 'README.md', lines: [], totalLines: 0, limit: null, notShown: { added: 0, deleted: 0 } } };

  writeFileSync(file, 'one\n');
  const first = await reader.summary('w1');
  writeFileSync(file, 'three\n');
  const longer = await reader.summary('w1');
  writeFileSync(file, 'seven\n');
  const later = new Date(Date.now() + 60_000);
  utimesSync(file, later, later);
  const sameSize = await reader.summary('w1');
  const unchanged = await reader.summary('w1');
  assert.equal(readFileSync(file, 'utf8'), 'seven\n');

  const counts = [first, longer, sameSize].map((summary) => (summary.kind === 'read' ? summary.files.map(({ path: listed, added, deleted }) => ({ listed, added, deleted })) : summary));
  assert.deepEqual(counts, Array(3).fill([{ listed: 'README.md', added: 1, deleted: 1 }]));
  assert.equal(openFileOnRefresh(fullyShown, first, longer), 'read');
  assert.equal(openFileOnRefresh(fullyShown, longer, sameSize), 'read');
  assert.equal(openFileOnRefresh(fullyShown, sameSize, unchanged), 'keep');
  assert.equal(openFileOnRefresh(fullyShown, unchanged, { kind: 'read', base: 'refs/heads/main', files: [], added: 0, deleted: 0 }), 'close');
  const preview = { key: 'diffed:README.md', diff: { ...fullyShown.diff, limit: 'preview' as const } };
  assert.equal(openFileOnRefresh(preview, sameSize, unchanged), 'keep');
  assert.equal(openFileOnRefresh(preview, longer, sameSize), 'read');
});

test('a deleted tracked file is listed with its deletions and a fixed stamp, so an unchanged refresh keeps its open diff', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('deleted');
  rmSync(path.join(repo, 'README.md'));
  const reader = readerFor(box, repo);
  const first = await reader.summary('w1');
  const second = await reader.summary('w1');
  assert.deepEqual(first, { kind: 'read', base: 'refs/heads/main', files: [{ path: 'README.md', change: 'diffed', stage: 'unstaged', deletion: true, added: 0, deleted: 1, binary: false, bodyStamp: 'no stat: ENOENT' }], added: 0, deleted: 1 });
  const fullyShown = { key: 'diffed:README.md', diff: { kind: 'lines' as const, path: 'README.md', lines: [], totalLines: 0, limit: null, notShown: { added: 0, deleted: 0 } } };
  assert.equal(openFileOnRefresh(fullyShown, first, second), 'keep');
});

test('a file main found missing on disk reads as missing whether it is text or binary, and a binary file on disk carries a stat stamp', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('missing');
  const entry = (listed: string, binary: boolean) => ({ path: listed, change: 'diffed' as const, stage: 'unstaged' as const, deletion: false, added: 0, deleted: 0, binary });
  const goneText = await withBodyStamp(repo, entry('gone.txt', false));
  const goneBinary = await withBodyStamp(repo, entry('gone.bin', true));
  const underAFile = await withBodyStamp(repo, entry('README.md/inner.bin', true));
  const binaryOnDisk = await withBodyStamp(repo, entry('README.md', true));
  assert.equal(goneBinary.bodyStamp, 'no stat: ENOENT');
  assert.equal(underAFile.bodyStamp, 'no stat: ENOTDIR');
  assert.match(binaryOnDisk.bodyStamp ?? '', STAT_STAMP);
  assert.deepEqual([goneText, goneBinary, underAFile, binaryOnDisk].map(isMissingOnDisk), [true, true, true, false]);
});

test('a listed path with an empty, dot or dot-dot part is never stat-ed and gets the fixed outside stamp', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('inside');
  writeFileSync(path.join(box.dir, 'outside.txt'), 'outside\n');
  const entry = (listed: string) => ({ path: listed, change: 'diffed' as const, stage: 'unstaged' as const, deletion: false, added: 1, deleted: 0, binary: false });
  for (const listed of ['../outside.txt', path.join(box.dir, 'outside.txt'), './README.md', 'a//README.md']) {
    assert.deepEqual(await withBodyStamp(repo, entry(listed)), { ...entry(listed), bodyStamp: UNSTAMPED_PATH }, listed);
  }
  assert.match((await withBodyStamp(repo, entry('README.md'))).bodyStamp ?? '', STAT_STAMP);
});

test('the drawer re-reads an open file only on the refresh decision', () => {
  const source = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');
  assert.match(source, /const next = openFileOnRefresh\(\{ key: listedFileKey\(current\), diff: current\.diff \}, previous, read\);\n\s+if \(next === 'close'\) closeUnlisted\(current, read\);\n\s+if \(next === 'read'\) await readFile\(current, current\.full, request\);/);
});

test('a listed file counts as changed when its counts, kind or body stamp differ', () => {
  const file = { path: 'a.ts', change: 'diffed' as const, stage: 'unstaged' as const, deletion: false, added: 3, deleted: 1, binary: false, bodyStamp: '10:1:1' };
  assert.equal(listedFileChanged(file, { ...file }), false);
  assert.equal(listedFileChanged(file, { ...file, stage: 'staged' }), false);
  assert.equal(listedFileChanged(file, { ...file, added: 4 }), true);
  assert.equal(listedFileChanged(file, { ...file, deleted: 0 }), true);
  assert.equal(listedFileChanged(file, { ...file, binary: true }), true);
  assert.equal(listedFileChanged(file, { ...file, bodyStamp: '10:2:2' }), true);
  assert.equal(listedFileChanged(undefined, file), true);
});

test('listed files sort numbers inside names by value, tracked files before untracked ones', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('order');
  for (const name of ['f1.txt', 'f10.txt', 'f100.txt', 'f2.txt']) box.commitFile(repo, name, 'one\n');
  for (const name of ['f1.txt', 'f10.txt', 'f100.txt', 'f2.txt']) writeFileSync(path.join(repo, name), 'one\ntwo\n');
  for (const name of ['u10.txt', 'u2.txt', 'a.txt']) writeFileSync(path.join(repo, name), 'new\n');
  const summary = await readerFor(box, repo).summary('w1');
  assert.ok(summary.kind === 'read');
  assert.deepEqual(summary.files.map((file) => `${file.change} ${file.path}`), ['diffed f1.txt', 'diffed f2.txt', 'diffed f10.txt', 'diffed f100.txt', 'untracked a.txt', 'untracked u2.txt', 'untracked u10.txt']);
});

test('natural order compares digit runs by value and everything else by code unit, with a fixed order for equal values', () => {
  const sorted = (names: string[]) => names.toSorted(compareNaturally);
  assert.deepEqual(sorted(['f10', 'f2', 'f1', 'f100']), ['f1', 'f2', 'f10', 'f100']);
  assert.deepEqual(sorted(['f1', 'f01', 'f001']), ['f001', 'f01', 'f1']);
  assert.deepEqual(sorted(['a1', 'a']), ['a', 'a1']);
  assert.deepEqual(sorted(['b.ts', 'README.md', 'a.ts']), ['README.md', 'a.ts', 'b.ts']);
  assert.deepEqual(sorted(['dir/x', 'dir-x']), ['dir-x', 'dir/x']);
  assert.deepEqual(sorted(['v2/b10', 'v2/b9', 'v10/a']), ['v2/b9', 'v2/b10', 'v10/a']);
  assert.equal(compareNaturally('f12345678901234567890', 'f12345678901234567891') < 0, true);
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

function numberedFile(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}`);
}

test('line numbers match where each line sits in the old and new file, across hunks, past the 2000-line cut and after a missing final newline', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('numbers');
  const oldLines = numberedFile(3000);
  box.commitFile(repo, 'numbered.txt', `${oldLines.join('\n')}\n`);
  const newLines = oldLines.flatMap((line, index) => {
    const number = index + 1;
    if (number === 5) return ['line 5 changed'];
    if (number >= 1000 && number < 2200) return [`rewritten ${number}`];
    if (number >= 2500 && number <= 2502) return [];
    if (number === 100) return [line, 'inserted a', 'inserted b', 'inserted c'];
    return [line];
  });
  writeFileSync(path.join(repo, 'numbered.txt'), newLines.join('\n'));
  const reader = readerFor(box, repo);
  await reader.summary('w1');

  const full = await reader.file('w1', 'numbered.txt', 'diffed', true);
  assert.ok(full.kind === 'lines' && full.limit === null);
  const { rows } = patchRows(full.lines);
  assert.ok(rows.length > DIFF_LINE_CAP, `the full view holds ${rows.length} lines`);
  assert.ok(rows.filter((row) => row.kind === 'hunk').length >= 4, 'several hunks');
  const oldNumberOf = (text: string) => Number(/^line (\d+)$/.exec(text)?.[1] ?? Number.NaN);
  const newNumberOf = (text: string) => newLines.indexOf(text) + 1;
  for (const [index, row] of rows.entries()) {
    const text = row.text.slice(1);
    if (row.kind === 'context') assert.deepEqual([row.oldNumber, row.newNumber], [oldNumberOf(text), newNumberOf(text)], `row ${index}: ${row.text}`);
    if (row.kind === 'deleted') assert.deepEqual([row.oldNumber, row.newNumber], [oldNumberOf(text), null], `row ${index}: ${row.text}`);
    if (row.kind === 'added') assert.deepEqual([row.oldNumber, row.newNumber], [null, newNumberOf(text)], `row ${index}: ${row.text}`);
    if (row.kind === 'hunk' || row.kind === 'note') assert.deepEqual([row.oldNumber, row.newNumber], [null, null], `row ${index}: ${row.text}`);
  }
  assert.deepEqual(rows.at(-1), { text: NO_NEWLINE_MARKER, kind: 'note', oldNumber: null, newNumber: null, changed: null });
  assert.deepEqual(rows.at(-2)!.newNumber, newLines.length);
  const pastCut = rows.slice(DIFF_LINE_CAP).find((row) => row.kind === 'added');
  assert.ok(pastCut && pastCut.newNumber === newNumberOf(pastCut.text.slice(1)));

  const preview = await reader.file('w1', 'numbered.txt', 'diffed', false);
  assert.ok(preview.kind === 'lines' && preview.limit === 'preview');
  const numbersOf = (shown: typeof rows) => shown.map(({ text, oldNumber, newNumber }) => ({ text, oldNumber, newNumber }));
  const previewRows = patchRows(preview.lines).rows;
  assert.deepEqual(numbersOf(previewRows), numbersOf(rows.slice(0, previewRows.length)));
});

test('patch lines: a no-newline marker inside a hunk is a note, not a context line', () => {
  assert.deepEqual(patchLineKinds(['@@ -1 +1 @@', '-a', '+b', NO_NEWLINE_MARKER]), ['hunk', 'deleted', 'added', 'note']);
});

test('a deleted run followed by an added run of the same length marks the changed middle of each pair, line by line', () => {
  const lines = ['@@ -1,3 +1,3 @@', '-const a = 1;', '-same', '+const a = 22;', '+same', ' tail'];
  const kinds = patchLineKinds(lines);
  assert.deepEqual(changedParts(lines, kinds), [null, { start: 11, end: 12 }, null, { start: 11, end: 13 }, null, null]);
  assert.equal(lines[1]!.slice(11, 12), '1');
  assert.equal(lines[3]!.slice(11, 13), '22');

  const inserted = ['@@ -1 +1 @@', '-ab', '+aXb'];
  assert.deepEqual(changedParts(inserted, patchLineKinds(inserted)), [null, null, { start: 2, end: 3 }]);

  const unequal = ['@@ -1,2 +1 @@', '-one 1', '-one 2', '+one 3'];
  assert.deepEqual(changedParts(unequal, patchLineKinds(unequal)), [null, null, null, null]);

  const nothingShared = ['@@ -1 +1 @@', '-abc', '+xyz'];
  assert.deepEqual(changedParts(nothingShared, patchLineKinds(nothingShared)), [null, null, null]);
});

test('the changed part never splits a surrogate pair, and a line longer than the limit is not compared', () => {
  const emoji = ['@@ -1 +1 @@', '-a\u{1F600}b', '+a\u{1F601}b'];
  const parts = changedParts(emoji, patchLineKinds(emoji));
  assert.equal(emoji[1]!.slice(parts[1]!.start, parts[1]!.end), '\u{1F600}');
  assert.equal(emoji[2]!.slice(parts[2]!.start, parts[2]!.end), '\u{1F601}');

  const pairOfLength = (length: number) => ['@@ -1 +1 @@', `-${'x'.repeat(length - 1)}1`, `+${'x'.repeat(length - 1)}2`];
  const atLimit = pairOfLength(CHANGED_PART_MAX_LINE_CHARS);
  assert.deepEqual(changedParts(atLimit, patchLineKinds(atLimit)), [null, { start: CHANGED_PART_MAX_LINE_CHARS, end: CHANGED_PART_MAX_LINE_CHARS + 1 }, { start: CHANGED_PART_MAX_LINE_CHARS, end: CHANGED_PART_MAX_LINE_CHARS + 1 }]);
  const overLimit = pairOfLength(CHANGED_PART_MAX_LINE_CHARS + 1);
  assert.deepEqual(changedParts(overLimit, patchLineKinds(overLimit)), [null, null, null]);
});

function gitNoIndexHunk(box: GitSandbox, file: string): string[] {
  try {
    box.fixtureGit(box.dir, 'diff', '--no-index', '--no-color', '--', '/dev/null', file);
    return [];
  } catch (error) {
    const stdout = String((error as { stdout?: unknown }).stdout);
    const lines = stdout.split('\n');
    if (lines.at(-1) === '') lines.pop();
    return lines.slice(lines.findIndex((line) => line.startsWith('@@')));
  }
}

test('an untracked file is shown as the same all-added hunk git prints for a new file', (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  for (const content of ['new\n', 'a\nb', 'one\ntwo\nthree\n', 'tab\there\r\nCRLF\r\n']) {
    const file = path.join(box.dir, 'sample.txt');
    writeFileSync(file, content);
    assert.deepEqual(untrackedPatchLines(content), gitNoIndexHunk(box, file), JSON.stringify(content));
  }
  assert.deepEqual(untrackedPatchLines(''), []);
});

test('an untracked file shows its lines with the 2000 and 20000 limits, numbered from 1', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('untracked-big');
  const content = numberedFile(2500);
  writeFileSync(path.join(repo, 'big.txt'), `${content.join('\n')}\n`);
  const reader = readerFor(box, repo);
  await reader.summary('w1');

  const preview = await reader.file('w1', 'big.txt', 'untracked', false);
  assert.ok(preview.kind === 'lines');
  assert.deepEqual([preview.lines.length, preview.totalLines, preview.limit, preview.notShown], [DIFF_LINE_CAP, 2501, 'preview', { added: 501, deleted: 0 }]);
  const full = await reader.file('w1', 'big.txt', 'untracked', true);
  assert.ok(full.kind === 'lines' && full.limit === null && full.lines.length === 2501);
  const numbered = patchRows(full.lines).rows.filter((row) => row.kind === 'added');
  assert.deepEqual(
    numbered.map((row) => row.newNumber),
    content.map((line) => Number(line.slice('line '.length))),
  );
});

test('an untracked file the artifact guards refuse says why, and nothing outside the worktree is read', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('untracked-guards');
  writeFileSync(path.join(box.dir, 'secret.txt'), 'outside\n');
  symlinkSync(path.join(box.dir, 'secret.txt'), path.join(repo, 'link.txt'));
  writeFileSync(path.join(repo, 'blob.bin'), Buffer.from([0x61, 0x00, 0x62]));
  writeFileSync(path.join(repo, 'huge.txt'), Buffer.alloc(UNTRACKED_DIFF_MAX_BYTES + 1, 0x61));
  const nested = path.join(repo, 'nested');
  mkdirSync(nested);
  box.fixtureGit(nested, 'init', '-q');
  writeFileSync(path.join(nested, 'inner.txt'), 'inner\n');
  const reader = readerFor(box, repo);
  const summary = await reader.summary('w1');
  assert.ok(summary.kind === 'read');
  assert.deepEqual(summary.files.map((file) => `${file.change} ${file.path}`), ['untracked blob.bin', 'untracked huge.txt', 'untracked link.txt', 'untracked nested/']);

  assert.equal(stageMarkText(summary.files.find((file) => file.path === 'link.txt')!), 'symlink');
  assert.deepEqual(await reader.file('w1', 'link.txt', 'untracked', false), { kind: 'refused', path: 'link.txt', reason: ARTIFACT_REFUSALS.symlink });
  assert.deepEqual(await reader.file('w1', 'blob.bin', 'untracked', false), { kind: 'refused', path: 'blob.bin', reason: ARTIFACT_REFUSALS.binary });
  assert.deepEqual(await reader.file('w1', 'huge.txt', 'untracked', true), { kind: 'refused', path: 'huge.txt', reason: "The file is larger than 8 MB; binnacle shows a new file's lines up to that size." });
  assert.deepEqual(await reader.file('w1', 'nested/', 'untracked', false), { kind: 'refused', path: 'nested/', reason: 'This is a folder git does not go into (a repository of its own), so it has no lines to show.' });
});

test('an open untracked file is read again when the agent changes it, and kept while it is unchanged', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('untracked-stamp');
  const file = path.join(repo, 'new.txt');
  const reader = readerFor(box, repo);
  const fullyShown = { key: 'untracked:new.txt', diff: { kind: 'lines' as const, path: 'new.txt', lines: [], totalLines: 0, limit: null, notShown: { added: 0, deleted: 0 } } };

  writeFileSync(file, 'one\n');
  const first = await reader.summary('w1');
  const unchanged = await reader.summary('w1');
  writeFileSync(file, 'two\n');
  const later = new Date(Date.now() + 60_000);
  utimesSync(file, later, later);
  const edited = await reader.summary('w1');

  assert.equal(openFileOnRefresh(fullyShown, first, unchanged), 'keep');
  assert.equal(openFileOnRefresh(fullyShown, unchanged, edited), 'read');
});

test('Show in Finder reveals only a file of the last list, through open -R on its path in the worktree, and logs it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('reveal');
  box.commitFile(repo, 'gone.txt', 'gone\n');
  rmSync(path.join(repo, 'gone.txt'));
  writeFileSync(path.join(repo, 'x.command'), '#!/bin/sh\necho ran\n');
  const reader = readerFor(box, repo);
  const opened: (readonly string[])[] = [];
  const logged: unknown[] = [];
  let exitCode = 0;
  const reveal = {
    open: async (argv: readonly string[]) => {
      opened.push(argv);
      return { exitCode, stdout: '' };
    },
    log: (event: string, fields?: Record<string, unknown>) => void logged.push([event, fields]),
  };
  const notListed = { ok: false, error: 'This file is not in the last diff list; refresh the diff' };

  assert.deepEqual(await showDiffFileInFinder(reader, reveal, 'w1', 'x.command'), notListed);
  await reader.summary('w1');
  assert.deepEqual(await showDiffFileInFinder(reader, reveal, 'w1', 'x.command'), { ok: true });
  assert.deepEqual(opened, [['/usr/bin/open', '-R', path.join(repo, 'x.command')]]);
  assert.deepEqual(logged, [['diff.shown_in_finder', { worktreeId: 'w1', exitCode: 0, failure: null }]]);

  for (const outside of ['../reveal/x.command', '/etc/passwd', 'README.md']) assert.deepEqual(await showDiffFileInFinder(reader, reveal, 'w1', outside), notListed, outside);
  assert.deepEqual(await showDiffFileInFinder(reader, reveal, 'w9', 'x.command'), notListed);
  assert.deepEqual(await showDiffFileInFinder(reader, reveal, 'w1', 'gone.txt'), { ok: false, error: FILE_NOT_ON_DISK });
  assert.equal(opened.length, 1);

  exitCode = 1;
  assert.deepEqual(await showDiffFileInFinder(reader, reveal, 'w1', 'x.command'), { ok: false, error: FINDER_FAILED });
});

test('a listed path is given to Finder only for a known worktree and only when no part of it is a dot part, whatever git listed', async () => {
  const git: GitRunner = async (command) => ({ ok: true, stdout: command === 'diffNumstat' ? '1\t0\tok.txt\x001\t0\tdir/../escaped.txt\0' : '' });
  let known = true;
  const reader = new DiffReader(git, () => (known ? { worktreePath: '/work/tree', projectRoot: '/work/tree', mainBranch: 'main', recordedBase: 'main' } : null));
  const summary = await reader.summary('w1');
  assert.ok(summary.kind === 'read', JSON.stringify(summary));
  assert.deepEqual(summary.files.map((file) => file.path), ['dir/../escaped.txt', 'ok.txt']);
  assert.equal(reader.listedFilePath('w1', 'ok.txt'), '/work/tree/ok.txt');
  assert.equal(reader.listedFilePath('w1', 'dir/../escaped.txt'), null);
  known = false;
  assert.equal(reader.listedFilePath('w1', 'ok.txt'), null);
});
