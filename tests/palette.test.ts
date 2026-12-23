import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProjectView, SessionView } from '../src/shared/ipc.ts';
import { MENU_ITEMS, shortcutText } from '../src/shared/menu.ts';
import { matchingEntries, paletteEntries, shownEntries, steppedIndex, type PaletteEntry } from '../src/renderer/state/palette.ts';

const PROJECTS: ProjectView[] = [
  { id: 'p1', name: 'web-app', root: '/repos/web-app', problem: null, worktrees: [{ id: 'w1', path: '/repos/web-app', branch: 'main', head: 'a' }, { id: 'w2', path: '/repos/web-app-detached', branch: null, head: 'b' }] },
  { id: 'p2', name: 'api', root: '/repos/api', problem: null, worktrees: [{ id: 'w3', path: '/repos/api', branch: 'feat/‮login\nsecond line', head: 'c' }] },
];
const SESSIONS: SessionView[] = [
  { id: 's1', worktreeId: 'w1', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } },
  { id: 's2', worktreeId: 'gone', kind: 'terminal', label: 'Terminal 1', state: { phase: 'ended', exitCode: 0 } },
];

function shownText(entry: PaletteEntry): string {
  return `${entry.verb ?? ''}${entry.label}`;
}

test('only a jump to a worktree or a tab carries its verb apart from the name, also when the name holds a colon', () => {
  const projects: ProjectView[] = [{ id: 'p1', name: 'web: app', root: '/repos/web', problem: null, worktrees: [{ id: 'w1', path: '/repos/web', branch: 'main', head: 'a' }, { id: 'w2', path: '/repos/side', branch: 'side', head: 'b' }] }];
  const verbs = paletteEntries(projects, [SESSIONS[0]!], [], undefined, undefined, 'w2').filter((entry) => entry.verb !== undefined).map((entry) => [entry.verb, entry.label]);
  assert.deepEqual(verbs, [
    ['Go to worktree: ', 'web: app / main'],
    ['Go to worktree: ', 'web: app / side'],
    ['Go to tab: ', 'Chat 1 in web: app / main'],
  ]);
});

test('the palette lists menu commands with the menu shortcut, Add Project, every worktree and every tab of a listed worktree', () => {
  const entries = paletteEntries(PROJECTS, SESSIONS);
  assert.deepEqual(entries.map((entry) => [shownText(entry), entry.hint]), [
    ['New Agent Terminal', '⌘T'],
    ['New Chat', '⇧⌘T'],
    ['New Shell', '⌥⌘T'],
    ['New Codex Chat', '⌥⇧⌘T'],
    ['Find…', '⌘F'],
    ['Toggle Diff', '⇧⌘D'],
    ['Toggle Side Panel', '⇧⌘G'],
    ['Show Gate', '⌥⌘1'],
    ['Show Delivery', '⌥⌘2'],
    ['Show Artifacts', '⌥⌘3'],
    ['Focus Input', '⌘L'],
    ['Show Previous Tab', '⌃⇧⇥'],
    ['Show Next Tab', '⌃⇥'],
    ['Previous Worktree', '⌥⌘↑'],
    ['Next Worktree', '⌥⌘↓'],
    ['Next Session Needing You', '⌘J'],
    ['Show Overview', '⇧⌘O'],
    ['Settings…', '⌘,'],
    ['keel Setup and Updates…', ''],
    ['Add Project…', ''],
    ['New Worktree in web-app…', ''],
    ['New Worktree in api…', ''],
    ['Go to worktree: web-app / main', ''],
    ['Go to worktree: web-app / web-app-detached', ''],
    ['Go to worktree: api / feat/[U+202E]login[U+000A]second line', ''],
    ['Go to tab: Chat 1 in web-app / main', ''],
  ]);
  assert.deepEqual(entries.at(-1)!.action, { kind: 'session', worktreeId: 'w1', sessionId: 's1' });
  assert.deepEqual(entries[20]!.action, { kind: 'new-worktree', projectId: 'p1' });
  assert.deepEqual(entries[22]!.action, { kind: 'worktree', worktreeId: 'w1' });
  assert.deepEqual(paletteEntries([{ ...PROJECTS[0]!, problem: 'Not a git repository' }], []).filter((entry) => entry.action.kind === 'new-worktree'), []);
});

