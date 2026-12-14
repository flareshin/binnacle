import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { registryRowChanged, type GateView } from '../src/shared/gate.ts';
import type { ProjectView } from '../src/shared/ipc.ts';
import type { RegistryRowChange } from '../src/shared/registryRows.ts';
import { projectToggleLabel } from '../src/renderer/state/viewModel.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { Sidebar } = await importTsx<{ Sidebar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sidebar.tsx');
const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');

const PROJECTS: ProjectView[] = [
  { id: 'p1', name: 'web-app', root: '/repos/web-app', problem: null, worktrees: [{ id: 'w1', path: '/repos/web-app', branch: 'main', head: null }, { id: 'w2', path: '/repos/web-app-feat', branch: 'feat', head: null }] },
  { id: 'p2', name: 'api', root: '/repos/api', problem: null, worktrees: [{ id: 'w3', path: '/repos/api', branch: 'main', head: null }] },
];
const REMOVED: RegistryRowChange = { origin: 'owner/web-app', seenAt: '2026-12-14T10:00:00.000Z', kind: 'removed', fields: [{ name: 'gate', previous: 'code', current: null }] };

function view(worktreeId: string, gated: boolean, registryChanges: RegistryRowChange[]): GateView {
  return { worktreeId, git: null, checking: false, checkedAt: null, check: { kind: 'read', ok: true, gated, risk: null, rootRunId: null, reasons: [] }, show: { kind: 'not_read' }, score: null, denies: { kind: 'read', rows: [] }, registryChanges };
}

const gatesOf = (...views: GateView[]) => new Map(views.map((each) => [each.worktreeId, each]));
const ONLY_SECOND_WORKTREE_READ = gatesOf(view('w2', false, [REMOVED]), view('w3', true, []));
const NO_CHANGE = gatesOf(view('w1', true, []), view('w2', true, []), view('w3', true, []));
const ignore = () => {};
const MARK = '<span class="gate-badge badge-amber registry-mark" data-tip="This repo&#x27;s row in keel&#x27;s registry changed. Select one of its worktrees and open the Gate panel to see the earlier and current values." aria-hidden="true">registry !</span>';
const RAIL_MARK = '<span class="registry-rail-mark" data-tip="this repo&#x27;s registry row changed" aria-hidden="true">!</span>';

function sidebar(collapsedRoots: string[], gates: ReadonlyMap<string, GateView>): string {
  return renderToStaticMarkup(
    createElement(Sidebar, { projects: PROJECTS, sessions: [], worktreeTitles: {}, selectedWorktreeId: 'w3', collapsedRoots, addProjectError: null, gates, keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
}

function rail(collapsedRoots: string[], gates: ReadonlyMap<string, GateView>): string {
  return renderToStaticMarkup(createElement(SidebarRail, { projects: PROJECTS, sessions: [], gates, keelLessBadge: null, queue: [], selectedWorktreeId: 'w3', collapsedRoots, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore }));
}

const count = (html: string, part: string) => html.split(part).length - 1;

test('a repo counts as changed when any one of its worktrees lists a registry change, and not when none does or none is read yet', () => {
  assert.equal(registryRowChanged(['w1', 'w2'], ONLY_SECOND_WORKTREE_READ), true);
  assert.equal(registryRowChanged(['w3'], ONLY_SECOND_WORKTREE_READ), false);
  assert.equal(registryRowChanged(['w1', 'w2'], NO_CHANGE), false);
  assert.equal(registryRowChanged(['w1', 'w2'], new Map()), false);
});

test('the project toggle says in words that the registry row changed, after the waiting and unseen words and before the held selection', () => {
  assert.equal(projectToggleLabel('web-app', { waiting: true, unseen: true, registryChanged: true, selectedWorktreeName: 'feat' }), "web-app, a worktree in this project waits for your input, a worktree in this project has an unseen session, this repo's registry row changed, holds the selected worktree feat");
  assert.equal(projectToggleLabel('web-app', { waiting: false, unseen: false, registryChanged: true, selectedWorktreeName: null }), "web-app, this repo's registry row changed");
  assert.equal(projectToggleLabel('web-app', { waiting: false, unseen: false, registryChanged: false, selectedWorktreeName: null }), 'web-app');
});

test('the sidebar draws registry ! once on the project whose repo changed, expanded and collapsed, for an ungated repo too, and on no other project', () => {
  for (const collapsedRoots of [[], ['/repos/web-app']]) {
    const html = sidebar(collapsedRoots, ONLY_SECOND_WORKTREE_READ);
    assert.equal(count(html, MARK), 1);
    assert.match(html, /<span class="project-badge-line"><span class="gate-badge badge-dim project-badge"[^>]*>ungated<\/span><span class="gate-badge badge-amber registry-mark"/);
    assert.match(html, /<span class="project-name">web-app<\/span>(?!<span class="gate-badge)/);
    assert.match(html, /aria-label="web-app, this repo&#x27;s registry row changed"/);
    assert.match(html, /aria-label="api"/);
  }
  const gatedOnly = sidebar([], gatesOf(view('w1', true, [REMOVED]), view('w2', true, []), view('w3', true, [])));
  assert.equal(count(gatedOnly, '<span class="project-badge-line">' + MARK + '</span>'), 1);
  const unchanged = sidebar([], NO_CHANGE);
  assert.doesNotMatch(unchanged, /registry-mark|registry row changed|project-badge-line/);
  assert.match(unchanged, /aria-label="web-app"/);
});

test('the 56 px rail draws ! on the project whose repo changed, expanded and collapsed, named in words, and nothing when no row changed', () => {
  for (const collapsedRoots of [[], ['/repos/web-app']]) {
    const html = rail(collapsedRoots, ONLY_SECOND_WORKTREE_READ);
    assert.equal(count(html, RAIL_MARK), 1);
    assert.match(html, /aria-label="web-app, this repo&#x27;s registry row changed"[^>]*>.*?<span class="registry-rail-mark"/);
    assert.match(html, /aria-label="api, holds the selected worktree main"|aria-label="api"/);
  }
  assert.doesNotMatch(rail([], NO_CHANGE), /registry-rail-mark|registry row changed/);
});
