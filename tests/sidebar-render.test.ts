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

function render(worktreeTitles: WorktreeTitles): string {
  const ignore = () => {};
  return renderToStaticMarkup(
    createElement(Sidebar, {
      projects: [PROJECT],
      sessions: [],
      worktreeTitles,
      selectedWorktreeId: 'w1',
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
  assert.match(html, /aria-label="main, [^",]+, [^",]+"/);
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
      gates: new Map([['w1', { worktreeId: 'w1', git: null, checking: false, checkedAt: null, check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] }, show: { kind: 'not_read' }, score: null, denies: { kind: 'read', rows: [] } }]]),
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
  assert.match(html, /class="gate-badge badge-dim" data-tip="This repo is not in keel&#x27;s registry, so keel does not check its pushes and merges">ungated</);
});
