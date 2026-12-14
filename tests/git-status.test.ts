import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { gitArgv } from '../src/main/git.ts';
import { branchStatus, readGitStatus, recentCommits } from '../src/main/gitStatus.ts';
import { GateProvider } from '../src/main/gateProvider.ts';
import { focusedSelectionId, worktreeIdAt } from '../src/main/selection.ts';
import { gitChangesText, gitUpstreamText, type GateView, type GitReading } from '../src/shared/gate.ts';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gitSandbox } from './helpers/gitFixture.ts';
import { importTsx } from './helpers/renderTsx.ts';

const CLEAN: Extract<GitReading, { kind: 'read' }> = { kind: 'read', branch: 'main', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, commits: [] };

test('the two git reads are fixed argv: a porcelain v2 status and a five-commit log that shows no patch and checks no signature', () => {
  assert.deepEqual(gitArgv('branchStatus'), ['-c', 'core.fsmonitor=false', '--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignore-submodules=dirty']);
  assert.deepEqual(gitArgv('recentCommits'), ['-c', 'core.fsmonitor=false', 'log', '--no-ext-diff', '--no-textconv', '--no-color', '--no-show-signature', '-n', '5', '-z', '--format=%h%x1f%s%x1f%cI']);
});

test('porcelain v2 records become branch, upstream, ahead and behind, and counts by kind; a rename does not count its old path', () => {
  const records = [
    '# branch.oid 4c1e9ab0000000000000000000000000000000aa',
    '# branch.head feature/login form',
    '# branch.upstream origin/feature/login',
    '# branch.ab +2 -1',
    '1 M. N... 100644 100644 100644 aaa bbb staged.ts',
    '1 .M N... 100644 100644 100644 aaa bbb unstaged.ts',
    '1 MM N... 100644 100644 100644 aaa bbb both.ts',
    '2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts',
    'old name.ts',
    'u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.ts',
    '? notes.txt',
    '',
  ];
  assert.deepEqual(branchStatus(records.join('\0')), { branch: 'feature/login form', upstream: 'origin/feature/login', ahead: 2, behind: 1, staged: 3, unstaged: 2, untracked: 1, conflicted: 1 });
  assert.deepEqual(branchStatus('# branch.oid (initial)\0# branch.head (detached)\0'), { branch: null, upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 });
});

test('the log reads as at most five commits with a subject cut at 120 characters; a separator inside a subject stays in the subject; malformed records are dropped', () => {
  const record = (index: number, subject: string) => `abc000${index}\u001f${subject}\u001f2026-12-07T10:0${index}:00+09:00`;
  const log = [record(0, 'first'), record(1, 'x'.repeat(130)), 'garbage', record(2, 'a\u001fapproval recorded'), record(3, 'c'), record(4, 'd'), record(5, 'e')].join('\0');
  const commits = recentCommits(log);
  assert.deepEqual(commits.map((commit) => commit.hash), ['abc0000', 'abc0001', 'abc0002', 'abc0003', 'abc0004']);
  assert.equal(commits[1]!.subject, `${'x'.repeat(120)}…`);
  assert.deepEqual(commits[0], { hash: 'abc0000', subject: 'first', committedAt: '2026-12-07T10:00:00+09:00' });
  assert.deepEqual(commits[2], { hash: 'abc0002', subject: 'a approval recorded', committedAt: '2026-12-07T10:02:00+09:00' });
});

