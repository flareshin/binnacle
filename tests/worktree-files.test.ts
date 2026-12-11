import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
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

test('the git-ignored list is one fixed read with folders collapsed; an empty list needs no confirmation, a failed read refuses, and a list that differs from the one seen is refused', async () => {
  const { ignoredEntriesToken, ignoredFilesSeen, ignoredRefusal, readIgnoredEntries } = await import('../src/main/worktreeFiles.ts');
  assert.deepEqual(gitArgv('ignoredFiles'), ['-c', 'core.fsmonitor=false', '--no-optional-locks', 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']);
  const listing = (stdout: string): GitRunner => (command) => Promise.resolve(command === 'ignoredFiles' ? { ok: true, stdout } : { ok: false, code: 1, stderr: 'unexpected' });
  assert.deepEqual(await readIgnoredEntries(listing(''), '/repos/x'), { kind: 'read', entries: [], cut: false });
  const read = await readIgnoredEntries(listing('.env\0node_modules/\0'), '/repos/x');
  assert.deepEqual(read, { kind: 'read', entries: ['.env', 'node_modules/'], cut: false });
  const failing: GitRunner = () => Promise.resolve({ ok: false, code: 128, stderr: 'fatal: not a git repository\n' });
  const failed = await readIgnoredEntries(failing, '/repos/x');
  assert.deepEqual(failed, { kind: 'failed', error: 'Could not list the git-ignored files: git ls-files failed: fatal: not a git repository' });

  assert.equal(ignoredFilesSeen({ kind: 'read', entries: [], cut: false }), null);
  const many = Array.from({ length: 11 }, (_, index) => `cache-${String(index).padStart(2, '0')}/`);
  const seen = ignoredFilesSeen({ kind: 'read', entries: many, cut: true });
  assert.deepEqual({ count: seen?.count, paths: seen?.paths, countCut: seen?.countCut }, { count: 11, paths: many.slice(0, 8), countCut: true });
  assert.equal(seen?.token, ignoredEntriesToken(many));
  assert.notEqual(ignoredEntriesToken(['a', 'b']), ignoredEntriesToken(['ab']));
  assert.notEqual(ignoredEntriesToken(['.env']), ignoredEntriesToken(['.env', 'dist/']));

  const changed = { ok: false, error: 'The git-ignored files changed. Check the list.', ignoredChanged: true };
  assert.equal(ignoredRefusal({ kind: 'read', entries: [], cut: false }, null), null);
  assert.equal(ignoredRefusal({ kind: 'read', entries: [], cut: false }, 'f'.repeat(64)), null);
  assert.deepEqual(ignoredRefusal({ kind: 'read', entries: ['.env'], cut: false }, null), changed);
  assert.deepEqual(ignoredRefusal({ kind: 'read', entries: ['.env', 'dist/'], cut: false }, ignoredEntriesToken(['.env'])), changed);
  assert.equal(ignoredRefusal({ kind: 'read', entries: ['.env'], cut: false }, ignoredEntriesToken(['.env'])), null);
  assert.deepEqual(ignoredRefusal(failed, ignoredEntriesToken(['.env'])), { ok: false, error: 'Could not list the git-ignored files: git ls-files failed: fatal: not a git repository' });
});

test('the wording for git-ignored files counts entries, says more than when the list was cut, and a token is 64 lowercase hex characters or null', async () => {
  const { REMOVE_AWAITS_BOX, ignoredAcceptLabel, ignoredFilesText, removalNameShown, isIgnoredToken, seenIgnoredToken, unlistedIgnoredText } = await import('../src/shared/worktreeFolder.ts');
  assert.equal(ignoredAcceptLabel(1, 1, false), 'Delete this git-ignored file or folder too');
  assert.equal(ignoredAcceptLabel(2, 2, false), 'Delete these git-ignored files and folders too');
  assert.equal(ignoredAcceptLabel(8, 8, false), 'Delete these git-ignored files and folders too');
  assert.equal(ignoredAcceptLabel(9, 8, false), 'Delete all of them too, including the ones not listed here');
  assert.equal(ignoredAcceptLabel(1, 1, true), 'Delete all of them too, including the ones not listed here');
  assert.equal(REMOVE_AWAITS_BOX, 'Tick the box to remove');
  assert.equal(removalNameShown('node_modules/'), 'node_modules/');
  assert.equal(removalNameShown('src/a\tb\u202e.ts'), 'src/a\tb[U+202E].ts');
  assert.equal(removalNameShown('a  b/'), 'a  b/');
  assert.notEqual(removalNameShown('cache-a b/'), removalNameShown('cache-a\nb/'));
  assert.equal(removalNameShown(`${'x'.repeat(119)}/`), `${'x'.repeat(119)}/`);
  assert.equal(removalNameShown(`${'x'.repeat(120)}/`), `${'x'.repeat(118)}…/`);
  assert.equal(removalNameShown('y'.repeat(121)), `${'y'.repeat(119)}…`);
  assert.equal(removalNameShown(`${'a'.repeat(117)}😀${'b'.repeat(40)}/`), `${'a'.repeat(117)}😀…/`);
  assert.equal(removalNameShown(`${'😀'.repeat(119)}/`), `${'😀'.repeat(119)}/`);
  const seenPlan = { ok: true as const, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: { count: 1, paths: ['.env'], countCut: false, token: 'b'.repeat(64) } };
  assert.equal(seenIgnoredToken(seenPlan), 'b'.repeat(64));
  assert.equal(seenIgnoredToken({ ...seenPlan, ignored: null }), null);
  assert.equal(seenIgnoredToken({ ok: false, error: 'Unknown worktree' }), null);
  assert.equal(seenIgnoredToken(null), null);
  assert.equal(ignoredFilesText(1, false), '1 git-ignored file or folder is deleted with the worktree. Git keeps no copy.');
  assert.equal(ignoredFilesText(3, false), '3 git-ignored files or folders are deleted with the worktree. Git keeps no copy.');
  assert.equal(ignoredFilesText(1, true), 'More than 1 git-ignored files or folders are deleted with the worktree. Git keeps no copy.');
  assert.equal(unlistedIgnoredText(8, 8, false), null);
  assert.equal(unlistedIgnoredText(11, 8, false), 'and 3 more');
  assert.equal(unlistedIgnoredText(11, 8, true), 'and more than 3 more');
  assert.equal(unlistedIgnoredText(8, 8, true), null);
  for (const token of [null, 'a'.repeat(64), '0123456789abcdef'.repeat(4)]) assert.equal(isIgnoredToken(token), true, String(token));
  for (const token of [undefined, '', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), `${'a'.repeat(64)}\n`, 7, {}]) assert.equal(isIgnoredToken(token), false, String(token));
});

test('an ignored entry inside a listed folder is not listed again: the outermost folder stands for everything under it, whatever order git gives', async () => {
  const { ignoredEntriesToken, outermostEntries, readIgnoredEntries } = await import('../src/main/worktreeFiles.ts');
  assert.deepEqual(outermostEntries(['sub/', 'sub/.env', 'sub/deeper/', 'sub/deeper/.env']), ['sub/']);
  assert.deepEqual(outermostEntries(['a/b/c/.env', 'a/b/c/', '.env', 'a/b/', 'a/', 'z/.env']), ['.env', 'a/', 'z/.env']);
  assert.deepEqual(outermostEntries(['t/.env', 'node_modules/', 'node_modules-old/x', 'sub', 'sub.env', 'subdir/.env']), ['t/.env', 'node_modules/', 'node_modules-old/x', 'sub', 'sub.env', 'subdir/.env']);
  assert.deepEqual(outermostEntries(['a\n/', 'a\n/x', 'a/x']), ['a\n/', 'a/x']);
  assert.deepEqual(outermostEntries([]), []);

  const nested: GitRunner = (command) => Promise.resolve(command === 'ignoredFiles' ? { ok: true, stdout: 'sub/\0sub/.env\0sub/deeper/\0sub/deeper/.env\0' } : { ok: false, code: 1, stderr: 'unexpected' });
  assert.deepEqual(await readIgnoredEntries(nested, '/repos/x'), { kind: 'read', entries: ['sub/'], cut: false });
  const grown: GitRunner = (command) => Promise.resolve(command === 'ignoredFiles' ? { ok: true, stdout: 'sub/\0sub/.env\0sub/new.log\0' } : { ok: false, code: 1, stderr: 'unexpected' });
  const afterGrowth = await readIgnoredEntries(grown, '/repos/x');
  assert.equal(afterGrowth.kind === 'read' && ignoredEntriesToken(afterGrowth.entries), ignoredEntriesToken(['sub/']));
});

test('an ignored folder that holds no file is left out of the list and its token; a folder that cannot be read, holds a link or is too large to scan counts as holding one', async (t) => {
  const { EMPTY_FOLDER_SCAN_LIMIT, folderHoldsAFile, ignoredEntriesToken, ignoredFilesSeen, readIgnoredEntries } = await import('../src/main/worktreeFiles.ts');
  const root = mkdtempSync(path.join(os.tmpdir(), 'binnacle-ignored-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'empty'));
  mkdirSync(path.join(root, 'hollow/a/b'), { recursive: true });
  mkdirSync(path.join(root, 'hollow/c'));
  mkdirSync(path.join(root, 'deep/a/b'), { recursive: true });
  writeFileSync(path.join(root, 'deep/a/b/.env'), 'x');
  mkdirSync(path.join(root, 'linked'));
  symlinkSync(path.join(root, 'empty'), path.join(root, 'linked/to-empty'));
  mkdirSync(path.join(root, 'wide'));
  for (let index = 0; index < EMPTY_FOLDER_SCAN_LIMIT - 1; index++) mkdirSync(path.join(root, 'wide', `d${index}`));
  mkdirSync(path.join(root, 'wider'));
  for (let index = 0; index < EMPTY_FOLDER_SCAN_LIMIT; index++) mkdirSync(path.join(root, 'wider', `d${index}`));

  assert.equal(folderHoldsAFile(path.join(root, 'empty')), false);
  assert.equal(folderHoldsAFile(path.join(root, 'hollow')), false);
  assert.equal(folderHoldsAFile(path.join(root, 'deep')), true);
  assert.equal(folderHoldsAFile(path.join(root, 'linked')), true);
  assert.equal(folderHoldsAFile(path.join(root, 'missing')), true);
  assert.equal(folderHoldsAFile(path.join(root, 'wide')), false, 'the limit counts folders read, and this one has exactly that many');
  assert.equal(folderHoldsAFile(path.join(root, 'wider')), true);

  const listing: GitRunner = () => Promise.resolve({ ok: true, stdout: '.env\0deep/\0empty/\0hollow/\0' });
  const read = await readIgnoredEntries(listing, root);
  assert.deepEqual(read, { kind: 'read', entries: ['.env', 'deep/'], cut: false });
  assert.equal(read.kind === 'read' && ignoredFilesSeen(read)?.token, ignoredEntriesToken(['.env', 'deep/']));
  const asked: string[] = [];
  const onlyEmpty = await readIgnoredEntries(() => Promise.resolve({ ok: true, stdout: 'a.log\0b/\0' }), '/repos/x', (folder) => {
    asked.push(folder);
    return false;
  });
  assert.deepEqual(onlyEmpty, { kind: 'read', entries: ['a.log'], cut: false });
  assert.deepEqual(asked, ['/repos/x/b/'], 'only folder entries are looked into, by their path inside the worktree');
});

test('a re-read removal plan counts as a changed ignored list only when its token differs from the one shown', async () => {
  const { ignoredListChanged } = await import('../src/shared/worktreeFolder.ts');
  const plan = (token: string | null) => ({ ok: true as const, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: token === null ? null : { count: 1, paths: ['.env'], countCut: false, token } });
  const refused = { ok: false as const, error: 'This worktree is locked.' };
  assert.equal(ignoredListChanged(plan('a'.repeat(64)), plan('a'.repeat(64))), false);
  assert.equal(ignoredListChanged(plan('a'.repeat(64)), plan('b'.repeat(64))), true);
  assert.equal(ignoredListChanged(plan('a'.repeat(64)), plan(null)), true);
  assert.equal(ignoredListChanged(plan(null), plan('a'.repeat(64))), true);
  assert.equal(ignoredListChanged(plan(null), plan(null)), false);
  assert.equal(ignoredListChanged(refused, plan(null)), false);
  assert.equal(ignoredListChanged(plan('a'.repeat(64)), refused), true);
  const sheets = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.ok(sheets.includes("    if (busy || plan === null) return;\n    let current = true;\n    const showReread = (reread: WorktreeRemovalPlan) => {\n      if (!current) return;\n      setPlan(reread);\n      if (!ignoredListChanged(plan, reread)) return;\n      setIgnoredAccepted(false);\n      setIgnoredChanged(true);\n      setAddedIgnored(addedIgnoredPaths(plan, reread));\n    };\n    const reread = () => void api.removalPlan(worktree.id).then(showReread, keepShownPlan);\n    window.addEventListener('focus', reread);\n"));
  assert.ok(sheets.includes("      current = false;\n      window.removeEventListener('focus', reread);\n    };\n  }, [api, worktree.id, plan, busy]);\n"));
});

test('names in the removal sheet are in name order, and an added git-ignored entry is named only against a list that was shown whole', async () => {
  const { addedIgnoredPaths, changedFilesMessage, compareFileNames } = await import('../src/shared/worktreeFolder.ts');
  const { readIgnoredEntries } = await import('../src/main/worktreeFiles.ts');
  assert.deepEqual(['cache-b.txt', 'cache-a10.txt', 'Cache-A.txt', 'cache-a2.txt', '.env', 'sub/', 'cache-a.txt'].sort(compareFileNames), ['.env', 'Cache-A.txt', 'cache-a.txt', 'cache-a2.txt', 'cache-a10.txt', 'cache-b.txt', 'sub/']);
  assert.deepEqual(['b', 'B', 'a', 'A'].sort(compareFileNames), ['A', 'a', 'B', 'b'], 'names that differ only in case keep one fixed order');
  assert.equal(compareFileNames('same', 'same'), 0);
  const listed = await readIgnoredEntries(() => Promise.resolve({ ok: true, stdout: 'cache-b.txt\0cache-a10.txt\0cache-a2.txt\0.env\0' }), '/repos/x');
  assert.deepEqual(listed, { kind: 'read', entries: ['.env', 'cache-a2.txt', 'cache-a10.txt', 'cache-b.txt'], cut: false });

  const plan = (paths: string[], count = paths.length, countCut = false) => ({ ok: true as const, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: { count, paths, countCut, token: 'a'.repeat(64) } });
  const none = { ok: true as const, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: null };
  const refused = { ok: false as const, error: 'This worktree is locked.' };
  assert.deepEqual(addedIgnoredPaths(plan(['.env', 'dist/']), plan(['.cache', '.env', 'out/'])), ['.cache', 'out/']);
  assert.deepEqual(addedIgnoredPaths(plan(['.env', 'dist/']), plan(['.env'])), []);
  assert.deepEqual(addedIgnoredPaths(plan(['.env'], 9), plan(['.env', 'late/'], 10)), [], 'the list before had entries that were not shown');
  assert.deepEqual(addedIgnoredPaths(plan(['.env'], 1, true), plan(['.env', 'late/'])), []);
  assert.deepEqual(addedIgnoredPaths(none, plan(['.env'])), []);
  assert.deepEqual(addedIgnoredPaths(null, plan(['.env'])), []);
  assert.deepEqual(addedIgnoredPaths(refused, plan(['.env'])), []);
  assert.deepEqual(addedIgnoredPaths(plan(['.env']), refused), []);
  assert.deepEqual(addedIgnoredPaths(plan(['.env']), none), []);

  assert.equal(changedFilesMessage(1), 'Commit or discard the 1 uncommitted file first.');
  assert.equal(changedFilesMessage(3), 'Commit or discard the 3 uncommitted files first.');
});
