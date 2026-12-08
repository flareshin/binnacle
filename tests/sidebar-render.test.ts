import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProjectView, WorktreeTitles } from '../src/shared/ipc.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { Sidebar } = await importTsx<{ Sidebar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sidebar.tsx');

const PROJECT: ProjectView = {
  id: 'p1',
  name: 'binnacle',
  root: '/repo',
  problem: null,
  worktrees: [
    { id: 'w1', path: '/repo', branch: 'main', head: 'a'.repeat(40) },
    { id: 'w2', path: '/repo/.claude/worktrees/modest-bose-26d946', branch: 'claude/modest-bose-26d946', head: 'b'.repeat(40) },
  ],
};

const UNGATED_VIEW = { worktreeId: 'w1', git: null, checking: false, checkedAt: null, check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] }, show: { kind: 'not_read' }, score: null, denies: { kind: 'read', rows: [] } };

function render(worktreeTitles: WorktreeTitles, keelLessBadge: string | null = null, gates: Map<string, unknown> = new Map()): string {
  const ignore = () => {};
  return renderToStaticMarkup(
    createElement(Sidebar, {
      projects: [PROJECT],
      sessions: [],
      worktreeTitles,
      selectedWorktreeId: 'w1',
      addProjectError: null,
      gates,
      keelLessBadge,
      queue: [],
      showUnread: [],
      approvalError: null,
      onOpenApproval: ignore,
      onSelectWorktree: ignore,
      onAddProject: ignore,
      onNewWorktree: ignore,
      onRemoveWorktree: ignore,
      onRemoveProject: ignore,
    }),
  );
}

test('a worktree row shows its Claude session title under the branch name and reads it last, named as a session title', () => {
  const html = render({ w2: 'keel 업데이트 연동' });
  assert.match(html, /<span class="wt-title" data-tip="keel 업데이트 연동">keel 업데이트 연동<\/span>/);
  assert.match(html, /aria-label="claude\/modest-bose-26d946, [^",]+, [^",]+, session title: keel 업데이트 연동"/);
  assert.equal(html.match(/class="wt-title"/g)?.length, 1);
});

test('a worktree row with no session title keeps its branch-only label and draws no title line', () => {
  const html = render({});
  assert.doesNotMatch(html, /wt-title/);
  assert.doesNotMatch(html, /session title/);
  assert.doesNotMatch(html, /No other worktrees yet/);
  assert.match(html, /<div class="placeholder-note">Nothing needs your approval\. A review that passed and waits for your signature is listed here\.<\/div>/);
  assert.match(html, /aria-label="main, project folder, [^",]+, [^",]+"/);
});

test('a session title is escaped as text, never rendered as markup', () => {
  const html = render({ w1: '<img src=x onerror=alert(1)>' });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('a project with only its own folder says no other worktrees exist yet, and a gate badge explains itself on hover', () => {
  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, {
      projects: [{ ...PROJECT, worktrees: [PROJECT.worktrees[0]] }],
      sessions: [],
      worktreeTitles: {},
      selectedWorktreeId: 'w1',
      addProjectError: null,
      gates: new Map([['w1', UNGATED_VIEW]]),
      keelLessBadge: null,
      queue: [],
      showUnread: [],
      approvalError: null,
      onOpenApproval: ignore,
      onSelectWorktree: ignore,
      onAddProject: ignore,
      onNewWorktree: ignore,
      onRemoveWorktree: ignore,
      onRemoveProject: ignore,
    }),
  );
  assert.match(html, /<span>No other worktrees yet<\/span>/);
  assert.match(html, /class="gate-badge badge-dim project-badge" data-tip="This repo is not in keel&#x27;s registry, so keel does not check its pushes and merges">ungated</);
  assert.doesNotMatch(html, /wt-badge-line/);
});

test('the row of the folder added as the project says so, and a worktree made from it does not', () => {
  const html = render({});
  assert.equal(html.match(/class="wt-own-folder"/g)?.length, 1);
  assert.match(html, /⎇ main<\/span><span class="wt-own-folder" data-tip="The folder you added as the project\. Its other rows are worktrees made from it; this one cannot be removed here\." aria-hidden="true">project folder<\/span>/);
  assert.match(html, /aria-label="claude\/modest-bose-26d946, [^",]+, [^",]+"/);
  assert.doesNotMatch(html, /aria-label="Remove worktree main"/);
});