test('real git: reading status takes no index lock, rewrites no index and runs no post-index-change hook', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('hook-repo');
  box.commitFile(repo, 'second.txt', 'two\n');
  const marker = path.join(box.dir, 'hook-ran');
  const hook = path.join(repo, '.git', 'hooks', 'post-index-change');
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\n/usr/bin/touch '${marker}'\n`, { mode: 0o755 });
  utimesSync(path.join(repo, 'README.md'), new Date(), new Date(Date.now() + 5000));
  const indexBefore = readFileSync(path.join(repo, '.git', 'index'));

  const reading = await readGitStatus(box.git, repo);
  assert.equal(reading.kind, 'read');
  assert.equal(reading.kind === 'read' && reading.commits.length, 2);
  assert.equal(existsSync(marker), false);
  assert.deepEqual(readFileSync(path.join(repo, '.git', 'index')), indexBefore);
  assert.equal((await box.git('changedFiles', repo)).ok, true);
  assert.equal(existsSync(marker), false);
});

test('real git: a fresh repo with one commit, one staged file and one untracked file reads back as such; a folder that is no repo reads unknown', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('status-repo');
  writeFileSync(path.join(repo, 'staged.txt'), 'a');
  box.fixtureGit(repo, 'add', 'staged.txt');
  writeFileSync(path.join(repo, 'untracked.txt'), 'b');

  const reading = await readGitStatus(box.git, repo);
  assert.equal(reading.kind, 'read');
  if (reading.kind !== 'read') return;
  assert.deepEqual({ staged: reading.staged, unstaged: reading.unstaged, untracked: reading.untracked, conflicted: reading.conflicted, upstream: reading.upstream }, { staged: 1, unstaged: 0, untracked: 1, conflicted: 0, upstream: null });
  assert.equal(reading.branch, 'main');
  assert.equal(reading.commits.length, 1);
  assert.match(reading.commits[0]!.hash, /^[0-9a-f]{7,}$/);

  assert.deepEqual(await readGitStatus(box.git, box.dir), { kind: 'unknown', detail: 'git status failed (128)' });
});

test('real git: a worktree folder that is gone reads as such, not as a git exit code', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const gone = path.join(box.dir, 'gone');
  assert.deepEqual(await readGitStatus(box.git, gone), { kind: 'unknown', detail: 'The folder is not there' });
});

test('the panel texts: clean, counts in a fixed order, and an upstream that is absent, gone, level, ahead or behind', () => {
  assert.equal(gitChangesText(CLEAN), 'clean');
  assert.equal(gitChangesText({ ...CLEAN, staged: 1, unstaged: 3, untracked: 2, conflicted: 1 }), '1 conflicted · 1 staged · 3 unstaged · 2 untracked');
  assert.equal(gitUpstreamText(CLEAN), 'none');
  assert.equal(gitUpstreamText({ ...CLEAN, upstream: 'origin/main' }), 'origin/main · gone');
  assert.equal(gitUpstreamText({ ...CLEAN, upstream: 'origin/main', ahead: 0, behind: 0 }), 'origin/main · up to date');
  assert.equal(gitUpstreamText({ ...CLEAN, upstream: 'origin/main', ahead: 2, behind: 1 }), 'origin/main · 2 ahead · 1 behind');
});

interface GitProviderBox {
  provider: GateProvider;
  read: string[];
  answer: () => (reading: GitReading) => void;
  select: (worktreeId: string | null) => void;
}

function gitProvider(withSelection: boolean): GitProviderBox {
  const read: string[] = [];
  let answer: (reading: GitReading) => void = () => {};
  let selected: string | null = null;
  const provider = new GateProvider({
    runKeel: () => Promise.resolve({ kind: 'failed', detail: 'no keel' } as never),
    keelPath: null,
    env: {} as never,
    logsDir: '/nonexistent',
    worktrees: () => [
      { id: 'w1', path: '/repos/scratch', projectRoot: '/repos/scratch' },
      { id: 'w2', path: '/repos/other', projectRoot: '/repos/scratch' },
    ],
    sessionIdsIn: () => [],
    readLogTail: () => Promise.resolve({ kind: 'read', lines: [] } as never),
    now: () => new Date('2026-12-07T10:00:00Z'),
    log: () => {},
    notifyChanged: () => {},
    readGit: (worktreePath) => {
      read.push(worktreePath);
      return new Promise((resolve) => (answer = resolve));
    },
    ...(withSelection ? { selectedWorktreeId: () => selected } : {}),
  });
  return { provider, read, answer: () => answer, select: (worktreeId) => (selected = worktreeId) };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the gate provider reads git when one worktree is refreshed, and a git read that never returns does not hold back the keel reading', async () => {
  const box = gitProvider(true);
  const { provider, read } = box;
  await provider.refresh('w1', 'focus');
  assert.deepEqual(read, ['/repos/scratch']);
  assert.deepEqual(provider.snapshot().gates[0]?.check, { kind: 'unknown', detail: 'keel not found' });
  assert.equal(provider.snapshot().gates[0]?.git, null);
  await provider.refresh('w1', 'focus');
  assert.deepEqual(read, ['/repos/scratch']);

  box.answer()(CLEAN);
  await settle();
  assert.deepEqual(provider.snapshot().gates[0]?.git, CLEAN);
  assert.deepEqual(read, ['/repos/scratch', '/repos/scratch']);
  box.answer()({ ...CLEAN, staged: 1 });
  await settle();
  assert.deepEqual(provider.snapshot().gates[0]?.git, { ...CLEAN, staged: 1 });
  assert.deepEqual(read, ['/repos/scratch', '/repos/scratch']);
});

test('a poll round reads git for the one worktree selected in the focused window and for no other', async () => {
  const box = gitProvider(true);
  box.select('w2');
  await box.provider.refreshAll('poll');
  assert.deepEqual(box.read, ['/repos/other']);
  box.answer()({ ...CLEAN, unstaged: 2 });
  await settle();
  const gates = box.provider.snapshot().gates;
  assert.equal(gates[0]?.git, null);
  assert.deepEqual(gates[1]?.git, { ...CLEAN, unstaged: 2 });
});

test('a window that gains focus reads git for the selected worktree at once, without a keel round', async () => {
  const box = gitProvider(true);
  box.select('w2');
  box.provider.readSelectedGit();
  assert.deepEqual(box.read, ['/repos/other']);
  box.answer()({ ...CLEAN, unstaged: 3 });
  await settle();
  const gates = box.provider.snapshot().gates;
  assert.deepEqual(gates[1]?.git, { ...CLEAN, unstaged: 3 });
  assert.equal(gates[1]?.check, null);
});

test('a poll round reads no git while the window is not focused, when nothing is selected, or when the selected worktree is gone', async () => {
  const box = gitProvider(true);
  box.select(null);
  await box.provider.refreshAll('poll');
  box.select('w-gone');
  await box.provider.refreshAll('poll');
  assert.deepEqual(box.read, []);
  const noSelection = gitProvider(false);
  await noSelection.provider.refreshAll('poll');
  assert.deepEqual(noSelection.read, []);
});

test('a git read that never returns is not queued behind by the polls: two polls make no second call, and none follows when it ends', async () => {
  const box = gitProvider(true);
  box.select('w1');
  await box.provider.refreshAll('poll');
  await box.provider.refreshAll('poll');
  await box.provider.refreshAll('poll');
  assert.deepEqual(box.read, ['/repos/scratch']);
  box.answer()(CLEAN);
  await settle();
  assert.deepEqual(box.read, ['/repos/scratch']);
  assert.deepEqual(box.provider.snapshot().gates[0]?.git, CLEAN);
  await box.provider.refreshAll('poll');
  assert.deepEqual(box.read, ['/repos/scratch', '/repos/scratch']);
});

test('a branch, an upstream and a subject lose direction marks and zero-width characters before they are shown', () => {
  const status = branchStatus(['# branch.head feat/\u202elogin\u200b', '# branch.upstream origin/\u061cmain', ''].join('\0'));
  assert.equal(status.branch, 'feat/ login');
  assert.equal(status.upstream, 'origin/ main');
  assert.deepEqual(recentCommits('abc1234\u001ffix\u202e the\u200b thing\u001f2026-12-07T10:00:00+09:00\0').map((commit) => commit.subject), ['fix the thing']);
});

test('a git status that ends with no exit code is not called a timeout only', async () => {
  const stopped = () => Promise.resolve({ ok: false as const, code: null, stderr: '' });
  assert.deepEqual(await readGitStatus(stopped, '/repos/x'), { kind: 'unknown', detail: 'git status timed out or was stopped' });
});

test('the gate panel draws a GIT group with branch, upstream, changes and commits as plain text, and nothing when there is no reading', async () => {
  const { GatePanel } = await importTsx<{ GatePanel: (props: Record<string, unknown>) => unknown }>('src/renderer/components/GatePanel.tsx');
  const view = (git: GitReading | null): GateView => ({
    worktreeId: 'w1',
    git,
    checking: false,
    checkedAt: '2026-12-07T10:43:00',
    check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] },
    show: { kind: 'not_read' },
    score: null,
    denies: { kind: 'read', rows: [] },
    registryChanges: [],
  });
  const render = (git: GitReading | null) => renderToStaticMarkup(createElement(GatePanel as never, { worktreeName: 'main', view: view(git), openSessions: [], onJumpToSession: () => {} }));

  const commit = { hash: '4c1e9ab', subject: 'verdict PASS · approval recorded', committedAt: '2026-12-07T10:31:00+09:00' };
  const drawn = render({ ...CLEAN, upstream: 'origin/main', ahead: 2, behind: 0, unstaged: 3, commits: [commit] });
  assert.match(drawn, /aria-label="Git"/);
  assert.match(drawn, /origin\/main · 2 ahead/);
  assert.match(drawn, /3 unstaged/);
  assert.match(drawn, /class="gp-group gp-git" aria-label="Git"><div class="gp-section-title"[^>]*>GIT <span class="unverified-tag">names unverified<\/span>/);
  assert.match(drawn, /<ul class="gp-list gp-commits"[^>]*><li data-tip="verdict PASS · approval recorded\n2026-12-07T10:31:00\+09:00" aria-description="2026-12-07T10:31:00\+09:00"><span class="mono">4c1e9ab<\/span> verdict PASS · approval recorded<\/li>/);
  assert.doesNotMatch(drawn, /class="signed-approved"/);
  assert.doesNotMatch(drawn, /<button/);
  assert.doesNotMatch(render(null), /aria-label="Git"/);
  assert.match(render({ kind: 'unknown', detail: 'git status failed (128)' }), /git status failed \(128\)/);
});

test('the worktree a poll reads git for is the stored selection of a focused window, resolved to a registry id', () => {
  const worktrees = [
    { id: 'w1', path: '/repos/scratch' },
    { id: 'w2', path: '/repos/other' },
  ];
  const stored = (worktreePath: string) => ({ worktreePath, sessionId: null });
  assert.equal(focusedSelectionId(true, stored('/repos/other'), worktrees), 'w2');
  assert.equal(focusedSelectionId(true, stored('/repos/scratch'), worktrees), 'w1');
  assert.equal(focusedSelectionId(false, stored('/repos/other'), worktrees), null);
  assert.equal(focusedSelectionId(true, null, worktrees), null);
  assert.equal(focusedSelectionId(false, null, worktrees), null);
  assert.equal(focusedSelectionId(true, stored('/repos/unknown'), worktrees), null);
  assert.equal(focusedSelectionId(true, stored('/repos/scratch'), []), null);
  assert.equal(worktreeIdAt('/repos/other', worktrees), 'w2');
  assert.equal(worktreeIdAt('/repos/unknown', worktrees), null);
});

test('main gives the gate provider the selection of the focused window, read from its own state and registry', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(
    main,
    /new GateProvider\(\{[\s\S]*?selectedWorktreeId: \(\) =>\n {6}focusedSelectionId\(\n {8}currentWindow\(\)\?\.isFocused\(\) \?\? false,\n {8}appState\.state\(\)\.selection,\n {8}projects\.views\(\)\.flatMap\(\(project\) => project\.worktrees\),\n {6}\),/,
  );
});
