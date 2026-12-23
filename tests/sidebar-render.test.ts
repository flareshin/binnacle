import assert from 'node:assert/strict';
import { containedTip } from '../src/shared/worktreeFolder.ts';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BARE_REPOSITORY_ERROR, type ProjectView, type WorktreeTitles } from '../src/shared/ipc.ts';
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

const UNGATED_VIEW = { worktreeId: 'w1', git: null, checking: false, checkedAt: null, check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] }, show: { kind: 'not_read' }, score: null, denies: { kind: 'read', rows: [] }, registryChanges: [] };

function render(worktreeTitles: WorktreeTitles, keelLessBadge: string | null = null, gates: Map<string, unknown> = new Map(), addProjectError: string | null = null): string {
  const ignore = () => {};
  return renderToStaticMarkup(
    createElement(Sidebar, {
      projects: [PROJECT],
      sessions: [],
      worktreeTitles,
      selectedWorktreeId: 'w1',
      collapsedRoots: [],
      onToggleProject: ignore,
      addProjectError,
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
  assert.match(html, /<div class="placeholder-note">Nothing needs your approval\. A review that passed and waits for your approval is listed here\.<\/div>/);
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
  assert.match(html, /<span class="wt-name">main<\/span><span class="wt-own-folder" data-tip="The folder you added as the project\. Its other rows are worktrees made from it; this one cannot be removed here\." aria-hidden="true">project folder<\/span>/);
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
  assert.match(shared, /<span class="project-badge-line"><span class="gate-badge badge-dim project-badge" data-tip="keel is not installed, so nothing checks pushes and merges here">ungated \(keel not installed\)<\/span><\/span>/);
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
  assert.match(html, /<span class="wt-name">b7<\/span>.*?<span class="wt-badge-line" aria-hidden="true"><span class="gate-badge badge-dim"[^>]*>unknown<\/span>/);
  assert.equal(html.match(/gate: ungated"/g)?.length, 15);
});

test('the project name shares its line only with the two buttons, and the badge takes its own line under it, so a long name keeps its room and cannot push the badge or the buttons out of view', () => {
  const html = render({}, 'ungated (keel not installed)');
  assert.match(html, /<span class="project-name">binnacle<\/span><\/button><span class="row-actions">.*?<\/span><span class="project-badge-line"><span class="gate-badge[^"]*project-badge"[^>]*>[^<]+<\/span><\/span><\/div>/);
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.project-name \{\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n\}/);
  assert.match(css, /\.project-row \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.project-toggle \{\n  flex: 1 1 0;[^}]*min-width: 0;/);
  assert.match(css, /\.project-badge-line,\n\.project-selected \{\n  flex-basis: 100%;\n  min-width: 0;\n  padding-left: 16px;\n\}/);
  assert.ok(html.indexOf('aria-label="Remove project binnacle"') < html.indexOf('aria-label="New worktree in binnacle"'), 'the plus ends the row, under the header plus');
  assert.match(css, /\.project-badge \{\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;/);
  assert.doesNotMatch(css, /\.project-badge \{[^}]*flex-shrink: 0;/);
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
  const html = renderToStaticMarkup(createElement(SidebarRail, { projects: [PROJECT], sessions: [], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w1', collapsedRoots: [], onSelectWorktree: () => {}, onToggleProject: () => {}, onAddProject: () => {} }));
  assert.match(html, /aria-label="main, project folder, /);
  assert.match(html, /aria-label="claude\/modest-bose-26d946, (?!project folder)/);
});

test('the rail groups worktrees under a short project marker named by its tip, with a rule between projects; a collapsed project is one entry that keeps the waiting mark and the selected look', async () => {
  const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const docs: ProjectView = { id: 'p2', name: 'docs-site', root: '/docs', problem: null, worktrees: [{ id: 'w3', path: '/docs', branch: 'main', head: null }, { id: 'w4', path: '/docs-nav', branch: 'nav', head: null }] };
  const waiting = { id: 's1', worktreeId: 'w4', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } };
  const rail = (collapsedRoots: string[]) =>
    renderToStaticMarkup(createElement(SidebarRail, { projects: [PROJECT, docs], sessions: [waiting], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w4', collapsedRoots, onSelectWorktree: () => {}, onToggleProject: () => {}, onAddProject: () => {} }));

  const expanded = rail([]);
  assert.equal(expanded.match(/<li class="rail-project">/g)?.length, 2);
  assert.match(expanded, /<li class="rail-project"><button type="button" class="rail-project-toggle " data-focus-key="project-toggle:[^"]+" aria-expanded="true" aria-label="binnacle" data-tip="binnacle"><span class="rail-project-marker" aria-hidden="true">▾bi<\/span><\/button><ul class="rail-worktrees">/);
  assert.match(expanded, /aria-label="docs-site" data-tip="docs-site"><span class="rail-project-marker" aria-hidden="true">▾do<\/span>/);
  assert.equal(expanded.match(/class="rail-row/g)?.length, 4);

  const collapsed = rail(['/docs']);
  assert.equal(collapsed.match(/class="rail-row/g)?.length, 2);
  assert.match(collapsed, /<button type="button" class="rail-project-toggle selected" data-focus-key="project-toggle:[^"]+" aria-expanded="false" aria-label="docs-site, a worktree in this project waits for your input, holds the selected worktree nav" data-tip="docs-site"><span class="rail-project-marker" aria-hidden="true">▸do<\/span><span class="row-marks"><span class="act-mark act-waiting" data-tip="a worktree in this project waits for your input" aria-hidden="true">●<\/span><span class="unseen-mark" aria-hidden="true"><\/span><\/span><\/button><\/li>/);

  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.rail-project \+ \.rail-project \{\n  padding-top: 6px;\n  border-top: 1px solid var\(--border\);\n\}/);
  assert.match(css, /\.rail-row\.selected,\n\.rail-project-toggle\.selected \{/);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  const railCall = app.slice(app.indexOf('<SidebarRail'), app.indexOf('/>', app.indexOf('<SidebarRail')));
  assert.ok(railCall.includes('collapsedRoots={collapsedRoots}'));
  assert.ok(railCall.includes('onToggleProject={toggleProject}'));
});

test('a row whose folder is gone says so on a muted line with the path in its tip and in its label, keeps Remove worktree, and both marks show when git no longer lists it either', () => {
  const ignore = () => {};
  const gone = { id: 'w2', path: '/repo-feat', branch: 'feat', head: null, folderGone: true };
  const html = (worktree: Record<string, unknown>) =>
    renderToStaticMarkup(
      createElement(Sidebar, { projects: [{ ...PROJECT, worktrees: [PROJECT.worktrees[0], worktree] }], sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w2', collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
    );
  const only = html(gone);
  assert.match(only, /<span class="wt-unlisted" data-tip="\/repo-feat is not there" aria-hidden="true">folder not there<\/span>/);
  assert.match(only, /aria-label="feat, folder not there, /);
  assert.match(only, /aria-label="Remove worktree feat"/);
  const both = html({ ...gone, unlisted: true });
  assert.match(both, /aria-label="feat, folder not there, git no longer lists this worktree, /);
  assert.equal(both.match(/class="wt-unlisted"/g)?.length, 2);
  assert.doesNotMatch(both, /aria-label="Remove worktree feat"/);
});

test('a worktree whose commits are all in the base branch says so on a muted line and in its label, and its tip says what that does and does not mean', () => {
  const ignore = () => {};
  const html = (worktree: Record<string, unknown>) =>
    renderToStaticMarkup(
      createElement(Sidebar, { projects: [{ ...PROJECT, worktrees: [PROJECT.worktrees[0], worktree] }], sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w2', collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
    );
  const contained = html({ id: 'w2', path: '/repo-feat', branch: 'feat', head: null, containedIn: 'origin/main' });
  assert.match(contained, /<span class="wt-contained" data-tip="([^"]*)" aria-hidden="true">in origin\/main<\/span>/);
  assert.match(contained, /aria-label="feat, in origin\/main, /);
  assert.equal(containedTip('origin/main'), 'Every commit of this branch is already in origin/main as last fetched: it was merged there, or it has no commit of its own yet. A squash or rebase merge does not show here, and uncommitted changes are not counted.');
  assert.doesNotMatch(html({ id: 'w2', path: '/repo-feat', branch: 'feat', head: null }), /in origin\/main/);
});

test('a row whose folder is gone draws no gate badge and names no gate state, before and after the badges settle, in the sidebar and in the rail, and does not hold the other rows back', async () => {
  const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const ignore = () => {};
  const project = { ...PROJECT, worktrees: [PROJECT.worktrees[0], { id: 'w2', path: '/repo-feat', branch: 'feat', head: null, folderGone: true }, { id: 'w3', path: '/repo-fix', branch: 'fix', head: null }] };
  const unknownView = (worktreeId: string, detail: string) => ({ ...UNGATED_VIEW, worktreeId, check: { kind: 'unknown', detail } });
  const otherRowsRead = new Map<string, unknown>([['w1', UNGATED_VIEW], ['w3', unknownView('w3', 'keel check failed')]]);
  const allRead = new Map<string, unknown>([...otherRowsRead, ['w2', unknownView('w2', 'The folder is not there')]]);
  const sidebar = (gates: Map<string, unknown>) =>
    renderToStaticMarkup(
      createElement(Sidebar, { projects: [project], sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w1', collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates, keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
    );
  const goneRow = (html: string) => {
    const start = html.lastIndexOf('<div class="worktree-line', html.indexOf('aria-label="feat,'));
    return html.slice(start, html.indexOf('</div>', start));
  };
  const rows = [new Map<string, unknown>(), otherRowsRead, allRead].map((gates) => goneRow(sidebar(gates)));
  assert.equal(new Set(rows).size, 1, 'the gone row is drawn the same before and after the badges settle');
  assert.doesNotMatch(rows[0]!, /wt-badge-line|gate:/);
  assert.match(rows[0]!, /aria-label="feat, folder not there, [^",]+"/);

  const settledWithoutIt = sidebar(otherRowsRead);
  assert.doesNotMatch(settledWithoutIt, />checking…</);
  assert.match(settledWithoutIt, /<span class="wt-name">fix<\/span>(?:(?!worktree-line).)*class="wt-badge-line"/);

  const rail = (gates: Map<string, unknown>) =>
    renderToStaticMarkup(createElement(SidebarRail, { projects: [project], sessions: [], gates, keelLessBadge: null, queue: [], selectedWorktreeId: 'w1', collapsedRoots: [], onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore }));
  for (const gates of [new Map<string, unknown>(), allRead]) {
    const html = rail(gates);
    assert.match(html, /aria-label="feat, folder not there, [^",]+" data-tip="feat, folder not there, [^",]+"><span class="row-marks"><span class="act-mark act-none" aria-hidden="true">·<\/span><span class="unseen-mark" aria-hidden="true"><\/span><\/span><span class="rail-name" aria-hidden="true">feat<\/span><span class="rail-code" aria-hidden="true"><\/span><\/button>/);
  }
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.rail-code \{\n  min-height: 1lh;/, 'an empty rail code keeps the row as tall as the others');
});

test('the collapsed gate rail draws no gate code and names no gate state for a worktree whose folder is gone, as the sidebar and the left rail do', async () => {
  const { GateRail } = await importTsx<{ GateRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const rail = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(GateRail, { view: null, keelLessBadge: null, expanded: false, onToggle: () => {}, folderGone: false, ...props }));
  const goneRail = /aria-label="Gate panel, folder not there" data-tip="folder not there"><span aria-hidden="true">‹<\/span><span class="rail-code" aria-hidden="true"><\/span><\/button>/;
  for (const props of [{ view: null }, { view: UNGATED_VIEW }, { view: UNGATED_VIEW, keelLessBadge: 'ungated' }]) {
    const html = rail({ ...props, folderGone: true });
    assert.match(html, goneRail, JSON.stringify(props));
    assert.doesNotMatch(html, /gate:/);
  }
  assert.match(rail({ view: UNGATED_VIEW }), /aria-label="Gate panel, gate: ungated" data-tip="gate: ungated"><span aria-hidden="true">‹<\/span><span class="rail-code" aria-hidden="true">UG<\/span>/);
  assert.match(rail({ view: null }), /<span class="rail-code" aria-hidden="true">…<\/span>/);
});

test('with no projects the sidebar says so and offers Add project… under it', () => {
  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, { projects: [], sessions: [], worktreeTitles: {}, selectedWorktreeId: null, collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.match(html, /<div class="empty-state"><span>No projects<\/span><button type="button" class="link-btn">Add project…<\/button><\/div>/);
  assert.equal((html.match(/Add project/g) ?? []).length, 3);
  assert.match(html, /aria-label="Add project"/);
});

test('a project row is a disclosure button; collapsed it hides its rows, shows the waiting mark and marks that it holds the selection', () => {
  const ignore = () => {};
  const waiting = { id: 's1', worktreeId: 'w2', kind: 'terminal', label: 'Agent terminal 1', state: { phase: 'waiting', estimated: false } };
  const props = { projects: [PROJECT], sessions: [waiting], worktreeTitles: {}, selectedWorktreeId: 'w1', addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore };

  const expanded = renderToStaticMarkup(createElement(Sidebar, { ...props, collapsedRoots: [] }));
  assert.match(expanded, /<button type="button" class="project-toggle" aria-expanded="true" aria-label="binnacle" data-focus-key="project-toggle:p1"><span class="project-chevron" aria-hidden="true">▾<\/span><span class="project-name">binnacle<\/span><\/button>/);
  assert.match(expanded, /<div class="project-row " data-tip="\/repo" aria-description="\/repo" data-focus-row="project-toggle:p1">/);
  assert.equal(expanded.match(/class="worktree-line/g)?.length, 2);

  const collapsed = renderToStaticMarkup(createElement(Sidebar, { ...props, collapsedRoots: ['/repo'] }));
  assert.match(collapsed, /<div class="project-row holds-selection"/);
  assert.match(collapsed, /aria-expanded="false" aria-label="binnacle, a worktree in this project waits for your input, holds the selected worktree main" data-focus-key="project-toggle:p1"><span class="project-chevron" aria-hidden="true">▸<\/span><span class="project-name">binnacle<\/span><span class="row-marks"><span class="act-mark act-waiting" data-tip="a worktree in this project waits for your input" aria-hidden="true">●<\/span><span class="unseen-mark" aria-hidden="true"><\/span><\/span><\/button>/);
  assert.doesNotMatch(collapsed, /worktree-line/);
  assert.doesNotMatch(collapsed, /No other worktrees yet/);

  const quiet = renderToStaticMarkup(createElement(Sidebar, { ...props, sessions: [], selectedWorktreeId: null, collapsedRoots: ['/repo'] }));
  assert.match(quiet, /aria-expanded="false" aria-label="binnacle" data-focus-key="project-toggle:p1">/);
  assert.doesNotMatch(quiet, /act-waiting|holds-selection/);
});

test('a collapsed project holding the selection names the selected worktree on a muted line under it and in its label; expanded it does not', () => {
  const ignore = () => {};
  const props = { projects: [PROJECT], sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w2', addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore };
  const collapsed = renderToStaticMarkup(createElement(Sidebar, { ...props, collapsedRoots: ['/repo'] }));
  assert.match(collapsed, /aria-label="binnacle, holds the selected worktree claude\/modest-bose-26d946"/);
  assert.match(collapsed, /<\/span><span class="project-selected" aria-hidden="true">claude\/modest-bose-26d946<\/span>/);
  const expanded = renderToStaticMarkup(createElement(Sidebar, { ...props, collapsedRoots: [] }));
  assert.doesNotMatch(expanded, /project-selected|holds the selected/);
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.project-selected \{\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  font-family: var\(--font-mono\);\n  font-size: 11px;\n  font-weight: 400;\n  color: var\(--text-muted\);\n\}/);
});

test('a rail gate code takes the colour of its badge only for needs fixes and needs approval', async () => {
  const { GateRail } = await importTsx<{ GateRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const codeClass = (badge: string, folderGone = false) => /<span class="(rail-code[^"]*)"/.exec(renderToStaticMarkup(createElement(GateRail, { view: null, keelLessBadge: badge, folderGone, expanded: false, onToggle: () => {} })))?.[1];
  assert.equal(codeClass('NEEDS_FIXES'), 'rail-code rail-code-rose');
  assert.equal(codeClass('needs approval'), 'rail-code rail-code-amber');
  for (const badge of ['approval recorded', 'push-ready*', 'not ready', 'ungated', 'unknown']) assert.equal(codeClass(badge), 'rail-code', badge);
  assert.equal(codeClass('NEEDS_FIXES', true), 'rail-code');
});

test('a project with a problem offers no New worktree button; Remove project stays', () => {
  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, { projects: [{ ...PROJECT, problem: 'The folder is not there', worktrees: [] }], sessions: [], worktreeTitles: {}, selectedWorktreeId: null, collapsedRoots: [], onToggleProject: ignore, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.doesNotMatch(html, /New worktree/);
  assert.match(html, /aria-label="Remove project binnacle"/);
  assert.match(html, /<div class="inline-error project-problem" role="alert" data-tip="\/repo" aria-description="\/repo">The folder is not there<\/div>/);
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.project-problem \{\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n\}/);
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
  assert.match(app, /worktreeNote=\{selectedWorktreeNote\(projects, selectedWorktreeId, archivedPaths\)\}/);
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(area, /\{props\.worktreeNote !== null && \(\n\s+<div className="placeholder-note session-worktree-note" role="status">\n\s+\{props\.worktreeNote\}\n\s+<\/div>\n\s+\)\}\n\s+\{props\.goneFolder !== null && tabs\.length > 0 && \(/);
});

test('a rail row names its worktree in six cells: a short name whole, a long one as the start and the end of its last path segment', async () => {
  const { worktreeRailName, RAIL_NAME_CELLS } = await import('../src/shared/worktreeName.ts');
  const named = (branch: string | null, head: string | null = null) => worktreeRailName({ branch, head });
  assert.equal(RAIL_NAME_CELLS, 6);
  assert.equal(named('main'), 'main');
  assert.equal(named('w10'), 'w10');
  assert.equal(named('feat-x'), 'feat-x', 'six cells fit whole');
  assert.equal(named('feat-xy'), 'fe…xy');
  assert.equal(named('claude/upbeat-saha-e9f770'), 'up…70', 'the folder every branch shares says nothing');
  assert.equal(named('feat/로그인-개선'), '로…선', 'a Korean character takes two cells');
  assert.equal(named('한글'), '한글');
  assert.equal(named('release/'), 're…e/', 'a name with nothing after its last slash is cut whole');
  assert.equal(named(null, 'abcdef1234567'), 'de…12');
  assert.equal(named(null), 'de…ed');
  assert.equal(named('x ●'), 'x ?', 'a typed status mark is not drawn as one');
  const lists = [
    ['app/s9-fixes', 'Test', 'claude/amazing-swanson-1ce9f3', 'claude/upbeat-saha-e9f770', 'claude/serene-curie-80e097', 'claude/frosty-fermi-b24e89', 'claude/charming-sammet-50f54a'],
    ['main', 'feat/로그인-개선', 'fix/a-very-long-branch-name-that-keeps-going-and-going-to-test-truncation', 'w10', 'w11', 'w12', 'w13', 'w14', 'w3', 'w7', 'w8', 'w9'],
  ];
  for (const branches of lists) assert.equal(new Set(branches.map((branch) => named(branch))).size, branches.length, 'every row of a real list reads differently');
});

test('a rail row draws its marks, then the worktree name, then the gate code, and keeps its full name in the label and tooltip', async () => {
  const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const project: ProjectView = { id: 'p1', name: 'web', root: '/web', problem: null, worktrees: [{ id: 'w1', path: '/web-login', branch: 'claude/upbeat-saha-e9f770', head: null }] };
  const html = renderToStaticMarkup(createElement(SidebarRail, { projects: [project], sessions: [], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: null, collapsedRoots: [], onSelectWorktree: () => {}, onToggleProject: () => {}, onAddProject: () => {} }));
  assert.match(html, /aria-label="claude\/upbeat-saha-e9f770, [^"]+" data-tip="claude\/upbeat-saha-e9f770, [^"]+"><span class="row-marks">(?:(?!rail-name).)*<\/span><span class="rail-name" aria-hidden="true">up…70<\/span><span class="rail-code" aria-hidden="true">…<\/span><\/button>/);
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.rail-name \{\n  max-width: 100%;\n  overflow: hidden;\n  white-space: nowrap;\n  font-family: var\(--font-mono\);\n  font-size: 11px;\n  line-height: 1\.2;\n  color: var\(--text-primary\);\n\}/, 'one line of the smallest type, never wider than the row');
});

test('rows of one project that would read the same in the rail are named by the part that differs, cut at a separator', async () => {
  const { worktreeRailNames } = await import('../src/shared/worktreeName.ts');
  const named = (...branches: string[]) => worktreeRailNames(branches.map((branch) => ({ branch, head: null })));
  assert.deepEqual(named('feat/login', 'fix/login', 'main'), ['feat', 'fix', 'main']);
  assert.deepEqual(named('feature/JIRA-1234-a', 'feature/JIRA-5678-a'), ['1234', '5678']);
  assert.deepEqual(named('a/x', 'b/x', 'c/y-long-name', 'd/y-long-name'), ['a', 'b', 'c', 'd'], 'each group of same names is settled on its own');
  assert.deepEqual(named('team/api', 'team/api'), ['api', 'api'], 'two rows of one name stay as they are');
  assert.deepEqual(named('feat/login', 'fix/login', 'feat'), ['fe…in', 'fix', 'feat'], 'a differing part that another row already shows gives way to a cut of the whole name');
  assert.deepEqual(named('feat/login', 'fix/login', 'feat/signup', 'fix/signup'), ['fe…in', 'fi…in', 'fe…up', 'fi…up'], 'two groups whose differing parts are the same fall back together');
  assert.deepEqual(named('feat/PROJ-101-login', 'feat/PROJ-101-logout', 'fix/PROJ-202-login', 'fix/PROJ-202-logout'), ['fe…in', 'fe…ut', 'fi…in', 'fi…ut']);
  assert.deepEqual(named('😀a/topic', '😁a/topic'), ['😀a', '😁a'], 'names are compared by whole characters');
  assert.deepEqual(named('x/topic-aaaaaaaaZZ', 'y/topic-aaaaaaaaZZ'), ['x', 'y']);
  assert.deepEqual(worktreeRailNames([{ branch: null, head: 'abcdef1234567' }, { branch: null, head: 'abcdef1299999' }]), ['de…12', 'de…12'], 'detached rows show the end of the eight shown characters of the commit');
});

test('the rail name is cut between whole characters: an accent stays on its letter and a joined emoji is one character', async () => {
  const { worktreeRailName } = await import('../src/shared/worktreeName.ts');
  assert.equal(worktreeRailName({ branch: 'x-longer-café', head: null }), 'x-…fé');
  assert.equal(worktreeRailName({ branch: '👨‍👩‍👧-family-team', head: null }), '👨‍👩‍👧…am');
});

const ARCHIVE_PROJECT: ProjectView = {
  id: 'p1',
  name: 'binnacle',
  root: '/repo',
  problem: null,
  worktrees: [
    { id: 'w1', path: '/repo', branch: 'main', head: 'a'.repeat(40) },
    { id: 'w2', path: '/repo-old', branch: 'old', head: 'b'.repeat(40) },
    { id: 'w3', path: '/repo-live', branch: 'live', head: 'c'.repeat(40) },
    { id: 'w4', path: '/repo-older', branch: 'older', head: 'd'.repeat(40) },
  ],
};

function renderArchive(overrides: Record<string, unknown> = {}): string {
  const ignore = () => {};
  return renderToStaticMarkup(
    createElement(Sidebar, {
      projects: [ARCHIVE_PROJECT],
      sessions: [],
      worktreeTitles: {},
      selectedWorktreeId: 'w1',
      collapsedRoots: [],
      archivedPaths: ['/repo-old', '/repo-older'],
      archivedShownProjectIds: [],
      onToggleProject: ignore,
      addProjectError: null,
      gates: new Map(),
      keelLessBadge: null,
      queue: [],
      showUnread: [],
      approvalError: null,
      onOpenApproval: ignore,
      onSelectWorktree: ignore,
      onAddProject: ignore,
      onNewWorktree: ignore,
      onRemoveWorktree: ignore,
      onArchiveWorktree: ignore,
      onToggleArchivedShown: ignore,
      onRemoveProject: ignore,
      ...overrides,
    }),
  );
}

test('archived worktrees are not drawn; one muted line counts them with a Show button, and only live rows get an Archive button next to Remove', () => {
  const html = renderArchive();
  assert.doesNotMatch(html, /repo-old|>old</);
  assert.doesNotMatch(html, /Unarchive/);
  assert.match(html, /<div class="archived-line"><span aria-live="polite">2 archived<\/span><button type="button" class="link-btn" aria-expanded="false" aria-label="Show archived worktrees of binnacle" data-focus-key="archived-toggle:p1">Show<\/button><\/div>/);
  assert.equal(html.match(/aria-label="Archive worktree /g)?.length, 1);
  assert.match(html, /<button type="button" class="icon-btn wt-remove" data-tip="Archive worktree" aria-label="Archive worktree live"><span class="archive-glyph" aria-hidden="true"><\/span><\/button><button type="button" class="icon-btn wt-remove" data-tip="Remove worktree" aria-label="Remove worktree live">×<\/button>/);
  assert.doesNotMatch(html, /aria-label="Archive worktree binnacle|aria-label="Archive worktree main/);
  assert.doesNotMatch(html, /aria-label="Remove worktree main/);
});

test('a worktree that holds a tab shows Archive disabled with the reason as its tooltip and description, and one without a tab shows it enabled', () => {
  const held = renderArchive({ sessions: [{ id: 's1', worktreeId: 'w3', kind: 'shell', label: 'Shell 1', state: { phase: 'waiting', estimated: false } }] });
  assert.match(held, /<button type="button" class="icon-btn wt-remove" disabled="" data-tip="Close this worktree&#x27;s tabs before archiving it" aria-description="Close this worktree&#x27;s tabs before archiving it" aria-label="Archive worktree live"><span class="archive-glyph" aria-hidden="true"><\/span><\/button><button type="button" class="icon-btn wt-remove" data-tip="Remove worktree"/);
  assert.equal(held.match(/aria-label="Archive worktree /g)?.length, 1);
  assert.doesNotMatch(renderArchive(), /disabled=""[^>]*aria-label="Archive worktree/);
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.icon-btn:hover:not(:disabled) {\n  background: var(--bg-hover);'));
});

test('a project with nothing archived draws no archived line, and a stored path that is the project folder is never treated as archived', () => {
  assert.doesNotMatch(renderArchive({ archivedPaths: [] }), /archived/);
  assert.doesNotMatch(renderArchive({ archivedPaths: undefined }), /archived/);
  const html = renderArchive({ archivedPaths: ['/repo'] });
  assert.doesNotMatch(html, /archived/);
  assert.match(html, /aria-label="main, [^"]*"/);
});

test('shown archived rows come after the live ones, muted with the word archived in the label, and offer Unarchive and Remove but not Archive', () => {
  const html = renderArchive({ archivedShownProjectIds: ['p1'] });
  assert.ok(html.indexOf('aria-label="live') < html.indexOf('aria-label="old'));
  assert.match(html, /<div class="worktree-line  archived " data-focus-row="worktree:w2">/);
  assert.match(html, /aria-label="old, [^"]*archived[^"]*"/);
  assert.match(html, /<span class="wt-unlisted" data-tip="[^"]*approval queue are untouched\." aria-hidden="true">archived<\/span>/);
  assert.match(html, /<button type="button" class="link-btn wt-unarchive" data-tip="[^"]*" aria-label="Unarchive worktree old">Unarchive<\/button>/);
  assert.equal(html.match(/>Unarchive</g)?.length, 2);
  assert.match(html, /aria-label="Remove worktree old"/);
  assert.doesNotMatch(html, /aria-label="Archive worktree old/);
  assert.match(html, /<span aria-live="polite">2 archived<\/span><button type="button" class="link-btn" aria-expanded="true" aria-label="Hide archived worktrees of binnacle" data-focus-key="archived-toggle:p1">Hide<\/button>/);
});

test('a selected archived worktree is drawn even while the archived rows are hidden, so a notice can still select it', () => {
  const html = renderArchive({ selectedWorktreeId: 'w2' });
  assert.match(html, /aria-current="true" aria-label="old, [^"]*archived/);
  assert.doesNotMatch(html, /aria-label="older/);
  assert.match(html, /aria-label="Unarchive worktree old"/);
  assert.match(html, /<span aria-live="polite">2 archived, 1 shown<\/span><button type="button" class="link-btn" aria-expanded="false" aria-label="Show archived worktrees of binnacle" data-focus-key="archived-toggle:p1">Show<\/button>/);
  assert.match(renderArchive({ selectedWorktreeId: 'w2', archivedShownProjectIds: ['p1'] }), /<span aria-live="polite">2 archived<\/span><button type="button" class="link-btn" aria-expanded="true" aria-label="Hide archived worktrees of binnacle" data-focus-key="archived-toggle:p1">Hide<\/button>/);
});

test('the archived line counts the archived rows and says how many are drawn only because one is selected; with Show on it needs no such count', async () => {
  const { archivedLineText } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(archivedLineText(2, 2, false), '2 archived');
  assert.equal(archivedLineText(2, 1, false), '2 archived, 1 shown');
  assert.equal(archivedLineText(1, 0, false), '1 archived, 1 shown');
  assert.equal(archivedLineText(2, 1, true), '2 archived');
  assert.equal(archivedLineText(2, 2, true), '2 archived');
});

test('an archived worktree of a collapsed project is not drawn and the archived line goes with the rows', () => {
  const html = renderArchive({ collapsedRoots: ['/repo'] });
  assert.doesNotMatch(html, /archived-line|Archive worktree/);
});

test('a worktree holding a tab, running or ended, has its Archive button disabled and keeps Remove; a tab in another worktree leaves Archive enabled', () => {
  const tab = (state: object) => ({ id: 's1', worktreeId: 'w3', kind: 'shell', label: 'Shell 1', state });
  for (const state of [{ phase: 'open' }, { phase: 'ended', exitCode: 0 }]) {
    const html = renderArchive({ sessions: [tab(state)] });
    assert.match(html, /<button type="button" class="icon-btn wt-remove" disabled=""[^>]*aria-label="Archive worktree live">/);
    assert.match(html, /aria-label="Remove worktree live"/);
  }
  assert.match(renderArchive({ sessions: [{ ...tab({ phase: 'open' }), worktreeId: 'w1' }] }), /<button type="button" class="icon-btn wt-remove" data-tip="Archive worktree" aria-label="Archive worktree live">/);
});

test('a refused archive is shown until the tabs of that worktree change, and a tab opening or closing elsewhere leaves it', async () => {
  const { archiveRefusal, shownArchiveError } = await import('../src/renderer/state/viewModel.ts');
  const tab = (id: string, worktreeId: string) => ({ id, worktreeId, kind: 'chat' as const, label: id, state: { phase: 'waiting' as const, estimated: false } });
  const open = [tab('s1', 'w3'), tab('s2', 'w3'), tab('s3', 'w1')];
  const refused = archiveRefusal('w3', "Close this worktree's tabs before archiving it", open);
  assert.equal(shownArchiveError(refused, open), "Close this worktree's tabs before archiving it");
  assert.equal(shownArchiveError(refused, [tab('s1', 'w3'), tab('s2', 'w3')]), "Close this worktree's tabs before archiving it");
  assert.equal(shownArchiveError(refused, [tab('s1', 'w3'), tab('s3', 'w1')]), null);
  assert.equal(shownArchiveError(refused, [...open, tab('s4', 'w3')]), null);
  assert.equal(shownArchiveError(refused, [tab('s3', 'w1')]), null);
  assert.equal(shownArchiveError(null, open), null);
  const { withoutStaleArchiveError } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(withoutStaleArchiveError(refused, [tab('s3', 'w1'), ...open.slice(0, 2)]), refused);
  assert.equal(withoutStaleArchiveError(refused, [tab('s1', 'w3')]), null);
  assert.equal(withoutStaleArchiveError(null, open), null);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('  const [archiveError, setArchiveError] = useState<ArchiveError | null>(null);\n'));
  assert.ok(app.includes('    setArchiveError(result.ok ? null : archiveRefusal(worktree.id, result.error, sessions));\n'));
  assert.ok(app.includes('            archiveError={shownArchiveError(archiveError, sessions)}\n'));
  assert.ok(app.includes('  useEffect(() => setArchiveError((current) => withoutStaleArchiveError(current, sessions)), [sessions]);\n'));
});

test('a worktree git no longer lists has no Archive button', () => {
  const unlisted = { ...ARCHIVE_PROJECT, worktrees: [ARCHIVE_PROJECT.worktrees[0]!, { ...ARCHIVE_PROJECT.worktrees[2]!, unlisted: true }] };
  assert.doesNotMatch(renderArchive({ projects: [unlisted], archivedPaths: [] }), /Archive worktree/);
});

test('a refused archive is shown as an alert under the sidebar header', () => {
  const html = renderArchive({ archiveError: "Close this worktree's tabs before archiving it" });
  assert.match(html, /<div class="inline-error" role="alert">Close this worktree&#x27;s tabs before archiving it<\/div>/);
  assert.doesNotMatch(renderArchive(), /role="alert"/);
});

test('the narrow rail hides archived worktrees except the selected one', async () => {
  const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const rail = (selectedWorktreeId: string, archivedPaths: string[]) =>
    renderToStaticMarkup(createElement(SidebarRail, { projects: [ARCHIVE_PROJECT], sessions: [], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId, collapsedRoots: [], archivedPaths, onSelectWorktree: () => {}, onToggleProject: () => {}, onAddProject: () => {} }));
  const hidden = rail('w1', ['/repo-old', '/repo-older']);
  assert.equal(hidden.match(/class="rail-row/g)?.length, 2);
  assert.doesNotMatch(hidden, /aria-label="old|aria-label="older/);
  assert.match(hidden, /aria-label="live/);
  const selected = rail('w2', ['/repo-old', '/repo-older']);
  assert.equal(selected.match(/class="rail-row/g)?.length, 3);
  assert.match(selected, /aria-current="true" aria-label="old, archived/);
  assert.doesNotMatch(selected, /aria-label="older/);
  assert.equal(rail('w1', []).match(/class="rail-row/g)?.length, 4);
  assert.equal(rail('w1', ['/repo']).match(/class="rail-row/g)?.length, 4);
});

test('App passes the snapshot archived list to both sidebars and moves the selection off a worktree it just archived', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const archivedPaths = snapshot\?\.archivedWorktrees \?\? NO_ARCHIVED_PATHS;/);
  assert.equal(app.match(/archivedPaths=\{archivedPaths\}/g)?.length, 2);
  assert.match(app, /await api\.setWorktreeArchived\(worktree\.id, archived\);\n\s+setArchiveError\(result\.ok \? null : archiveRefusal\(worktree\.id, result\.error, sessions\)\);\n\s+if \(result\.ok && archived && worktree\.id === selectedWorktreeId\) setSelectedWorktreeId\(ownFolderIdOfProjectWith\(projects, worktree\.id\)\);/);
  assert.match(app, /useEffect\(\(\) => setArchiveError\(null\), \[selectedWorktreeId\]\);/);
  assert.match(app, /onArchiveWorktree=\{\(worktree, archived\) => void setWorktreeArchivedFromRow\(worktree, archived\)\}/);
});

test('archiving the selected worktree moves the selection to the own folder of the same project, not to another project', async () => {
  const { ownFolderIdOfProjectWith } = await import('../src/renderer/state/viewModel.ts');
  const other: ProjectView = { id: 'p0', name: 'other', root: '/other', problem: null, worktrees: [{ id: 'o1', path: '/other', branch: 'main', head: 'c'.repeat(40) }] };
  assert.equal(ownFolderIdOfProjectWith([other, PROJECT], 'w2'), 'w1');
  assert.equal(ownFolderIdOfProjectWith([other, PROJECT], 'gone'), null);
  const bareFirst: ProjectView = { ...PROJECT, root: '/repo-wt', worktrees: [{ id: 'b1', path: '/repo-other', branch: 'x', head: 'd'.repeat(40) }, { id: 'b2', path: '/repo-wt', branch: 'main', head: 'e'.repeat(40) }] };
  assert.equal(ownFolderIdOfProjectWith([bareFirst], 'b1'), 'b2');
});

test('after a project is removed from the list, keyboard focus goes to the own folder row of the project after it, else the one before it, skipping a project that lists no folder', async () => {
  const { ownFolderIdBesideProject } = await import('../src/renderer/state/viewModel.ts');
  const project = (id: string, own: boolean): ProjectView => ({ id, name: id, root: `/${id}`, problem: own ? null : 'Git failed', worktrees: own ? [{ id: `${id}-wt`, path: `/${id}-wt`, branch: 'x', head: 'a'.repeat(40) }, { id: `${id}-own`, path: `/${id}`, branch: 'main', head: 'b'.repeat(40) }] : [] });
  const [a, b, c, broken] = [project('a', true), project('b', true), project('c', true), project('d', false)];
  assert.equal(ownFolderIdBesideProject([a, b, c], 'b'), 'c-own');
  assert.equal(ownFolderIdBesideProject([a, b, c], 'c'), 'b-own');
  assert.equal(ownFolderIdBesideProject([a, b, c], 'a'), 'b-own');
  assert.equal(ownFolderIdBesideProject([a, b, broken], 'b'), 'a-own');
  assert.equal(ownFolderIdBesideProject([a, broken, b, c], 'c'), 'b-own');
  assert.equal(ownFolderIdBesideProject([a], 'a'), null);
  assert.equal(ownFolderIdBesideProject([broken, a], 'a'), null);
  assert.equal(ownFolderIdBesideProject([a, b], 'not-listed'), 'a-own');
});

test('next and previous worktree step over hidden archived rows, and over shown or selected ones they do not', async () => {
  const { drawnWorktreeIds } = await import('../src/renderer/state/viewModel.ts');
  const third = { id: 'w3', path: '/repo-three', branch: 'three', head: 'f'.repeat(40) };
  const project: ProjectView = { ...PROJECT, worktrees: [...PROJECT.worktrees, third] };
  const archived = [PROJECT.worktrees[1]!.path];
  assert.deepEqual(drawnWorktreeIds([project], archived, [], 'w1'), ['w1', 'w3']);
  assert.deepEqual(drawnWorktreeIds([project], archived, [project.id], 'w1'), ['w1', 'w3', 'w2']);
  assert.deepEqual(drawnWorktreeIds([project], archived, [], 'w2'), ['w1', 'w3', 'w2']);
  assert.deepEqual(drawnWorktreeIds([project], [], [], 'w1'), ['w1', 'w2', 'w3']);
});

test('Show and Hide of the archived rows of one project toggle that project only', async () => {
  const { withToggledId } = await import('../src/renderer/state/viewModel.ts');
  assert.deepEqual(withToggledId(['p0'], 'p1'), ['p0', 'p1']);
  assert.deepEqual(withToggledId(['p0', 'p1'], 'p1'), ['p0']);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /setArchivedShownProjectIds\(\(shown\) => withToggledId\(shown, project\.id\)\)/);
  assert.match(app, /const worktreeIds = drawnWorktreeIds\(projects, snapshot\?\.archivedWorktrees \?\? NO_ARCHIVED_PATHS, mode === 'compact' \? \[\] : archivedShownProjectIds, selectedWorktreeId\);/);
  const rails = readFileSync(new URL('../src/renderer/components/Rails.tsx', import.meta.url), 'utf8');
  assert.match(rails, /drawnWorktrees\(project, archivedPaths, false, selectedWorktreeId\)/);
});

test('the archived mark on a row explains that only the sidebar row is hidden', async () => {
  const { ARCHIVED_ROW_TIP } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(ARCHIVED_ROW_TIP, 'Archived: hidden from the sidebar only. The folder, the branch and the approval queue are untouched.');
});

test('the sentence for a bare repository is shown under Add project as it is, with no folder after it', async () => {
  const { addProjectErrorText } = await importTsx<{ addProjectErrorText: (failure: { error: string; detail?: string }, selectedExisting: boolean) => string }>('src/renderer/state/sheetText.ts');
  const html = render({}, null, new Map(), addProjectErrorText({ error: BARE_REPOSITORY_ERROR }, false));
  assert.match(html, /<div class="inline-error" role="alert">This is a bare repository\. binnacle needs a folder with checked-out files: add one of its worktree folders, or make one with git worktree add\.<\/div>/);
});

const OLD_AND_OLDER = ['/repo-old', '/repo-older'];

const SAME_BRANCH_PROJECTS: ProjectView[] = [
  { id: 'pa', name: 'alpha', root: '/alpha', problem: null, worktrees: [{ id: 'a1', path: '/alpha', branch: 'main', head: 'a'.repeat(40) }, { id: 'a2', path: '/alpha-same', branch: 'same', head: 'b'.repeat(40) }, { id: 'a3', path: '/alpha-mine', branch: 'mine', head: 'c'.repeat(40) }] },
  { id: 'pb', name: 'beta', root: '/beta', problem: null, worktrees: [{ id: 'b1', path: '/beta', branch: 'main', head: 'd'.repeat(40) }, { id: 'b2', path: '/beta-same', branch: 'same', head: 'e'.repeat(40) }] },
];

test('a worktree action name adds the project only when another project has a worktree on the same branch', async () => {
  const { worktreeActionName } = await import('../src/renderer/state/viewModel.ts');
  const [alpha, beta] = SAME_BRANCH_PROJECTS as [ProjectView, ProjectView];
  assert.equal(worktreeActionName(SAME_BRANCH_PROJECTS, alpha, alpha.worktrees[1]!), 'same in alpha');
  assert.equal(worktreeActionName(SAME_BRANCH_PROJECTS, beta, beta.worktrees[1]!), 'same in beta');
  assert.equal(worktreeActionName(SAME_BRANCH_PROJECTS, alpha, alpha.worktrees[2]!), 'mine');
  assert.equal(worktreeActionName([alpha], alpha, alpha.worktrees[1]!), 'same');
});

test('the rows and the Archive, Unarchive and Remove buttons of same-named worktrees in two projects name their project, in the sidebar and the rail, and unique names keep their labels', async () => {
  const html = renderArchive({ projects: SAME_BRANCH_PROJECTS, selectedWorktreeId: 'a1', archivedPaths: ['/beta-same'], archivedShownProjectIds: ['pb'] });
  assert.match(html, /aria-label="Archive worktree same in alpha"/);
  assert.match(html, /aria-label="Remove worktree same in alpha"/);
  assert.match(html, /aria-label="Unarchive worktree same in beta"/);
  assert.match(html, /aria-label="Remove worktree same in beta"/);
  assert.match(html, /aria-label="Archive worktree mine"/);
  assert.match(html, /aria-label="Remove worktree mine"/);
  assert.doesNotMatch(html, /aria-label="(Archive|Unarchive|Remove) worktree same"/);
  assert.match(html, /aria-label="same in alpha, no session activity[,"]/);
  assert.match(html, /aria-label="same in beta, archived, no session activity[,"]/);
  assert.match(html, /aria-label="mine, no session activity[,"]/);
  assert.doesNotMatch(html, /aria-label="same, /);
  const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const rail = renderToStaticMarkup(createElement(SidebarRail, { projects: SAME_BRANCH_PROJECTS, sessions: [], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'b2', collapsedRoots: [], archivedPaths: ['/beta-same'], onSelectWorktree: () => {}, onToggleProject: () => {}, onAddProject: () => {} }));
  assert.match(rail, /aria-label="same in alpha, no session activity[,"]/);
  assert.match(rail, /aria-label="same in beta, archived, no session activity[,"]/);
  assert.match(rail, /aria-label="mine, no session activity[,"]/);
});

test('the archived count is a polite live region', () => {
  assert.match(renderArchive(), /<div class="archived-line"><span aria-live="polite">2 archived<\/span>/);
});

test('after Archive the focus goes to the project\'s archived Show button, then its own folder row if that button is not drawn; after Unarchive to the same worktree\'s row; until the list shows the change there is no target', async () => {
  const { sidebarFocusTargets } = await import('../src/renderer/state/viewModel.ts');
  const projects = [ARCHIVE_PROJECT];
  assert.deepEqual(sidebarFocusTargets({ worktreeId: 'w3', archived: true }, projects, ['/repo-old', '/repo-live']), [{ kind: 'archived-toggle', projectId: 'p1' }, { kind: 'worktree', worktreeId: 'w1' }, { kind: 'project-toggle', projectId: 'p1' }]);
  assert.equal(sidebarFocusTargets({ worktreeId: 'w3', archived: true }, projects, ['/repo-old']), null);
  assert.deepEqual(sidebarFocusTargets({ worktreeId: 'w2', archived: false }, projects, ['/repo-older']), [{ kind: 'worktree', worktreeId: 'w2' }, { kind: 'project-toggle', projectId: 'p1' }]);
  assert.equal(sidebarFocusTargets({ worktreeId: 'w2', archived: false }, projects, ['/repo-old']), null);
  assert.equal(sidebarFocusTargets({ worktreeId: 'gone', archived: false }, projects, []), null);
  assert.equal(sidebarFocusTargets(null, projects, []), null);
  const { sidebarFocusKey } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(sidebarFocusKey({ kind: 'archived-toggle', projectId: 'p1' }), 'archived-toggle:p1');
  assert.equal(sidebarFocusKey({ kind: 'worktree', worktreeId: 'w2' }), 'worktree:w2');
});

test('in the rail a focus request goes to the requested worktree row, then to what the sidebar would focus, then to Add project; the rail has no archived Show button', async () => {
  const { railFocusKeys } = await import('../src/renderer/state/viewModel.ts');
  const projects = [ARCHIVE_PROJECT];
  assert.deepEqual(railFocusKeys({ worktreeId: 'w2', archived: false }, projects, []), ['worktree:w2', 'project-toggle:p1', 'add-project']);
  assert.deepEqual(railFocusKeys({ worktreeId: 'w3', archived: true }, projects, ['/repo-old', '/repo-live']), ['worktree:w3', 'archived-toggle:p1', 'worktree:w1', 'project-toggle:p1', 'add-project']);
  assert.deepEqual(railFocusKeys({ worktreeId: 'gone', archived: false }, projects, []), ['worktree:gone', 'add-project']);
  assert.equal(railFocusKeys({ worktreeId: 'w3', archived: true }, projects, []), null, 'a row just archived keeps its request until the snapshot shows it archived, so focus is not put on a row about to leave the rail');
  assert.equal(railFocusKeys({ worktreeId: 'w3', archived: false }, projects, ['/repo-live']), null);
  assert.deepEqual(railFocusKeys({ worktreeId: 'w3', archived: false }, projects, ['/repo-old']), ['worktree:w3', 'project-toggle:p1', 'add-project']);
  assert.deepEqual(railFocusKeys({ projectId: 'p1' }, projects, []), ['project-toggle:p1', 'add-project']);
  assert.deepEqual(railFocusKeys('add-project', projects, []), ['add-project']);
  assert.equal(railFocusKeys(null, projects, []), null);

  const { firstKeyedElement } = await import('../src/renderer/state/viewModel.ts');
  const keyed = (focusKey?: string) => ({ dataset: { focusKey } });
  const [addProject, toggle, row, unkeyed] = [keyed('add-project'), keyed('project-toggle:p1'), keyed('worktree:w1'), keyed()];
  assert.equal(firstKeyedElement(['worktree:w2', 'project-toggle:p1', 'add-project'], [addProject, unkeyed, toggle, row]), toggle);
  assert.equal(firstKeyedElement(['worktree:w1', 'project-toggle:p1'], [addProject, toggle, row]), row);
  assert.equal(firstKeyedElement(['worktree:w9'], [addProject, toggle, row]), null);
  assert.equal(firstKeyedElement([], [addProject]), null);
  const rails = readFileSync(new URL('../src/renderer/components/Rails.tsx', import.meta.url), 'utf8');
  assert.ok(rails.includes('  useLayoutEffect(() => {\n    const keys = railFocusKeys(focusRequest, projects, archivedPaths);\n    if (keys === null) return;\n    focusFirstKeyed(railRef.current, keys);\n    onFocused();\n'));
  assert.ok(rails.includes('<aside ref={railRef} className="sidebar-rail" aria-label="Projects" onFocus={onFocus} onBlur={onBlur} onKeyDown={(event) => moveRowFocus(railRef.current, event) && event.preventDefault()}>'));
});

test('a focus request for a row its collapsed project does not draw goes to that project\'s toggle, and the request made when the last project leaves goes to the sidebar\'s Add project button', async () => {
  const { ADD_PROJECT_FOCUS, sidebarFocusKey, sidebarFocusTargets } = await import('../src/renderer/state/viewModel.ts');
  assert.deepEqual(sidebarFocusTargets({ worktreeId: 'w1', archived: false }, [ARCHIVE_PROJECT], []), [{ kind: 'worktree', worktreeId: 'w1' }, { kind: 'project-toggle', projectId: 'p1' }]);
  assert.deepEqual(sidebarFocusTargets(ADD_PROJECT_FOCUS, [], []), [{ kind: 'add-project' }]);
  assert.equal(sidebarFocusKey({ kind: 'project-toggle', projectId: 'p1' }), 'project-toggle:p1');
  assert.equal(sidebarFocusKey({ kind: 'add-project' }), 'add-project');
  const sidebar = readFileSync(new URL('../src/renderer/components/Sidebar.tsx', import.meta.url), 'utf8');
  const drawn = renderArchive({ archivedPaths: ['/repo-old'] });
  assert.match(drawn, /aria-label="Add project" data-focus-key="add-project"/);
  assert.match(drawn, /class="project-toggle" aria-expanded="true" aria-label="binnacle" data-focus-key="project-toggle:p1"/);
  const html = renderArchive({ collapsedRoots: [ARCHIVE_PROJECT.root] });
  assert.match(html, /class="project-toggle" aria-expanded="false"/);
  assert.doesNotMatch(html, /class="worktree-row/);
});

test('the sidebar finds the focus target by the key its buttons carry, as the rail does, and App asks for it only after a successful archive or unarchive', async () => {
  const sidebar = readFileSync(new URL('../src/renderer/components/Sidebar.tsx', import.meta.url), 'utf8');
  assert.ok(sidebar.includes('    const keys = sidebarFocusKeys(focusRequest, projects, archivedPaths);\n    if (keys === null) return;\n    focusFirstKeyed(sidebarRef.current, keys);\n    onFocused();\n'));
  assert.ok(sidebar.includes('<aside ref={sidebarRef} className="sidebar" aria-label="Projects" onFocus={props.onFocus} onBlur={props.onBlur} onKeyDown={(event) => {'));
  assert.ok(sidebar.includes('        if (moveRowFocus(sidebarRef.current, event)) event.preventDefault();\n'));
  const drawn = renderArchive({ archivedPaths: ['/repo-old'] });
  assert.match(drawn, /aria-label="Show archived worktrees of binnacle" data-focus-key="archived-toggle:p1"/);
  assert.match(drawn, /aria-description="\/repo-live" data-focus-key="worktree:w3"/);
  const { focusFirstKeyed, sidebarFocusKeys } = await import('../src/renderer/state/viewModel.ts');
  assert.deepEqual(sidebarFocusKeys({ worktreeId: 'w3', archived: true }, [ARCHIVE_PROJECT], ['/repo-old', '/repo-live']), ['archived-toggle:p1', 'worktree:w1', 'project-toggle:p1']);
  assert.equal(sidebarFocusKeys({ worktreeId: 'gone', archived: false }, [ARCHIVE_PROJECT], []), null);
  assert.equal(sidebarFocusKeys(null, [ARCHIVE_PROJECT], []), null);
  const focused: string[] = [];
  const keyed = (focusKey: string) => ({ dataset: { focusKey }, focus: () => focused.push(focusKey) });
  const container = { querySelectorAll: (selector: string) => (selector === '[data-focus-key]' ? [keyed('add-project'), keyed('worktree:w1')] : []) } as unknown as ParentNode;
  focusFirstKeyed(container, ['archived-toggle:p1', 'worktree:w1', 'add-project']);
  focusFirstKeyed(container, ['worktree:w9']);
  focusFirstKeyed(null, ['add-project']);
  assert.deepEqual(focused, ['worktree:w1']);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /if \(result\.ok\) setSidebarFocusRequest\(\{ worktreeId: worktree\.id, archived \}\);/);
  assert.match(app, /focusRequest=\{sidebarFocusRequest\}\n\s+onFocused=\{clearSidebarFocusRequest\}/);
});

test('the narrow rail counts the archived worktrees it hides per project, with a name and a tooltip, and no Show button', async () => {
  const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const { archivedRailText } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(archivedRailText(3), '3 archived worktrees, shown in the wide sidebar');
  assert.equal(archivedRailText(1), '1 archived worktree, shown in the wide sidebar');
  const rail = (overrides: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(SidebarRail, { projects: [ARCHIVE_PROJECT], sessions: [], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w1', collapsedRoots: [], archivedPaths: OLD_AND_OLDER, onSelectWorktree: () => {}, onToggleProject: () => {}, onAddProject: () => {}, ...overrides }));
  const hidden = rail({});
  assert.match(hidden, /<p class="rail-archived" data-tip="2 archived worktrees, shown in the wide sidebar"><span class="rail-archived-count" aria-hidden="true"><span class="archive-glyph" aria-hidden="true"><\/span>2<\/span><span class="visually-hidden">2 archived worktrees, shown in the wide sidebar<\/span><\/p>/);
  assert.doesNotMatch(hidden, /Show|<button[^>]*archived/);
  assert.match(rail({ selectedWorktreeId: 'w2' }), /<span class="visually-hidden">1 archived worktree, shown in the wide sidebar<\/span>/);
  assert.doesNotMatch(rail({ archivedPaths: [] }), /rail-archived/);
  assert.doesNotMatch(rail({ archivedPaths: ['/repo'] }), /rail-archived/);
  assert.doesNotMatch(rail({ collapsedRoots: ['/repo'] }), /rail-archived/);
  assert.doesNotMatch(rail({ selectedWorktreeId: 'w2', archivedPaths: ['/repo-old'] }), /rail-archived/);
});

test('Remove project is hidden at rest and shown while its row is hovered or holds keyboard focus, and New worktree stays', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.project-remove \{\n  clip-path: inset\(50%\);\n  pointer-events: none;\n\}/);
  assert.match(css, /\n\.project-row:hover \.project-remove,\n\.project-row:has\(:focus-visible\) \.project-remove \{\n  clip-path: none;\n  pointer-events: auto;\n\}/);
  const html = renderArchive();
  assert.match(html, /class="icon-btn project-remove" data-tip="Remove project" aria-label="Remove project binnacle"/);
  assert.match(html, /class="icon-btn" data-tip="New worktree"/);
});

test('the narrow rail counts approvals in a button that opens them, and a ? button lists what every gate code means', async () => {
  const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');
  const { GATE_BADGE_CODES } = await import('../src/renderer/state/viewModel.ts');
  const html = renderToStaticMarkup(createElement(SidebarRail, { projects: [ARCHIVE_PROJECT], sessions: [], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w1', collapsedRoots: [], archivedPaths: [], onSelectWorktree: () => {}, onToggleProject: () => {}, onAddProject: () => {}, onOpenApprovals: () => {} }));
  assert.match(html, /<button type="button" class="rail-queue" aria-haspopup="dialog" aria-label="Needs your approval in Terminal\.app \(0\)"[^>]*>NA 0<\/button>/);
  const legend = html.slice(html.indexOf('<section'));
  assert.match(html, /aria-label="What the gate codes mean"[^>]*>\?<\/button><section/);
  for (const [badge, code] of Object.entries(GATE_BADGE_CODES)) assert.ok(legend.includes(`<span class="kv-k">${code}</span><span class="kv-v">${badge}</span>`), badge);
  assert.doesNotMatch(legend, /✓|green/);
});

test('focus held in the sidebar when the window crosses to the rail, or back, is asked for again: the same row, the project\'s toggle for a project button, else the selected row', async () => {
  const { ADD_PROJECT_FOCUS, carriedFocusRequest, railFocusKeys, sidebarFocusTargets } = await import('../src/renderer/state/viewModel.ts');
  const projects = [ARCHIVE_PROJECT];
  assert.deepEqual(carriedFocusRequest('worktree:w2', projects, 'w1', []), { worktreeId: 'w2', archived: false, carried: true });
  assert.deepEqual(carriedFocusRequest('worktree:w2', projects, 'w1', ['/repo-old']), { worktreeId: 'w2', archived: true, carried: true });
  const { sidebarFocusKeys } = await import('../src/renderer/state/viewModel.ts');
  assert.deepEqual(sidebarFocusKeys(carriedFocusRequest('worktree:w2', projects, 'w2', ['/repo-old']), projects, ['/repo-old']), ['worktree:w2', 'archived-toggle:p1', 'worktree:w1', 'project-toggle:p1']);
  assert.deepEqual(sidebarFocusKeys(carriedFocusRequest('worktree:w2', projects, 'w1', []), projects, []), ['worktree:w2', 'project-toggle:p1']);
  assert.deepEqual(sidebarFocusKeys({ worktreeId: 'w2', archived: true }, projects, ['/repo-old']), ['archived-toggle:p1', 'worktree:w1', 'project-toggle:p1']);
  assert.deepEqual(sidebarFocusKeys(carriedFocusRequest('project-toggle:p1', projects, 'w1', []), projects, []), ['project-toggle:p1']);
  assert.deepEqual(sidebarFocusKeys(carriedFocusRequest('add-project', projects, 'w1', []), projects, []), ['add-project']);
  assert.equal(sidebarFocusKeys({ worktreeId: 'gone', archived: false, carried: true }, projects, []), null);
  assert.equal(sidebarFocusKeys({ worktreeId: 'w2', archived: false, carried: true }, projects, ['/repo-old']), null);
  assert.deepEqual(carriedFocusRequest('project-toggle:p1', projects, 'w1', []), { projectId: 'p1' });
  assert.deepEqual(carriedFocusRequest('archived-toggle:p1', projects, 'w1', []), { projectId: 'p1' });
  assert.equal(carriedFocusRequest('add-project', projects, 'w1', []), ADD_PROJECT_FOCUS);
  assert.deepEqual(carriedFocusRequest('worktree:gone', projects, 'w3', []), { worktreeId: 'w3', archived: false });
  assert.deepEqual(carriedFocusRequest('project-toggle:p9', projects, 'w3', []), { worktreeId: 'w3', archived: false });
  assert.deepEqual(carriedFocusRequest(null, projects, 'w3', []), { worktreeId: 'w3', archived: false });
  assert.equal(carriedFocusRequest(null, projects, null, []), null);

  assert.deepEqual(sidebarFocusTargets({ projectId: 'p1' }, projects, []), [{ kind: 'project-toggle', projectId: 'p1' }]);
  assert.equal(sidebarFocusTargets({ projectId: 'p9' }, projects, []), null);
  assert.deepEqual(railFocusKeys({ projectId: 'p1' }, projects, []), ['project-toggle:p1', 'add-project']);
  assert.deepEqual(railFocusKeys({ projectId: 'p9' }, projects, []), ['add-project']);
});

test('the session area says when the selected worktree is archived or no longer listed by git, and nothing otherwise', async () => {
  const { ARCHIVED_WORKTREE_NOTE, selectedWorktreeNote } = await import('../src/renderer/state/viewModel.ts');
  const project = {
    id: 'p1',
    name: 'web-app',
    root: '/repos/web-app',
    problem: null,
    worktrees: [
      { id: 'w1', path: '/repos/web-app', branch: 'main', head: null },
      { id: 'w2', path: '/repos/web-app-feat', branch: 'feat', head: null },
      { id: 'w3', path: '/repos/web-app-old', branch: 'old', head: null, unlisted: true as const },
    ],
  };
  assert.equal(ARCHIVED_WORKTREE_NOTE, 'This worktree is archived: the sidebar lists it only while it is selected. Starting a tab here unarchives it.');
  assert.equal(selectedWorktreeNote([project], 'w2', ['/repos/web-app-feat']), ARCHIVED_WORKTREE_NOTE);
  assert.equal(selectedWorktreeNote([project], 'w2', []), null);
  assert.equal(selectedWorktreeNote([project], 'w1', ['/repos/web-app']), null, 'the project folder is never archived');
  assert.equal(selectedWorktreeNote([project], 'w3', ['/repos/web-app-old']), 'git no longer lists this worktree. Its sessions keep running; the row goes away once none is running.');
  assert.equal(selectedWorktreeNote([project], 'w9', ['/repos/web-app-feat']), null);
  assert.equal(selectedWorktreeNote([project], null, ['/repos/web-app-feat']), null);
});

test('the arrow keys, Home and End move focus between the keyed rows of the sidebar without wrapping, and leave a key with a modifier, another key or a control that is not a row alone', async () => {
  const { moveRowFocus, rowAfterKey } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(rowAfterKey('ArrowDown', 0, 3), 1);
  assert.equal(rowAfterKey('ArrowDown', 2, 3), 2);
  assert.equal(rowAfterKey('ArrowUp', 2, 3), 1);
  assert.equal(rowAfterKey('ArrowUp', 0, 3), 0);
  assert.equal(rowAfterKey('Home', 2, 3), 0);
  assert.equal(rowAfterKey('End', 0, 3), 2);
  assert.equal(rowAfterKey('Enter', 1, 3), null);
  assert.equal(rowAfterKey('ArrowDown', -1, 3), null);
  assert.equal(rowAfterKey('ArrowDown', 3, 3), null);

  const focused: string[] = [];
  const rows = ['add', 'main', 'feat'].map((name) => ({ focus: () => void focused.push(name) }));
  const container = { querySelectorAll: (selector: string) => (selector === '[data-focus-key]' ? rows : []) } as unknown as ParentNode;
  const press = (key: string, target: unknown, modifier: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey', boolean>> = {}) => moveRowFocus(container, { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target: target as EventTarget, ...modifier });
  assert.equal(press('ArrowDown', rows[0]), true);
  assert.equal(press('ArrowUp', rows[2]), true);
  assert.equal(press('End', rows[0]), true);
  assert.equal(press('Home', rows[2]), true);
  assert.equal(press('ArrowDown', rows[2]), true);
  assert.deepEqual(focused, ['main', 'main', 'feat', 'add', 'feat']);
  assert.equal(press('ArrowDown', { focus: () => {} }), false);
  assert.equal(press('Enter', rows[0]), false);
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const) assert.equal(press('ArrowDown', rows[0], { [modifier]: true }), false, modifier);
  assert.equal(moveRowFocus(null, { key: 'ArrowDown', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target: rows[0] as unknown as EventTarget }), false);
  assert.deepEqual(focused, ['main', 'main', 'feat', 'add', 'feat']);
});
