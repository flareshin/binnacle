import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { commitTip, worktreeRowTip } from '../src/renderer/state/gateText.ts';
import { worktreeActionLabel, worktreeRemovalText } from '../src/renderer/state/sheetText.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { ComposerMenu, composerOptionTip } = await importTsx<{ ComposerMenu: FunctionComponent<Record<string, unknown>>; composerOptionTip: (option: { label: string; detail: string }) => string }>('src/renderer/chat/ComposerMenu.tsx');
const { Sidebar } = await importTsx<{ Sidebar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sidebar.tsx');

test('a commit tip holds the whole subject and the commit date; a worktree tip holds the whole branch name and the folder', () => {
  assert.equal(commitTip({ subject: 'fix: keep the draft when a send fails and the box is empty', committedAt: '2026-12-07T10:31:00+09:00' }), 'fix: keep the draft when a send fails and the box is empty\n2026-12-07T10:31:00+09:00');
  assert.equal(worktreeRowTip('claude/modest-bose-26d946', '/repo/.claude/worktrees/modest-bose-26d946'), 'claude/modest-bose-26d946\n/repo/.claude/worktrees/modest-bose-26d946');
});

test('a worktree row tip shows the branch and the folder, and the folder stays its accessible description', () => {
  const ignore = () => {};
  const html = renderToStaticMarkup(
    createElement(Sidebar, {
      projects: [{ id: 'p1', name: 'binnacle', root: '/repo', problem: null, worktrees: [{ id: 'w1', path: '/repo/.claude/worktrees/modest-bose-26d946', branch: 'claude/modest-bose-26d946', head: 'b'.repeat(40) }] }],
      sessions: [],
      worktreeTitles: {},
      selectedWorktreeId: 'w1',
      collapsedRoots: [],
      onToggleProject: () => {},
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
  assert.match(html, /class="worktree-row selected"[^>]*data-tip="claude\/modest-bose-26d946\n\/repo\/\.claude\/worktrees\/modest-bose-26d946" aria-description="\/repo\/\.claude\/worktrees\/modest-bose-26d946"/);
});

test('each composer menu row carries its full text as a tip, since the label and the description are cut with an ellipsis', () => {
  assert.equal(composerOptionTip({ label: '/review', detail: 'Review the current diff against the base branch' }), '/review\nReview the current diff against the base branch');
  assert.equal(composerOptionTip({ label: 'src/renderer/chat/ChatView.tsx', detail: '' }), 'src/renderer/chat/ChatView.tsx');
  const html = renderToStaticMarkup(createElement(ComposerMenu, { id: 'm', label: 'Slash commands', options: [{ key: 'review', label: '/review', detail: 'Review the diff', insert: '/review ' }], activeIndex: 0, note: null, onPick: () => {} }));
  assert.match(html, /<li id="m-option-0" role="option" aria-selected="true" class="composer-menu-option" data-tip="\/review\nReview the diff">/);
});

test('the worktree sheets name the running step on their main button and never print an empty branch name', () => {
  assert.equal(worktreeActionLabel('create', false), 'Create');
  assert.equal(worktreeActionLabel('create', true), 'Creating…');
  assert.equal(worktreeActionLabel('remove', false), 'Remove worktree');
  assert.equal(worktreeActionLabel('remove', true), 'Removing…');
  assert.equal(worktreeRemovalText('feat-login'), 'The folder is removed; the branch feat-login stays.');
  assert.equal(worktreeRemovalText(null), 'The folder is removed. No branch is checked out in it.');
  const sheets = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.match(sheets, /\{\.\.\.submitHeldWhile\(busy, blocked\)\}>\n\s+\{worktreeActionLabel\('create', busy\)\}/);
  assert.match(sheets, /disabled=\{busy \|\| awaitsIgnored\} onClick=\{\(\) => void remove\(\)\}>\n\s+\{worktreeActionLabel\('remove', busy\)\}/);
  assert.match(sheets, /<p className="sheet-text">\{plan\.folderGone \? goneWorktreeRemovalText\(worktree\.branch\) : worktreeRemovalText\(worktree\.branch\)\}<\/p>/);
});

test('moving through the command palette by keyboard keeps the highlighted row in view', () => {
  const palette = readFileSync(new URL('../src/renderer/components/CommandPalette.tsx', import.meta.url), 'utf8');
  assert.match(palette, /useEffect\(\(\) => \{\n\s+listRef\.current\?\.querySelector\('\[aria-selected="true"\]'\)\?\.scrollIntoView\(\{ block: 'nearest' \}\);\n\s+\}, \[active\]\);/);
  assert.match(palette, /const active = shown\[Math\.min\(activeIndex, shown\.length - 1\)\];/);
  assert.ok(palette.includes('if (!event.repeat) run(active);'));
  assert.match(palette, /<ul ref=\{listRef\} id=\{listId\} role="listbox"/);
});

test('the palette starts with all results, announces the count and exposes both navigation filters', async () => {
  const { CommandPalette } = await importTsx<{ CommandPalette: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/CommandPalette.tsx');
  const entry = { id: 'worktree:w1', verb: 'Go to worktree: ', label: 'web / main', hint: '', searchText: 'web main', action: { kind: 'worktree', worktreeId: 'w1' } };
  const html = renderToStaticMarkup(createElement(CommandPalette, { entries: [entry], needingYou: [] }));
  assert.match(html, /role="group" aria-label="Search in".*aria-pressed="true">All.*aria-pressed="false">Worktrees.*aria-pressed="false">Tabs/);
  assert.match(html, /role="status">1 result</);
  assert.match(html, /placeholder="Type a command, worktree or tab"/);
  assert.match(html, /↵ Run/);
  assert.doesNotMatch(html, /No results/);
  const empty = renderToStaticMarkup(createElement(CommandPalette, { entries: [], needingYou: [] }));
  assert.match(empty, /No results/);
  assert.doesNotMatch(empty, /aria-activedescendant/);
  assert.match(html, /role="option" aria-selected="true"[^>]*><span class="palette-icon" data-icon="worktree" aria-hidden="true"><\/span><span><span class="palette-verb">Go to worktree: <\/span>web \/ main<\/span>/);
  const row = (shown: object) => renderToStaticMarkup(createElement(CommandPalette, { entries: [shown], needingYou: [] }));
  assert.match(row({ ...entry, id: 'session:s1', verb: 'Go to tab: ', label: 'Shell 1 in web / main', sessionKind: 'shell', action: { kind: 'session', worktreeId: 'w1', sessionId: 's1' } }), /data-icon="shell" aria-hidden="true"><\/span><span><span class="palette-verb">Go to tab: <\/span>Shell 1 in web \/ main<\/span>/);
  assert.match(row({ ...entry, id: 'archive-worktree:w1', verb: undefined, label: 'Archive Worktree: web / main', action: { kind: 'archive-worktree', worktreeId: 'w1', archived: true } }), /<span class="palette-icon" aria-hidden="true"><\/span><span>Archive Worktree: web \/ main<\/span>/);
});
