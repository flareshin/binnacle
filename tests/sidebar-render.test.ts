import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
      collapsedRoots: [],
      onToggleProject: ignore,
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
      collapsedRoots: [],
      onToggleProject: ignore,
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

test('the project row carries the ungated badge its ungated rows share, and only a row with another badge shows its own', async () => {
  const { projectWideBadge } = await import('../src/shared/gate.ts');
  assert.equal(projectWideBadge(['ungated', 'ungated']), 'ungated');
  assert.equal(projectWideBadge(['ungated (keel not installed)']), 'ungated (keel not installed)');
  assert.equal(projectWideBadge(['ungated', 'needs approval']), 'ungated');
  assert.equal(projectWideBadge(['ungated', 'unknown', 'ungated']), 'ungated');
  assert.equal(projectWideBadge(['ungated', null]), 'ungated');
  assert.equal(projectWideBadge([null, null]), null);
  assert.equal(projectWideBadge(['ungated', 'ungated (keel link drift)']), null);
  assert.equal(projectWideBadge(['needs approval', 'needs approval']), null);
  assert.equal(projectWideBadge(['unknown', 'unknown']), null);
  assert.equal(projectWideBadge([null, 'ungated']), 'ungated');
  assert.equal(projectWideBadge([null, 'needs approval']), null);
  assert.equal(projectWideBadge([]), null);

  const shared = render({}, 'ungated (keel not installed)');
  assert.match(shared, /<span class="project-name">binnacle<\/span><\/button><span class="gate-badge badge-dim project-badge" data-tip="keel is not installed, so nothing checks pushes and merges here">ungated \(keel not installed\)<\/span>/);
  assert.doesNotMatch(shared, /wt-badge-line/);
  assert.equal(shared.match(/ungated \(keel not installed\)<\/span>/g)?.length, 1);
  assert.match(shared, /aria-label="main, project folder, [^",]+, gate: ungated \(keel not installed\)"/);

  const unread = render({});
  assert.match(unread, /<span class="gate-badge badge-dim project-badge">checking…<\/span>/);
  assert.doesNotMatch(unread, /wt-badge-line/);

  const oneUnread = render({}, null, new Map([['w1', UNGATED_VIEW]]));
  assert.match(oneUnread, /<span class="gate-badge badge-dim project-badge"[^>]*>ungated<\/span>/);
  assert.doesNotMatch(oneUnread, /wt-badge-line/);
  assert.doesNotMatch(oneUnread, />checking…</);
});

