import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { gitArgv } from '../src/main/git.ts';
import { branchStatus, readGitStatus, recentCommits } from '../src/main/gitStatus.ts';
import { GateProvider } from '../src/main/gateProvider.ts';
import { gitChangesText, gitUpstreamText, type GateView, type GitReading } from '../src/shared/gate.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { gitSandbox } from './helpers/gitFixture.ts';
import { importTsx } from './helpers/renderTsx.ts';

const CLEAN: Extract<GitReading, { kind: 'read' }> = { kind: 'read', branch: 'main', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, commits: [] };

test('the two git reads are fixed argv: a porcelain v2 status and a five-commit log that shows no patch and checks no signature', () => {
  assert.deepEqual(gitArgv('branchStatus'), ['-c', 'core.fsmonitor=false', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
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

test('the log reads as at most five commits with a subject cut at 120 characters; malformed records are dropped', () => {
  const record = (index: number, subject: string) => `${index === 0 ? '' : '\n'}abc000${index}\u001f${subject}\u001f2026-12-07T10:0${index}:00+09:00`;
  const log = [record(0, 'first'), record(1, 'x'.repeat(130)), 'garbage', record(2, ''), record(3, 'c'), record(4, 'd'), record(5, 'e'), record(6, 'f')].join('\0');
  const commits = recentCommits(log);
  assert.deepEqual(commits.map((commit) => commit.hash), ['abc0000', 'abc0001', 'abc0002', 'abc0003', 'abc0004']);
  assert.equal(commits[1]!.subject, `${'x'.repeat(120)}…`);
  assert.deepEqual(commits[0], { hash: 'abc0000', subject: 'first', committedAt: '2026-12-07T10:00:00+09:00' });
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

test('the panel texts: clean, counts in a fixed order, and an upstream that is absent, gone, level, ahead or behind', () => {
  assert.equal(gitChangesText(CLEAN), 'clean');
  assert.equal(gitChangesText({ ...CLEAN, staged: 1, unstaged: 3, untracked: 2, conflicted: 1 }), '1 conflicted · 1 staged · 3 unstaged · 2 untracked');
  assert.equal(gitUpstreamText(CLEAN), 'none');
  assert.equal(gitUpstreamText({ ...CLEAN, upstream: 'origin/main' }), 'origin/main · gone');
  assert.equal(gitUpstreamText({ ...CLEAN, upstream: 'origin/main', ahead: 0, behind: 0 }), 'origin/main · up to date');
  assert.equal(gitUpstreamText({ ...CLEAN, upstream: 'origin/main', ahead: 2, behind: 1 }), 'origin/main · 2 ahead · 1 behind');
});

test('the gate provider puts the git reading of each worktree into its view', async () => {
  const read: string[] = [];
  const provider = new GateProvider({
    runKeel: () => Promise.resolve({ kind: 'failed', detail: 'no keel' } as never),
    keelPath: null,
    env: {} as never,
    logsDir: '/nonexistent',
    worktrees: () => [{ id: 'w1', path: '/repos/scratch', projectRoot: '/repos/scratch' }],
    sessionIdsIn: () => [],
    readLogTail: () => Promise.resolve({ kind: 'read', lines: [] } as never),
    now: () => new Date('2026-12-07T10:00:00Z'),
    log: () => {},
    notifyChanged: () => {},
    readGit: (worktreePath) => {
      read.push(worktreePath);
      return Promise.resolve(CLEAN);
    },
  });
  await provider.refreshAll('test');
  assert.deepEqual(read, ['/repos/scratch']);
  assert.deepEqual(provider.snapshot().gates[0]?.git, CLEAN);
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
  });
  const render = (git: GitReading | null) => renderToStaticMarkup(createElement(GatePanel as never, { worktreeName: 'main', view: view(git), openSessions: [], onJumpToSession: () => {} }));

  const commit = { hash: '4c1e9ab', subject: '<b>approve</b> me', committedAt: '2026-12-07T10:31:00+09:00' };
  const drawn = render({ ...CLEAN, upstream: 'origin/main', ahead: 2, behind: 0, unstaged: 3, commits: [commit] });
  assert.match(drawn, /aria-label="Git"/);
  assert.match(drawn, /origin\/main · 2 ahead/);
  assert.match(drawn, /3 unstaged/);
  assert.match(drawn, /4c1e9ab<\/span> &lt;b&gt;approve&lt;\/b&gt; me/);
  assert.doesNotMatch(drawn, /<button/);
  assert.doesNotMatch(render(null), /aria-label="Git"/);
  assert.match(render({ kind: 'unknown', detail: 'git status failed (128)' }), /git status failed \(128\)/);
});
