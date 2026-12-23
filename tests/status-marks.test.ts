import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProjectView, SessionState, SessionView } from '../src/shared/ipc.ts';
import { waitingNoticeName } from '../src/shared/notice.ts';
import { STATUS_MARKS } from '../src/shared/statusMarks.ts';
import { shownWorktreeName, worktreeName } from '../src/shared/worktreeName.ts';
import { UNSEEN_MARK } from '../src/renderer/state/attention.ts';
import { needingYouEntries, paletteEntries } from '../src/renderer/state/palette.ts';
import { sessionTabMark, worktreeActivityMark } from '../src/renderer/state/viewModel.ts';
import { shownTitle } from '../src/main/worktreeTitles.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { Sidebar } = await importTsx<{ Sidebar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sidebar.tsx');
const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');

const MARKED_BRANCH = 'x ●◆';
const MARKED_PATH = '/repos/web-app/.claude/worktrees/x ●◆';
const ESCAPED_BRANCH = 'x [U+25CF][U+25C6]';
const PROJECTS: ProjectView[] = [
  {
    id: 'p1',
    name: 'web-app',
    root: '/repos/web-app',
    problem: null,
    worktrees: [
      { id: 'w1', path: '/repos/web-app', branch: 'main', head: null },
      { id: 'w2', path: MARKED_PATH, branch: MARKED_BRANCH, head: null },
    ],
  },
];
const SESSION: SessionView = { id: 's1', worktreeId: 'w2', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } };
const ignore = () => {};

test('every status mark a tab, a worktree row or the unseen state can draw is in the one list of status marks', () => {
  const phases: SessionState[] = [{ phase: 'starting' }, { phase: 'working' }, { phase: 'waiting', estimated: false }, { phase: 'waiting', estimated: true }, { phase: 'ended', exitCode: 0 }, { phase: 'error', message: 'x' }, { phase: 'refused', reason: 'x' }, { phase: 'stopped', reason: 'x' }] as SessionState[];
  const drawn = [...phases.map((state) => sessionTabMark(state).mark), ...phases.map((state) => worktreeActivityMark([state]).mark), UNSEEN_MARK, '⚿'].filter((mark) => mark !== '');
  for (const mark of drawn) assert.ok(STATUS_MARKS.includes(mark), `${mark} is a status mark`);
});

test('a branch name that carries status marks draws them as code points wherever it sits beside the real marks', () => {
  const sidebar = renderToStaticMarkup(
    createElement(Sidebar, { projects: PROJECTS, sessions: [SESSION], unseen: new Set(['s1']), worktreeTitles: {}, selectedWorktreeId: 'w1', collapsedRoots: [], addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.ok(sidebar.includes(`<span class="wt-name">${ESCAPED_BRANCH}</span>`));
  assert.ok(sidebar.includes(`aria-label="${ESCAPED_BRANCH}, waiting for your input, has an unseen session`));
  const collapsed = renderToStaticMarkup(
    createElement(Sidebar, { projects: PROJECTS, sessions: [SESSION], unseen: new Set(), worktreeTitles: {}, selectedWorktreeId: 'w2', collapsedRoots: ['/repos/web-app'], addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.ok(collapsed.includes(`<span class="project-selected" aria-hidden="true">${ESCAPED_BRANCH}</span>`));
  const rail = renderToStaticMarkup(createElement(SidebarRail, { projects: PROJECTS, sessions: [SESSION], unseen: new Set(['s1']), gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w1', collapsedRoots: [], onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore }));
  assert.ok(rail.includes(`data-tip="${ESCAPED_BRANCH}, waiting for your input, has an unseen session`));
  for (const markup of [sidebar, collapsed, rail]) assert.doesNotMatch(markup.replaceAll(MARKED_PATH, ''), /x ●|●◆/, 'only the path, which stays exact, keeps the raw marks');

  const palette = paletteEntries(PROJECTS, [SESSION]).map((entry) => `${entry.verb ?? ''}${entry.label}`);
  assert.ok(palette.includes(`Go to worktree: web-app / ${ESCAPED_BRANCH}`));
  assert.ok(palette.includes(`Go to tab: Chat 1 in web-app / ${ESCAPED_BRANCH}`));
  assert.deepEqual(needingYouEntries(PROJECTS, [{ session: SESSION, reason: 'unseen' }]).map((entry) => entry.label), [`Finished a turn, unseen: Chat 1 in web-app / ${ESCAPED_BRANCH}`]);
  assert.ok(paletteEntries(PROJECTS, [SESSION]).some((entry) => entry.searchText.includes(MARKED_BRANCH)), 'typing the real name still finds the worktree');

  assert.equal(waitingNoticeName(MARKED_PATH), ESCAPED_BRANCH);
});

test('the Gate, Delivery, Artifacts and Progress titles name the worktree with its marks escaped, since the Gate panel draws the signed mark under its title', async () => {
  const app = readFileSync(path.join(import.meta.dirname, '../src/renderer/App.tsx'), 'utf8');
  const passedNames = [...app.matchAll(/worktreeName=\{selectedWorktree \? (\w+)\(selectedWorktree\) : null\}/g)].map((match) => match[1]);
  assert.deepEqual(passedNames, ['shownWorktreeName', 'shownWorktreeName', 'shownWorktreeName', 'shownWorktreeName']);
  const { GatePanel } = await importTsx<{ GatePanel: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/GatePanel.tsx');
  const html = renderToStaticMarkup(createElement(GatePanel, { worktreeName: shownWorktreeName({ branch: MARKED_BRANCH, head: null }), view: null, openSessions: [], onJumpToSession: ignore }));
  assert.match(html, /GATE · x \[U\+25CF\]\[U\+25C6\]/);
  assert.doesNotMatch(html, /[●◆]/);
});

test('the exact name stays raw where it is data, and a session title still drops the marks', () => {
  assert.equal(worktreeName({ branch: MARKED_BRANCH, head: null }), MARKED_BRANCH);
  assert.equal(shownTitle('fix ● the ■ login ◆'), 'fix the login');
});
