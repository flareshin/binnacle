import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProjectView, SessionView } from '../src/shared/ipc.ts';
import { archivesSelected, bulkArchivePlan, bulkArchiveText, checkboxMarkPress, escapeClearsMarks, markableWorktreeIds, marksAfterPress, marksStillListed, runBulkArchive } from '../src/renderer/state/worktreeMarks.ts';
import { importTsx } from './helpers/renderTsx.ts';

const PROJECT: ProjectView = {
  id: 'p1',
  name: 'binnacle',
  root: '/repo',
  problem: null,
  worktrees: [
    { id: 'w1', path: '/repo', branch: 'main', head: 'a'.repeat(40) },
    { id: 'w2', path: '/repo-a', branch: 'a', head: 'b'.repeat(40) },
    { id: 'w3', path: '/repo-b', branch: 'b', head: 'c'.repeat(40) },
    { id: 'w4', path: '/repo-c', branch: 'c', head: 'd'.repeat(40) },
    { id: 'w5', path: '/repo-gone', branch: 'gone', head: 'e'.repeat(40), unlisted: true },
  ],
};
const DRAWN = ['w1', 'w2', 'w3', 'w4', 'w5'];
const MARKABLE = markableWorktreeIds([PROJECT]);
const tab = (worktreeId: string): SessionView => ({ id: `s-${worktreeId}`, worktreeId, kind: 'chat', label: 'Chat 1', state: { phase: 'ended' } as never });

test('only worktrees that can be archived can be marked: the project folder and a worktree git no longer lists cannot', () => {
  assert.deepEqual([...MARKABLE], ['w2', 'w3', 'w4']);
  assert.deepEqual(marksAfterPress([], 'toggle', 'w1', null, DRAWN, MARKABLE), []);
  assert.deepEqual(marksAfterPress([], 'toggle', 'w5', null, DRAWN, MARKABLE), []);
  assert.deepEqual(marksAfterPress(['w2'], 'range', 'w1', 'w2', DRAWN, MARKABLE), ['w2']);
});

test('a toggle adds or removes one mark; a range marks every markable row between the anchor and the row, keeping earlier marks', () => {
  assert.deepEqual(marksAfterPress([], 'toggle', 'w2', null, DRAWN, MARKABLE), ['w2']);
  assert.deepEqual(marksAfterPress(['w2', 'w3'], 'toggle', 'w2', 'w3', DRAWN, MARKABLE), ['w3']);
  assert.deepEqual(marksAfterPress(['w2'], 'range', 'w4', 'w2', DRAWN, MARKABLE), ['w2', 'w3', 'w4']);
  assert.deepEqual(marksAfterPress([], 'range', 'w3', 'w1', DRAWN, MARKABLE), ['w2', 'w3']);
  assert.deepEqual(marksAfterPress([], 'range', 'w2', 'w5', DRAWN, MARKABLE), ['w2', 'w3', 'w4']);
  assert.deepEqual(marksAfterPress([], 'range', 'w3', null, DRAWN, MARKABLE), ['w3']);
  assert.deepEqual(marksAfterPress([], 'range', 'w3', 'not-drawn', DRAWN, MARKABLE), ['w3']);
  assert.deepEqual(marksAfterPress(['w3'], 'range', 'w3', 'w2', ['w1', 'w2'], MARKABLE), ['w3']);
  assert.deepEqual(marksAfterPress([], 'range', 'w4', 'w2', ['w1', 'w2'], MARKABLE), ['w4']);
});

test('marks of worktrees that leave the list are dropped, and an unchanged list keeps the same array', () => {
  const marks = ['w2', 'w3'];
  assert.equal(marksStillListed(marks, [PROJECT]), marks);
  const without = { ...PROJECT, worktrees: PROJECT.worktrees.filter((worktree) => worktree.id !== 'w3') };
  assert.deepEqual(marksStillListed(marks, [without]), ['w2']);
  assert.deepEqual(marksStillListed(marks, []), []);
});

test('bulk archive takes the marked live worktrees, skips one with an open tab by name and reason, and leaves an already archived one out', () => {
  const plan = bulkArchivePlan([PROJECT], [tab('w3')], ['/repo-c'], ['w2', 'w3', 'w4'], true);
  assert.deepEqual(plan.targets.map((target) => target.worktree.id), ['w2']);
  assert.deepEqual(plan.skipped, [{ name: 'b', reason: 'has open tabs' }]);
});

test('bulk unarchive takes only the marked archived worktrees, open tabs or not', () => {
  const plan = bulkArchivePlan([PROJECT], [tab('w4')], ['/repo-c'], ['w2', 'w4'], false);
  assert.deepEqual(plan.targets.map((target) => target.worktree.id), ['w4']);
  assert.deepEqual(plan.skipped, []);
});

