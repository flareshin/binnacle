import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProjectView, SessionView } from '../src/shared/ipc.ts';
import { MENU_ITEMS, shortcutText } from '../src/shared/menu.ts';
import { matchingEntries, paletteEntries, steppedIndex } from '../src/renderer/state/palette.ts';

const PROJECTS: ProjectView[] = [
  { id: 'p1', name: 'web-app', root: '/repos/web-app', problem: null, worktrees: [{ id: 'w1', path: '/repos/web-app', branch: 'main', head: 'a' }, { id: 'w2', path: '/repos/web-app-detached', branch: null, head: 'b' }] },
  { id: 'p2', name: 'api', root: '/repos/api', problem: null, worktrees: [{ id: 'w3', path: '/repos/api', branch: 'feat/‮login\nsecond line', head: 'c' }] },
];
const SESSIONS: SessionView[] = [
  { id: 's1', worktreeId: 'w1', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } },
  { id: 's2', worktreeId: 'gone', kind: 'terminal', label: 'Terminal 1', state: { phase: 'ended', exitCode: 0 } },
];

test('the palette lists menu commands with the menu shortcut, Add Project, every worktree and every tab of a listed worktree', () => {
  const entries = paletteEntries(PROJECTS, SESSIONS);
  assert.deepEqual(entries.map((entry) => [entry.label, entry.hint]), [
    ['New Agent Terminal', '⌘T'],
    ['New Chat', '⇧⌘T'],
    ['New Shell', '⌥⌘T'],
    ['Find…', '⌘F'],
    ['Toggle Diff', '⇧⌘D'],
    ['Toggle Side Panel', '⇧⌘G'],
    ['Show Gate', '⌥⌘1'],
    ['Show Delivery', '⌥⌘2'],
    ['Show Artifacts', '⌥⌘3'],
    ['Focus Input', '⌘L'],
    ['Previous Worktree', '⌥⌘↑'],
    ['Next Worktree', '⌥⌘↓'],
    ['Next Session Needing You', '⌘J'],
    ['Settings…', '⌘,'],
    ['keel Setup and Updates…', ''],
    ['Add Project…', ''],
    ['New Worktree in web-app…', ''],
    ['New Worktree in api…', ''],
    ['Go to worktree: web-app / main', ''],
    ['Go to worktree: web-app / web-app-detached', ''],
    ['Go to worktree: api / feat/ login second line', ''],
    ['Go to tab: Chat 1 in web-app / main', ''],
  ]);
  assert.deepEqual(entries.at(-1)!.action, { kind: 'session', worktreeId: 'w1', sessionId: 's1' });
  assert.deepEqual(entries[16]!.action, { kind: 'new-worktree', projectId: 'p1' });
  assert.deepEqual(entries[18]!.action, { kind: 'worktree', worktreeId: 'w1' });
  assert.deepEqual(paletteEntries([{ ...PROJECTS[0]!, problem: 'Not a git repository' }], []).filter((entry) => entry.action.kind === 'new-worktree'), []);
});

test('no palette entry approves, pushes, merges, removes or closes anything: every action is a listed menu command, Add Project, the new worktree sheet or a jump', () => {
  const entries = paletteEntries(PROJECTS, SESSIONS);
  for (const entry of entries) assert.doesNotMatch(entry.label, /approve|push|merge|remove|delete|close/i);
  assert.deepEqual([...new Set(entries.map((entry) => entry.action.kind))].sort(), ['add-project', 'menu', 'new-worktree', 'session', 'worktree']);
  const menuCommands = entries.flatMap((entry) => (entry.action.kind === 'menu' ? [entry.action.command] : []));
  assert.deepEqual(menuCommands, ['new-session', 'new-chat', 'new-shell', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal', 'previous-worktree', 'next-worktree', 'next-session-needing-you', 'open-preferences', 'open-keel-setup']);
});

test('every typed word must appear in the label, in any order and case', () => {
  const entries = paletteEntries(PROJECTS, SESSIONS);
  assert.deepEqual(matchingEntries(entries, 'main WEB').map((entry) => entry.label), ['Go to worktree: web-app / main', 'Go to tab: Chat 1 in web-app / main']);
  assert.deepEqual(matchingEntries(entries, 'toggle').map((entry) => entry.label), ['Toggle Diff', 'Toggle Side Panel']);
  assert.equal(matchingEntries(entries, '').length, entries.length);
  assert.deepEqual(matchingEntries(entries, 'zzz'), []);
});

test('stepping wraps at both ends and stays at zero for an empty list', () => {
  assert.equal(steppedIndex(0, 3, 1), 1);
  assert.equal(steppedIndex(2, 3, 1), 0);
  assert.equal(steppedIndex(0, 3, -1), 2);
  assert.equal(steppedIndex(0, 0, 1), 0);
});

test('a shortcut reads in macOS order: option, shift, command, then the key', () => {
  assert.equal(shortcutText(MENU_ITEMS['command-palette'].accelerator), '⇧⌘P');
  assert.equal(shortcutText('CmdOrCtrl+Alt+Up'), '⌥⌘↑');
  assert.equal(shortcutText(null), '');
  assert.equal(shortcutText(MENU_ITEMS['previous-tab'].accelerator), '⌃⇧⇥');
  assert.equal(shortcutText(MENU_ITEMS['next-tab'].accelerator), '⌃⇥');
  assert.equal(shortcutText(MENU_ITEMS['close-tab'].accelerator), '⌘W');
});

test('matching reads the whole text and the path of a worktree, while the shown label stays cut at 120 characters', () => {
  const longBranch = `feat/${'x'.repeat(150)}-tail-word`;
  const projects: ProjectView[] = [{ id: 'p1', name: 'web-app', root: '/repos/web-app', problem: null, worktrees: [{ id: 'w1', path: '/Users/me/worktrees/hidden-folder', branch: longBranch, head: 'a' }] }];
  const entries = paletteEntries(projects, [{ id: 's1', worktreeId: 'w1', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } }]);
  const worktree = entries.find((entry) => entry.action.kind === 'worktree')!;
  assert.equal([...worktree.label].length, 120);
  assert.ok(worktree.label.endsWith('…'));
  assert.deepEqual(matchingEntries(entries, 'TAIL-WORD').map((entry) => entry.id), ['worktree:w1', 'session:s1']);
  assert.deepEqual(matchingEntries(entries, 'hidden-folder').map((entry) => entry.id), ['worktree:w1']);
});

test('every match is returned, past any row count, so the arrow keys reach each one', () => {
  const worktrees = Array.from({ length: 30 }, (_, index) => ({ id: `w${index}`, path: `/repos/many/w${index}`, branch: `topic-${index}`, head: 'a' }));
  const entries = paletteEntries([{ id: 'p1', name: 'many', root: '/repos/many', problem: null, worktrees }], []);
  const matches = matchingEntries(entries, 'topic');
  assert.equal(matches.length, 30);
  assert.equal(steppedIndex(28, matches.length, 1), 29);
});