test('when every row of a project is ungated for the same reason the project row carries the badge once and the rows hide theirs', async () => {
  const { projectWideBadge } = await import('../src/shared/gate.ts');
  assert.equal(projectWideBadge(['ungated', 'ungated']), 'ungated');
  assert.equal(projectWideBadge(['ungated (keel not installed)']), 'ungated (keel not installed)');
  assert.equal(projectWideBadge(['ungated', 'needs approval']), null);
  assert.equal(projectWideBadge(['ungated', null]), 'ungated');
  assert.equal(projectWideBadge([null, null]), null);
  assert.equal(projectWideBadge(['ungated', 'ungated (keel link drift)']), null);
  assert.equal(projectWideBadge(['needs approval', 'needs approval']), null);
  assert.equal(projectWideBadge([null, 'ungated']), 'ungated');
  assert.equal(projectWideBadge([null, 'needs approval']), null);
  assert.equal(projectWideBadge([]), null);

  const shared = render({}, 'ungated (keel not installed)');
  assert.match(shared, /▾ binnacle<span class="gate-badge badge-dim project-badge" data-tip="keel is not installed, so nothing checks pushes and merges here">ungated \(keel not installed\)<\/span>/);
  assert.doesNotMatch(shared, /wt-badge-line/);
  assert.equal(shared.match(/ungated \(keel not installed\)<\/span>/g)?.length, 1);
  assert.match(shared, /aria-label="main, project folder, [^",]+, gate: ungated \(keel not installed\)"/);

  const unread = render({});
  assert.doesNotMatch(unread, /project-badge/);
  assert.equal(unread.match(/class="wt-badge-line"/g)?.length, 2);

  const oneUnread = render({}, null, new Map([['w1', UNGATED_VIEW]]));
  assert.match(oneUnread, /▾ binnacle<span class="gate-badge badge-dim project-badge"[^>]*>ungated<\/span>/);
  assert.equal(oneUnread.match(/class="wt-badge-line"/g)?.length, 1);
  assert.doesNotMatch(oneUnread.slice(0, oneUnread.indexOf('claude/modest-bose-26d946')), /wt-badge-line/);
});

test('an approval queue row names the branches of the worktrees waiting on that chain, and skips a worktree no longer listed', async () => {
  const { queueBranches } = await importTsx<{ queueBranches: (projects: ProjectView[], entry: { chainId: string; repo: string; worktreeIds: string[] }) => string[] }>('src/renderer/components/Sidebar.tsx');
  const entry = { chainId: 'root-1', repo: 'binnacle', worktreeIds: ['w2', 'gone'] };
  assert.deepEqual(queueBranches([PROJECT], entry), ['claude/modest-bose-26d946']);
  assert.deepEqual(queueBranches([PROJECT], { ...entry, worktreeIds: ['gone'] }), []);

  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, { projects: [PROJECT], sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w1', addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [entry], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.match(html, /<span class="aq-chain">root-1<\/span><span class="aq-branches"> · claude\/modest-bose-26d946<\/span>/);
});

test('the rail row of the project folder says so in its label', async () => {
  const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const html = renderToStaticMarkup(createElement(SidebarRail, { projects: [PROJECT], sessions: [], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w1', onSelectWorktree: () => {}, onAddProject: () => {} }));
  assert.match(html, /aria-label="main, project folder, /);
  assert.match(html, /aria-label="claude\/modest-bose-26d946, (?!project folder)/);
});

test('with no projects the sidebar says so and leaves the adding to its header button and the centre', () => {
  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, { projects: [], sessions: [], worktreeTitles: {}, selectedWorktreeId: null, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.match(html, /<div class="empty-state"><span>No projects<\/span><\/div>/);
  assert.equal((html.match(/Add project/g) ?? []).length, 2);
  assert.match(html, /aria-label="Add project"/);
});