test('no palette entry approves, pushes, merges, removes or closes anything: every action is a listed menu command, Add Project, task previews, the new worktree sheet, archiving or unarchiving the selected worktree, or a jump', () => {
  const entries = [...paletteEntries(PROJECTS, SESSIONS, [], undefined, undefined, 'w2'), ...paletteEntries(PROJECTS, SESSIONS, ['/repos/web-app-detached'], undefined, undefined, 'w2')];
  for (const entry of entries) assert.doesNotMatch(entry.label, /approve|push|merge|remove|delete|close/i);
  assert.deepEqual([...new Set(entries.map((entry) => entry.action.kind))].sort(), ['add-project', 'archive-worktree', 'menu', 'new-worktree', 'session', 'task', 'worktree']);
  const menuCommands = paletteEntries(PROJECTS, SESSIONS).flatMap((entry) => (entry.action.kind === 'menu' ? [entry.action.command] : []));
  assert.deepEqual(menuCommands, ['new-session', 'new-chat', 'new-shell', 'new-codex-chat', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal', 'previous-tab', 'next-tab', 'previous-worktree', 'next-worktree', 'next-session-needing-you', 'show-overview', 'open-preferences', 'open-keel-setup']);
});

test('Show Next Tab and Show Previous Tab are listed only while the selected worktree shows another tab to go to', () => {
  const steps = (sessions: typeof SESSIONS, selectedWorktreeId: string | null) => paletteEntries(PROJECTS, sessions, [], undefined, undefined, selectedWorktreeId).flatMap((entry) => (entry.id === 'menu:previous-tab' || entry.id === 'menu:next-tab' ? [entry.label] : []));
  const twoTabs = [...SESSIONS, { ...SESSIONS[0]!, id: 's9', label: 'Shell 1' }];
  assert.deepEqual(steps(SESSIONS, 'w1'), []);
  assert.deepEqual(steps(SESSIONS, 'w2'), []);
  assert.deepEqual(steps(twoTabs, 'w1'), ['Show Previous Tab', 'Show Next Tab']);
  assert.deepEqual(steps(twoTabs, 'w2'), []);
  assert.deepEqual(steps(SESSIONS, null), ['Show Previous Tab', 'Show Next Tab']);
});

test('Find is listed only while the selected worktree shows a tab, the rule the Edit menu uses', () => {
  const lists = (selectedWorktreeId: string | null) => paletteEntries(PROJECTS, SESSIONS, [], undefined, undefined, selectedWorktreeId).some((entry) => entry.id === 'menu:find-in-chat');
  assert.deepEqual([lists('w1'), lists('w2'), lists(null)], [true, false, true]);
});

test('while Settings or another overlay is open beneath the palette, it leaves out the commands that would not run there, and lists them again over nothing but itself', async () => {
  const { NO_OVERLAYS } = await import('../src/renderer/state/tabCommands.ts');
  const menuCommandsUnder = (overlays: typeof NO_OVERLAYS) => paletteEntries(PROJECTS, SESSIONS, [], overlays).flatMap((entry) => (entry.action.kind === 'menu' ? [entry.action.command] : []));
  const everyCommand = ['new-session', 'new-chat', 'new-shell', 'new-codex-chat', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal', 'previous-tab', 'next-tab', 'previous-worktree', 'next-worktree', 'next-session-needing-you', 'show-overview', 'open-preferences', 'open-keel-setup'];
  const sheetCommands = ['open-preferences', 'open-keel-setup'];
  assert.deepEqual(menuCommandsUnder({ ...NO_OVERLAYS, palette: true }), everyCommand);
  assert.deepEqual(menuCommandsUnder({ ...NO_OVERLAYS, palette: true, preferences: true }), sheetCommands.filter((command) => command !== 'open-preferences'));
  assert.deepEqual(menuCommandsUnder({ ...NO_OVERLAYS, palette: true, appSheet: true }), sheetCommands.filter((command) => command !== 'open-preferences' && command !== 'open-keel-setup'));
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("  const paletteList = () => paletteEntries(projects, sessions, archivedPaths, { ...openOverlays, palette: true, modalDialog: false }, sheetCommandsNotReady(snapshot?.firstLaunch.dataDirsConfirmed ?? false, keelSetup?.state === 'read'), selectedWorktreeId);\n"));
  assert.ok(app.includes("    else if (command === 'command-palette') setPaletteOpen(paletteOpen || paletteList().length > 0);\n"), 'the palette does not open when it would list nothing');
  for (const overlay of ['appSheet', 'keelSetup', 'dataDirs', 'pluginDirs', 'credentialHelper'] as const) assert.deepEqual(paletteEntries(PROJECTS, SESSIONS, [], { ...NO_OVERLAYS, palette: true, [overlay]: true }), [], overlay);
  assert.deepEqual(paletteEntries(PROJECTS, SESSIONS, [], { ...NO_OVERLAYS, palette: true, preferences: true }).map((entry) => entry.id), ['menu:open-keel-setup']);
  assert.ok(app.includes("      {paletteOpen && <CommandPalette entries={paletteList()} needingYou={needingYouEntries(projects, needingYou, { ...openOverlays, modalDialog: false })} onRun={runPaletteEntry} onClose={() => setPaletteOpen(false)} />}\n"));
});

test('the palette offers Settings… only over nothing but itself and keel Setup only where its sheet would be drawn now, so neither entry does nothing, opens later by itself or draws a second modal sheet over an app sheet', async () => {
  const { NO_OVERLAYS } = await import('../src/renderer/state/tabCommands.ts');
  const sheetCommandsUnder = (overlays: typeof NO_OVERLAYS) => paletteEntries(PROJECTS, SESSIONS, [], overlays).flatMap((entry) => (entry.action.kind === 'menu' && entry.action.command.startsWith('open-') ? [entry.action.command] : []));
  assert.deepEqual(sheetCommandsUnder({ ...NO_OVERLAYS, palette: true }), ['open-preferences', 'open-keel-setup']);
  assert.deepEqual(sheetCommandsUnder({ ...NO_OVERLAYS, palette: true, preferences: true }), ['open-keel-setup']);
  assert.deepEqual(sheetCommandsUnder({ ...NO_OVERLAYS, palette: true, appSheet: true }), []);
  assert.deepEqual(sheetCommandsUnder({ ...NO_OVERLAYS, palette: true, modalDialog: true }), ['open-keel-setup']);
  assert.deepEqual(sheetCommandsUnder({ ...NO_OVERLAYS, palette: true, keelSetup: true }), []);
  assert.deepEqual(sheetCommandsUnder({ ...NO_OVERLAYS, palette: true, dataDirs: true }), []);
  assert.deepEqual(sheetCommandsUnder({ ...NO_OVERLAYS, palette: true, pluginDirs: true }), []);
  assert.deepEqual(sheetCommandsUnder({ ...NO_OVERLAYS, palette: true, credentialHelper: true }), []);
  const labelsUnder = (overlays: typeof NO_OVERLAYS) => paletteEntries(PROJECTS, SESSIONS, [], overlays).map((entry) => entry.label);
  for (const overlay of ['keelSetup', 'dataDirs', 'pluginDirs', 'credentialHelper'] as const) {
    assert.deepEqual(labelsUnder({ ...NO_OVERLAYS, palette: true, [overlay]: true }), [], overlay);
  }
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(
    app.includes(
      "  const keelSheetView =\n    snapshot?.firstLaunch.dataDirsConfirmed &&\n    sheet === null &&\n    !overviewOpen &&\n    !pluginDirsSheetOpen &&\n    !credentialHelperSheetOpen &&\n    keelSetup?.state === 'read' &&\n    (keelSheetRequested || keelSheetOpenedUnasked)\n      ? keelSetup\n      : null;\n",
    ),
    'keel Setup asked for while an app sheet is open waits for it to close, as Settings does',
  );
});

test('until the data folders are confirmed and keel has been read, the palette leaves out the sheet entries that could only open later', async () => {
  const { NO_OVERLAYS } = await import('../src/renderer/state/tabCommands.ts');
  const { sheetCommandsNotReady } = await import('../src/renderer/state/palette.ts');
  assert.deepEqual(sheetCommandsNotReady(false, false), ['open-preferences', 'open-keel-setup']);
  assert.deepEqual(sheetCommandsNotReady(false, true), ['open-preferences', 'open-keel-setup']);
  assert.deepEqual(sheetCommandsNotReady(true, false), ['open-keel-setup']);
  assert.deepEqual(sheetCommandsNotReady(true, true), []);
  const labels = (notReady: Parameters<typeof paletteEntries>[4]) => paletteEntries(PROJECTS, SESSIONS, [], { ...NO_OVERLAYS, palette: true }, notReady).map((entry) => entry.label);
  const all = labels([]);
  assert.deepEqual(all.filter((label) => !labels(['open-keel-setup']).includes(label)), [MENU_ITEMS['open-keel-setup'].label]);
  assert.deepEqual(all.filter((label) => !labels(['open-preferences', 'open-keel-setup']).includes(label)), [MENU_ITEMS['open-preferences'].label, MENU_ITEMS['open-keel-setup'].label]);
});

test('every typed word must appear in the label, in any order and case', () => {
  const entries = paletteEntries(PROJECTS, SESSIONS);
  assert.deepEqual(matchingEntries(entries, 'main WEB').map(shownText), ['Go to worktree: web-app / main', 'Go to tab: Chat 1 in web-app / main']);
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

test('the Go to worktree entry of an archived worktree says archived, a project folder never does, and typing archived finds it', () => {
  const projects: ProjectView[] = [{ id: 'p1', name: 'alpha', root: '/repos/alpha', problem: null, worktrees: [{ id: 'w1', path: '/repos/alpha', branch: 'main', head: 'a' }, { id: 'w2', path: '/repos/alpha-feat-3', branch: 'feat-3', head: 'b' }, { id: 'w3', path: '/repos/alpha-feat-4', branch: 'feat-4', head: 'c' }] }];
  const entries = paletteEntries(projects, [], ['/repos/alpha-feat-3', '/repos/alpha']);
  assert.deepEqual(entries.filter((entry) => entry.action.kind === 'worktree').map(shownText), ['Go to worktree: alpha / main', 'Go to worktree: alpha / feat-3, archived', 'Go to worktree: alpha / feat-4']);
  assert.deepEqual(matchingEntries(entries, 'archived').map((entry) => entry.id), ['worktree:w2']);
  assert.equal(paletteEntries(projects, [{ id: 's1', worktreeId: 'w2', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } }], ['/repos/alpha-feat-3']).filter((entry) => entry.id === 'session:s1').map(shownText)[0], 'Go to tab: Chat 1 in alpha / feat-3');
});

test('the window gives the palette the archived list', async () => {
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const paletteList = \(\) => paletteEntries\(projects, sessions, archivedPaths, /);
});

test('over Settings or any sheet the palette lists no entry that adds a project, opens a new worktree sheet or selects a worktree, a tab or a session needing the owner', async () => {
  const { NO_OVERLAYS } = await import('../src/renderer/state/tabCommands.ts');
  const { needingYouEntries } = await import('../src/renderer/state/palette.ts');
  const kindsUnder = (overlays: typeof NO_OVERLAYS) => [...new Set(paletteEntries(PROJECTS, SESSIONS, [], overlays).map((entry) => entry.action.kind))];
  const needing = [{ session: SESSIONS[0]!, reason: 'unseen' as const }];
  assert.deepEqual(kindsUnder({ ...NO_OVERLAYS, palette: true }), ['menu', 'add-project', 'new-worktree', 'worktree', 'session']);
  assert.equal(needingYouEntries(PROJECTS, needing, { ...NO_OVERLAYS, palette: true }).length, 1);
  assert.equal(needingYouEntries(PROJECTS, needing).length, 1);
  for (const overlay of ['appSheet', 'preferences', 'keelSetup', 'dataDirs', 'pluginDirs', 'credentialHelper'] as const) {
    const open = { ...NO_OVERLAYS, palette: true, [overlay]: true };
    assert.deepEqual(kindsUnder(open), overlay === 'preferences' ? ['menu'] : [], overlay);
    assert.deepEqual(needingYouEntries(PROJECTS, needing, open), [], overlay);
    assert.ok(!paletteEntries(PROJECTS, SESSIONS, [], open).some((entry) => entry.id === 'menu:next-session-needing-you'), overlay);
  }
});

function archiveLabels(selectedWorktreeId: string | null, sessions: SessionView[] = [], archivedPaths: string[] = [], projects: ProjectView[] = PROJECTS): string[] {
  return paletteEntries(projects, sessions, archivedPaths, undefined, undefined, selectedWorktreeId).filter((entry) => entry.action.kind === 'archive-worktree').map((entry) => entry.label);
}

test('the palette offers Archive or Unarchive for the selected worktree under the rules its sidebar row follows', () => {
  assert.deepEqual(archiveLabels(null), []);
  assert.deepEqual(archiveLabels('not listed'), []);
  assert.deepEqual(archiveLabels('w1'), [], 'the project folder itself is never archived');
  assert.deepEqual(archiveLabels('w2'), ['Archive Worktree: web-app / web-app-detached']);
  const withTab: SessionView[] = [{ id: 's9', worktreeId: 'w2', kind: 'terminal', label: 'Shell 1', state: { phase: 'ended', exitCode: 0 } }];
  assert.deepEqual(archiveLabels('w2', withTab), []);
  assert.deepEqual(archiveLabels('w2', SESSIONS), ['Archive Worktree: web-app / web-app-detached'], 'tabs of other worktrees do not count');
  assert.deepEqual(archiveLabels('w2', [], ['/repos/web-app-detached']), ['Unarchive Worktree: web-app / web-app-detached']);
  const unlisted: ProjectView[] = [{ ...PROJECTS[0]!, worktrees: [PROJECTS[0]!.worktrees[0]!, { ...PROJECTS[0]!.worktrees[1]!, unlisted: true }] }];
  assert.deepEqual(archiveLabels('w2', [], [], unlisted), []);
});

test('the archive entry carries the worktree and the new state, is found by the folder path, sits before the Go to entries and is left out over a sheet', async () => {
  const { NO_OVERLAYS } = await import('../src/renderer/state/tabCommands.ts');
  const entries = paletteEntries(PROJECTS, [], [], undefined, undefined, 'w2');
  const archive = entries.filter((entry) => entry.action.kind === 'archive-worktree');
  assert.deepEqual(archive.map((entry) => [entry.id, entry.action]), [['archive-worktree:w2', { kind: 'archive-worktree', worktreeId: 'w2', archived: true }]]);
  const unarchive = paletteEntries(PROJECTS, [], ['/repos/web-app-detached'], undefined, undefined, 'w2').filter((entry) => entry.action.kind === 'archive-worktree');
  assert.deepEqual(unarchive.map((entry) => [entry.id, entry.action]), [['unarchive-worktree:w2', { kind: 'archive-worktree', worktreeId: 'w2', archived: false }]]);
  assert.deepEqual(matchingEntries(archive, '/repos/web-app-detached').map((entry) => entry.id), ['archive-worktree:w2']);
  const ids = entries.map((entry) => entry.id);
  assert.ok(ids.indexOf('new-worktree:p2') < ids.indexOf('archive-worktree:w2') && ids.indexOf('archive-worktree:w2') < ids.indexOf('worktree:w1'));
  assert.deepEqual(paletteEntries(PROJECTS, [], [], { ...NO_OVERLAYS, appSheet: true }, undefined, 'w2').filter((entry) => entry.action.kind === 'archive-worktree'), []);
});

test('an archive palette entry archives through the handler the sidebar row uses, and the row takes its buttons from the shared rule', async () => {
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("    else if (action.kind === 'session') showSessionForUse(action.worktreeId, action.sessionId);\n    else archiveWorktreeWithId(action.worktreeId, action.archived);\n"));
  assert.ok(app.includes('  const worktreeWithId = (worktreeId: string | null) => ownedWorktree(projects, worktreeId)?.worktree;\n'));
  assert.ok(app.includes('    const worktree = worktreeWithId(worktreeId);\n    if (worktree) void setWorktreeArchivedFromRow(worktree, archived);\n'));
  const sidebar = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/Sidebar.tsx', import.meta.url), 'utf8');
  assert.ok(sidebar.includes('  const actions = worktreeRowActions(isMain, worktree.unlisted === true, archived, sessions.length);\n'));
  for (const shown of ['{actions.archive && (', '{actions.unarchive && (', '{actions.remove && (']) assert.ok(sidebar.includes(shown), shown);
});

test('worktree and tab searches keep navigation separate from creation, archive and attention shortcuts', () => {
  const entries = paletteEntries(PROJECTS, SESSIONS, [], undefined, undefined, 'w2');
  const tab = entries.find((entry) => entry.id === 'session:s1');
  assert.ok(tab);
  const needs = [{ ...tab, id: 'needs-you:s1' }];
  assert.deepEqual(shownEntries(entries, needs, 'web-app', 'worktree').map((entry) => entry.id), ['worktree:w1', 'worktree:w2']);
  assert.deepEqual(shownEntries(entries, needs, 'WEB main', 'session'), [tab]);
  assert.deepEqual(shownEntries(entries, needs, '', 'session'), [tab]);
  assert.deepEqual(shownEntries(entries, needs, 'archive', 'worktree'), []);
  assert.deepEqual(shownEntries(entries, needs, '', 'all'), [...needs, ...entries]);
});

test('choosing a palette scope sets it, selects the first match and returns focus to the input, and the placeholder names the scope', async () => {
  const palette = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/CommandPalette.tsx', import.meta.url), 'utf8');
  assert.ok(palette.includes('            onClick={() => {\n              setScope(id);\n              setActiveIndex(0);\n              inputRef.current?.focus();\n            }}'));
  assert.ok(palette.includes("placeholder={scope === 'all' ? 'Type a command, worktree or tab' : scope === 'worktree' ? 'Find a worktree' : 'Find a tab'}"));
});

test('the sidebar Search & commands button runs the Command Palette menu command', async () => {
  const fs = await import('node:fs');
  const app = fs.readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  const sidebar = fs.readFileSync(new URL('../src/renderer/components/Sidebar.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("onOpenPalette={() => runMenuCommand.current('command-palette')}"));
  assert.ok(sidebar.includes('className="palette-launch" aria-haspopup="dialog" aria-keyshortcuts={ariaKeyShortcuts(paletteShortcut)} onClick={props.onOpenPalette}'));
});

test('a selected worktree exposes Progress, handoff and continuing from a note from the palette', () => {
  const entries = paletteEntries(PROJECTS, SESSIONS, [], undefined, [], 'w1');
  for (const query of ['show progress', 'add progress note', 'hand off', 'continue from note', 'compare reviews']) {
    assert.equal(matchingEntries(entries, query).length, 1, query);
  }
});

test('a missing folder offers only the Progress panel with its missing folder notice', () => {
  const missing = { ...PROJECTS[0]!, worktrees: [{ ...PROJECTS[0]!.worktrees[0]!, folderGone: true as const }] };
  const entries = paletteEntries([missing], [], [], undefined, [], 'w1');
  assert.deepEqual(entries.filter((entry) => entry.action.kind === 'task').map((entry) => entry.id), ['task:progress']);
});