test('rows draw no badge line until every row of the project was read once, and an unread row never draws one', async () => {
  const { gateBadgesSettled, rowDrawsBadge } = await import('../src/shared/gate.ts');
  assert.equal(gateBadgesSettled(false, [null, 'needs approval']), false);
  assert.equal(gateBadgesSettled(false, ['unknown', 'needs approval']), true);
  assert.equal(gateBadgesSettled(true, [null, 'needs approval']), true);
  assert.equal(gateBadgesSettled(false, []), true);

  assert.equal(rowDrawsBadge('needs approval', null, false), false);
  assert.equal(rowDrawsBadge('needs approval', null, true), true);
  assert.equal(rowDrawsBadge(null, null, true), false);
  assert.equal(rowDrawsBadge('ungated', 'ungated', true), false);
  assert.equal(rowDrawsBadge('unknown', 'ungated', true), true);

  const gatedView = { ...UNGATED_VIEW, check: { kind: 'unknown', detail: 'keel check failed' } };
  const firstReadOfTwo = render({}, null, new Map([['w1', gatedView]]));
  assert.doesNotMatch(firstReadOfTwo, /wt-badge-line/);
  assert.match(firstReadOfTwo, /project-badge">checking…<\/span>/);
  const bothRead = render({}, null, new Map([['w1', gatedView], ['w2', { ...gatedView, worktreeId: 'w2' }]]));
  assert.equal(bothRead.match(/class="wt-badge-line"/g)?.length, 2);
  assert.doesNotMatch(bothRead, />checking…</);
});

test('fifteen ungated rows and one unknown row: the project carries ungated once and only the unknown row draws a badge line', () => {
  const worktrees = Array.from({ length: 16 }, (_, index) => ({ id: `w${index}`, path: index === 0 ? '/repo' : `/repo-${index}`, branch: `b${index}`, head: null }));
  const gates = new Map<string, unknown>(worktrees.map((worktree) => [worktree.id, { ...UNGATED_VIEW, worktreeId: worktree.id }]));
  gates.set('w7', { ...UNGATED_VIEW, worktreeId: 'w7', check: { kind: 'unknown', detail: 'keel check failed' } });
  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, { projects: [{ ...PROJECT, worktrees }], sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w1', collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates, keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.match(html, /class="gate-badge badge-dim project-badge"[^>]*>ungated<\/span>/);
  assert.equal(html.match(/class="wt-badge-line"/g)?.length, 1);
  assert.match(html, /⎇ b7<\/span>.*?<span class="wt-badge-line" aria-hidden="true"><span class="gate-badge badge-dim"[^>]*>unknown<\/span>/);
  assert.equal(html.match(/gate: ungated"/g)?.length, 15);
});

test('the project name sits in its own truncating span, with the badge and the buttons outside it so a long name cannot push them out of view', () => {
  const html = render({}, 'ungated (keel not installed)');
  assert.match(html, /<span class="project-name">binnacle<\/span><\/button><span class="gate-badge[^"]*project-badge"[^>]*>[^<]+<\/span><span class="row-actions">/);
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.project-name \{\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n\}/);
  assert.match(css, /\.project-toggle \{[^}]*min-width: 0;/);
  assert.match(css, /\.project-badge \{[^}]*flex-shrink: 0;/);
  assert.match(css, /\.project-row \.row-actions \{[^}]*flex-shrink: 0;[^}]*margin-left: auto;/);
});

test('an approval queue row names the branches of the worktrees waiting on that chain, and skips a worktree no longer listed', async () => {
  const { queueBranches } = await importTsx<{ queueBranches: (projects: ProjectView[], entry: { chainId: string; repo: string; worktreeIds: string[] }) => string[] }>('src/renderer/components/Sidebar.tsx');
  const entry = { chainId: 'root-1', repo: 'binnacle', worktreeIds: ['w2', 'gone'] };
  assert.deepEqual(queueBranches([PROJECT], entry), ['claude/modest-bose-26d946']);
  assert.deepEqual(queueBranches([PROJECT], { ...entry, worktreeIds: ['gone'] }), []);

  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, { projects: [PROJECT], sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w1', collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [entry], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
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
    createElement(Sidebar, { projects: [], sessions: [], worktreeTitles: {}, selectedWorktreeId: null, collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.match(html, /<div class="empty-state"><span>No projects<\/span><\/div>/);
  assert.equal((html.match(/Add project/g) ?? []).length, 2);
  assert.match(html, /aria-label="Add project"/);
});

test('a project row is a disclosure button; collapsed it hides its rows, shows the waiting mark and marks that it holds the selection', () => {
  const ignore = () => {};
  const waiting = { id: 's1', worktreeId: 'w2', kind: 'terminal', label: 'Agent terminal 1', state: { phase: 'waiting', estimated: false } };
  const props = { projects: [PROJECT], sessions: [waiting], worktreeTitles: {}, selectedWorktreeId: 'w1', addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore };

  const expanded = renderToStaticMarkup(createElement(Sidebar, { ...props, collapsedRoots: [] }));
  assert.match(expanded, /<button type="button" class="project-toggle" aria-expanded="true" aria-label="binnacle"><span class="project-chevron" aria-hidden="true">▾<\/span><span class="project-name">binnacle<\/span><\/button>/);
  assert.match(expanded, /class="project-row "/);
  assert.equal(expanded.match(/class="worktree-line/g)?.length, 2);

  const collapsed = renderToStaticMarkup(createElement(Sidebar, { ...props, collapsedRoots: ['/repo'] }));
  assert.match(collapsed, /<div class="project-row holds-selection"/);
  assert.match(collapsed, /aria-expanded="false" aria-label="binnacle, a worktree in this project waits for your input, holds the selected worktree"><span class="project-chevron" aria-hidden="true">▸<\/span><span class="project-name">binnacle<\/span><span class="act-mark act-waiting" data-tip="a worktree in this project waits for your input" aria-hidden="true">●<\/span><\/button>/);
  assert.doesNotMatch(collapsed, /worktree-line/);
  assert.doesNotMatch(collapsed, /No other worktrees yet/);

  const quiet = renderToStaticMarkup(createElement(Sidebar, { ...props, sessions: [], selectedWorktreeId: null, collapsedRoots: ['/repo'] }));
  assert.match(quiet, /aria-expanded="false" aria-label="binnacle">/);
  assert.doesNotMatch(quiet, /act-waiting|holds-selection/);
});

test('a project with a problem offers no New worktree button; Remove project stays', () => {
  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, { projects: [{ ...PROJECT, problem: 'The folder /repo is not there', worktrees: [] }], sessions: [], worktreeTitles: {}, selectedWorktreeId: null, collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.doesNotMatch(html, /New worktree/);
  assert.match(html, /aria-label="Remove project binnacle"/);
  assert.match(html, /<div class="inline-error" role="alert">The folder \/repo is not there<\/div>/);
});

test('App keeps the collapsed roots from the snapshot, toggles them at once and saves them through main', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const collapsedRoots = ownCollapsedRoots \?\? snapshot\?\.collapsedProjects \?\? \[\];/);
  assert.match(app, /setOwnCollapsedRoots\(collapsed \? \[\.\.\.collapsedRoots, project\.root\] : collapsedRoots\.filter\(\(root\) => root !== project\.root\)\);\n\s+void api\.setProjectCollapsed\(project\.id, collapsed\);/);
  assert.match(app, /collapsedRoots=\{collapsedRoots\}/);
  assert.match(app, /onToggleProject=\{toggleProject\}/);
  assert.match(app, /setSheet\(null\);\n\s+setOwnCollapsedRoots\(\(own\) => own\?\.filter\(\(root\) => root !== project\.root\) \?\? null\);\n\s+await api\.removeProject\(project\.id\);/);
});

test('a row git no longer lists says so under its name and in its label, and offers no Remove worktree', () => {
  const ignore = () => {};
  const unlisted = { id: 'w2', path: '/repo-feat', branch: 'feat', head: null, unlisted: true };
  const html = renderToStaticMarkup(
    createElement(Sidebar, { projects: [{ ...PROJECT, worktrees: [PROJECT.worktrees[0], unlisted] }], sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w2', collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.match(html, /<span class="wt-unlisted" data-tip="git no longer lists this worktree\. Its sessions keep running; the row goes away once none is running\." aria-hidden="true">git no longer lists this worktree<\/span>/);
  assert.match(html, /aria-label="feat, git no longer lists this worktree, /);
  assert.doesNotMatch(html, /aria-label="Remove worktree feat"/);
  assert.equal(html.match(/wt-unlisted/g)?.length, 1);
});

test('the session area of a worktree git no longer lists says so above its tabs', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /worktreeNote=\{selectedWorktree\?\.unlisted \? UNLISTED_WORKTREE_NOTE : null\}/);
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(area, /\{props\.worktreeNote !== null && \(\n\s+<div className="placeholder-note session-worktree-note" role="status">\n\s+\{props\.worktreeNote\}\n\s+<\/div>\n\s+\)\}\n\s+<div className="session-canvas">/);
});