test('a bulk run calls the row action for each target in order, counts what went through and names what was refused or threw', async () => {
  const calls: string[] = [];
  const plan = bulkArchivePlan([PROJECT], [tab('w4')], [], ['w2', 'w3', 'w4'], true);
  const { doneIds, note } = await runBulkArchive(plan, true, async (worktreeId, archived) => {
    calls.push(`${worktreeId} ${archived}`);
    if (worktreeId === 'w3') throw new Error('ipc gone');
    return { ok: true };
  });
  assert.deepEqual(calls, ['w2 true', 'w3 true']);
  assert.deepEqual(doneIds, ['w2']);
  assert.equal(note, 'Archived 1 worktree. Not archived: c (has open tabs), b (binnacle could not finish this).');
  const refused = await runBulkArchive(bulkArchivePlan([PROJECT], [], ['/repo-a'], ['w2'], false), false, async () => ({ ok: false, error: 'Unknown worktree' }));
  assert.deepEqual(refused.doneIds, []);
  assert.equal(refused.note, 'Unarchived 0 worktrees. Not unarchived: a (Unknown worktree).');
});

test('the selection moves only when an archive run takes the selected worktree', () => {
  const plan = bulkArchivePlan([PROJECT], [], [], ['w2'], true);
  assert.equal(archivesSelected(plan, true, 'w2'), true);
  assert.equal(archivesSelected(plan, true, 'w3'), false);
  assert.equal(archivesSelected(plan, false, 'w2'), false);
  assert.equal(archivesSelected(plan, true, null), false);
});

test('Escape clears the marks only while some are set; a checkbox press with Shift marks a range, any other press toggles', () => {
  assert.equal(escapeClearsMarks('Escape', 1), true);
  assert.equal(escapeClearsMarks('Escape', 0), false);
  assert.equal(escapeClearsMarks('Enter', 2), false);
  assert.equal(checkboxMarkPress({ shiftKey: true }), 'range');
  assert.equal(checkboxMarkPress({ shiftKey: false }), 'toggle');
  assert.equal(checkboxMarkPress({}), 'toggle');
});

test('the result line counts what was done and names each worktree left with its reason', () => {
  assert.equal(bulkArchiveText(true, 3, []), 'Archived 3 worktrees.');
  assert.equal(bulkArchiveText(false, 1, []), 'Unarchived 1 worktree.');
  assert.equal(bulkArchiveText(true, 1, [{ name: 'b', reason: 'has open tabs' }, { name: 'c', reason: 'boom' }]), 'Archived 1 worktree. Not archived: b (has open tabs), c (boom).');
});

const { Sidebar, rowMarkPress } = await importTsx<{ Sidebar: FunctionComponent<Record<string, unknown>>; rowMarkPress: (click: { metaKey: boolean; shiftKey: boolean }, markable: boolean) => string | null }>('src/renderer/components/Sidebar.tsx');

function render(overrides: Record<string, unknown> = {}): string {
  const ignore = () => {};
  return renderToStaticMarkup(
    createElement(Sidebar, {
      projects: [PROJECT],
      sessions: [],
      worktreeTitles: {},
      selectedWorktreeId: 'w1',
      collapsedRoots: [],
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

test('each markable row has a named checkbox and the project folder row has none; with no marks there is no bar', () => {
  const html = render();
  assert.equal(html.match(/class="wt-mark"/g)?.length, 3);
  assert.match(html, /<input type="checkbox" class="wt-mark" aria-label="Mark worktree a"/);
  assert.doesNotMatch(html, /aria-label="Mark worktree main"/);
  assert.doesNotMatch(html, /bulk-bar/);
  assert.match(html, /class="project-tree "/);
});

test('with marks the bar counts them, offers Archive for those without tabs, Unarchive only when an archived one is marked, and Clear', () => {
  const html = render({ markedWorktreeIds: ['w2', 'w3'], sessions: [tab('w3')] });
  assert.match(html, /<div class="bulk-bar" role="toolbar" aria-label="Marked worktrees"><span class="bulk-count">2 marked<\/span>/);
  assert.match(html, />Archive 1<\/button>/);
  assert.doesNotMatch(html, /Unarchive /);
  assert.match(html, />Clear<\/button>/);
  assert.match(html, /class="project-tree marking"/);
  assert.match(html, /<div class="worktree-line   marked" data-focus-row="worktree:w2">/);
  assert.match(html, /aria-label="Mark worktree a" data-tip="[^"]*" checked=""/);
  const archived = render({ markedWorktreeIds: ['w4'], archivedPaths: ['/repo-c'], archivedShownProjectIds: ['p1'] });
  assert.match(archived, /disabled="" data-tip="[^"]*">Archive 0<\/button>/);
  assert.match(archived, />Unarchive 1<\/button>/);
});

test('the result of a bulk archive is a status line, drawn only when there is one', () => {
  assert.doesNotMatch(render(), /bulk-note/);
  assert.match(render({ bulkNote: 'Archived 2 worktrees.' }), /<div class="bulk-note" role="status">Archived 2 worktrees\.<\/div>/);
});

test('Command-click toggles a mark and Shift-click marks a range on a markable row; a plain click or any click on another row selects', () => {
  assert.equal(rowMarkPress({ metaKey: true, shiftKey: false }, true), 'toggle');
  assert.equal(rowMarkPress({ metaKey: false, shiftKey: true }, true), 'range');
  assert.equal(rowMarkPress({ metaKey: false, shiftKey: false }, true), null);
  assert.equal(rowMarkPress({ metaKey: true, shiftKey: false }, false), null);
});
