import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BARE_REPOSITORY_ERROR, DATA_DIR_NAMES } from '../src/shared/ipc.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { SessionEmptyState } = await importTsx<{ SessionEmptyState: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/SessionEmptyState.tsx');
const { PluginDirsSheet, CredentialHelperSheet } = await importTsx<{ PluginDirsSheet: FunctionComponent<Record<string, unknown>>; CredentialHelperSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');

const emptyState = (props: { hasProjects: boolean; worktreeSelected: boolean; canCreate?: boolean; pendingNote?: string }) =>
  renderToStaticMarkup(createElement(SessionEmptyState, { canCreate: true, refusedReason: '8/8 running', onCreate: () => {}, onAddProject: () => {}, ...props }));

test('with no project the centre says what a project is and offers the one next step; with projects it says how to pick a worktree and offers the Overview', () => {
  const welcome = emptyState({ hasProjects: false, worktreeSelected: false });
  assert.match(welcome, /<h2[^>]*>Add a project<\/h2>/);
  assert.match(welcome, /Pick a git repository on this Mac\./);
  assert.deepEqual([...welcome.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]), ['Add project…']);

  const pick = emptyState({ hasProjects: true, worktreeSelected: false });
  assert.match(pick, />Select a worktree<\/p><p class="placeholder-note">Pick one in the sidebar, or press ⇧⌘P to search\.<\/p>/);
  assert.match(pick, /<button type="button" class="btn-ui" aria-keyshortcuts="Meta\+Shift\+O">Open Overview<kbd class="shortcut-hint" aria-hidden="true">⇧⌘O<\/kbd><\/button>/);
  assert.equal(pick.match(/<button/g)?.length, 1);
});

test('a worktree with no session offers New Agent Terminal, New Chat, New Shell and New Codex Chat as buttons with their menu shortcuts', () => {
  const html = emptyState({ hasProjects: true, worktreeSelected: true });
  assert.match(html, /<h2 class="session-start-text" tabindex="-1">Start a session<\/h2>/);
  const buttons = [...html.matchAll(/<button type="button" class="btn-ui"([^>]*)>([^<]*)<kbd class="shortcut-hint" aria-hidden="true">([^<]*)<\/kbd><\/button>/g)].map((match) => [match[2], match[3], /aria-keyshortcuts="([^"]*)"/.exec(match[1]!)?.[1]]);
  assert.deepEqual(buttons, [
    ['New Agent Terminal', '⌘T', 'Meta+T'],
    ['New Chat', '⇧⌘T', 'Meta+Shift+T'],
    ['New Shell', '⌥⌘T', 'Meta+Alt+T'],
    ['New Codex Chat', '⌥⇧⌘T', 'Meta+Alt+Shift+T'],
  ]);
  assert.doesNotMatch(html, /disabled/);
});

test('at the session cap every empty-state button is disabled and the reason is shown under them', () => {
  const html = emptyState({ hasProjects: true, worktreeSelected: true, canCreate: false });
  assert.equal([...html.matchAll(/<button type="button" class="btn-ui" disabled="" data-tip="8\/8 running" aria-description="8\/8 running"/g)].length, 4);
  assert.match(html, /<p class="placeholder-note">8\/8 running<\/p>/);
});

test('the empty-state buttons call the same create handler as the New session menu, with the kind, and ask for focus in the new session', async () => {
  const source = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  const tabBarCall = source.slice(source.indexOf('<SessionTabBar'), source.indexOf('/>', source.indexOf('<SessionTabBar')));
  assert.ok(tabBarCall.includes('refusedReason={refusal}'));
  assert.ok(tabBarCall.includes('onCreate={create}'));
  const tabBar = readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.match(tabBar, /<NewSessionMenu allowed=\{refusedReason === null\} refusedReason=\{refusedReason \?\? ''\} pendingNote=\{pendingNote\} onCreate=\{onCreate\}/);
  assert.match(source, /<SessionEmptyState [^\n]*canCreate=\{refusal === null\} refusedReason=\{refusal \?\? ''\} pendingNote=\{pendingNote\} goneFolder=\{props\.goneFolder\} onOpenConfirmation=\{props\.onOpenConfirmation\} onCreate=\{create\}/);
});

test('the plugin directories to confirm are listed one per line, each whole, in the saved order', () => {
  const value = '/Users/owner/.claude/mods/one:/Users/owner/.claude/mods/two words:/Users/owner/.claude/mods/three';
  const html = renderToStaticMarkup(createElement(PluginDirsSheet, { file: '/Users/owner/.claude/settings.json', value, onReview: () => {}, onClose: () => {} }));
  assert.deepEqual(
    [...html.matchAll(/<li class="kv-line">([^<]*)<\/li>/g)].map((match) => match[1]),
    ['/Users/owner/.claude/mods/one', '/Users/owner/.claude/mods/two words', '/Users/owner/.claude/mods/three'],
  );
});

test('an empty or blank entry in the plugin directories is shown as such, not as an empty line', () => {
  const html = renderToStaticMarkup(createElement(PluginDirsSheet, { file: '/Users/owner/.claude/settings.json', value: '/a/one::/a/two: :', onReview: () => {}, onClose: () => {} }));
  assert.deepEqual(
    [...html.matchAll(/<li class="kv-line">([^<]*)<\/li>/g)].map((match) => match[1]),
    ['/a/one', '(blank entry)', '/a/two', '(blank entry)', '(blank entry)'],
  );
});

test('the new-session menu and its button share one name, and every item is disabled with the reason on the button when no session may start', async () => {
  const { NewSessionMenu } = await importTsx<{ NewSessionMenu: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/NewSessionMenu.tsx');
  const menu = (allowed: boolean) => renderToStaticMarkup(createElement(NewSessionMenu, { allowed, refusedReason: 'session cap reached', pendingNote: null, onCreate: () => {}, closeSignal: 0 }));
  assert.match(menu(true), /<div[^>]*role="menu"[^>]*aria-label="New session"/);
  assert.match(menu(true), /<button[^>]*class="new-tab-btn"[^>]*data-tip="New session"[^>]*aria-label="New session"/);
  assert.deepEqual([...menu(true).matchAll(/role="menuitem" aria-label="([^"]*)"/g)].map((match) => match[1]), ['New Agent Terminal', 'New Chat', 'New Shell', 'New Codex Chat']);
  assert.deepEqual([...menu(true).matchAll(/aria-keyshortcuts="([^"]*)" tabindex="-1"/g)].map((match) => match[1]), ['Meta+T', 'Meta+Shift+T', 'Meta+Alt+T', 'Meta+Alt+Shift+T']);
  assert.deepEqual([...menu(true).matchAll(/<kbd class="shortcut-hint" aria-hidden="true">([^<]*)<\/kbd>/g)].map((match) => match[1]), ['⌘T', '⇧⌘T', '⌥⌘T', '⌥⇧⌘T']);
  assert.match(menu(true), /<button[^>]*class="new-tab-btn"[^>]*aria-haspopup="menu"/);
  assert.match(menu(false), /class="new-tab-btn" disabled="" data-tip="session cap reached" aria-description="session cap reached"/);
  assert.equal([...menu(false).matchAll(/role="menuitem"[^>]*disabled=""/g)].length, 4);
});

test('a refusal over a value the owner has not confirmed tells them to confirm it; any other settings refusal tells them to fix the file', async () => {
  const { RefusalPanel } = await importTsx<{ RefusalPanel: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/RefusalPanel.tsx');
  const panel = (finding: Record<string, unknown>) => renderToStaticMarkup(createElement(RefusalPanel, { refusal: { kind: 'settings', finding }, visible: true }));
  const confirm = 'Confirm the value in the confirmation sheet, or change the file, then open a new session.';
  assert.ok(panel({ kind: 'plugin_dirs_unconfirmed', file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins' }).includes(confirm));
  assert.ok(panel({ kind: 'credential_helper_unconfirmed', file: '/Users/o/.claude/settings.json', key: 'apiKeyHelper' }).includes(`apiKeyHelper in /Users/o/.claude/settings.json is not a value you confirmed</p><p>No Retry and no automatic restart. ${confirm}`));
  const forbidden = panel({ kind: 'forbidden_env', file: '/wt/.claude/settings.local.json', variable: 'NODE_OPTIONS' });
  assert.ok(forbidden.includes('After fixing the file, open a new session.'));
  assert.ok(!forbidden.includes(confirm));
});

test('a refusal offers the way back to the confirmation sheet only while its own value still waits for confirmation', async () => {
  const { refusalAwaitsConfirmation } = await import('../src/renderer/state/viewModel.ts');
  const pluginDirs = { kind: 'settings', finding: { kind: 'plugin_dirs_unconfirmed', file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins' } } as const;
  const forbidden = { kind: 'settings', finding: { kind: 'forbidden_env', file: '/wt/.claude/settings.local.json', variable: 'NODE_OPTIONS' } } as const;

  const helper = { kind: 'settings', finding: { kind: 'credential_helper_unconfirmed', file: '/Users/o/.claude/settings.json', key: 'apiKeyHelper' } } as const;
  const samePluginDirs = { file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins' };
  const sameHelper = { file: '/Users/o/.claude/settings.json', key: 'apiKeyHelper' };

  assert.equal(refusalAwaitsConfirmation(pluginDirs, { pluginDirs: samePluginDirs, credentialHelper: null }), true);
  assert.equal(refusalAwaitsConfirmation(pluginDirs, { pluginDirs: { ...samePluginDirs, value: '/Users/o/other' }, credentialHelper: null }), false);
  assert.equal(refusalAwaitsConfirmation(pluginDirs, { pluginDirs: null, credentialHelper: sameHelper }), false);
  assert.equal(refusalAwaitsConfirmation(helper, { pluginDirs: null, credentialHelper: sameHelper }), true);
  assert.equal(refusalAwaitsConfirmation(helper, { pluginDirs: samePluginDirs, credentialHelper: { ...sameHelper, key: 'awsAuthRefresh' } }), false);
  assert.equal(refusalAwaitsConfirmation(forbidden, { pluginDirs: samePluginDirs, credentialHelper: sameHelper }), false);
  assert.equal(refusalAwaitsConfirmation(helper, { pluginDirs: null, credentialHelper: { ...sameHelper, file: '/wt/.claude/settings.json' } }), false);
  assert.equal(refusalAwaitsConfirmation({ kind: 'dev_build', gate: 'gated', detail: 'dev build' }, { pluginDirs: samePluginDirs, credentialHelper: sameHelper }), false);
});

test('the refusal panel draws the confirmation button only when it is given a way to open the sheet', async () => {
  const { RefusalPanel } = await importTsx<{ RefusalPanel: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/RefusalPanel.tsx');
  const refusal = { kind: 'settings', finding: { kind: 'plugin_dirs_unconfirmed', file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins' } };
  const buttons = (props: Record<string, unknown>) => [...renderToStaticMarkup(createElement(RefusalPanel, { refusal, visible: true, ...props })).matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]);

  assert.deepEqual(buttons({ onOpenConfirmation: () => {} }), ['Open the confirmation sheet']);
  assert.deepEqual(buttons({}), []);
  assert.deepEqual(buttons({ onStartAgain: () => {} }), ['Start again']);
  assert.deepEqual(buttons({ onOpenConfirmation: () => {}, onCloseTab: () => {} }), ['Open the confirmation sheet', 'Close this tab']);
  assert.deepEqual(buttons({ onCloseTab: () => {} }), ['Close this tab']);
  assert.deepEqual(buttons({ onStartAgain: () => {}, onCloseTab: () => {} }), ['Start again']);
  const startAgain = renderToStaticMarkup(createElement(RefusalPanel, { refusal, visible: true, onStartAgain: () => {} }));
  assert.ok(startAgain.includes('<p>That value no longer waits for your confirmation. Nothing restarts by itself: Start again closes this tab and opens a new session in its place.</p>'));
  assert.ok(!startAgain.includes('No Retry'));
  assert.ok(renderToStaticMarkup(createElement(RefusalPanel, { refusal, visible: true, onOpenConfirmation: () => {} })).includes('No Retry and no automatic restart. Confirm the value'));
  assert.ok(!renderToStaticMarkup(createElement(RefusalPanel, { refusal, visible: true })).includes('Start again'));
});

test('a refusal over an unconfirmed value offers Start again once no value of that kind waits; another waiting value of the kind, or any other refusal, offers neither button', async () => {
  const { refusalNextStep } = await import('../src/renderer/state/viewModel.ts');
  const file = '/Users/o/.claude/settings.json';
  const pluginDirs = { kind: 'settings', finding: { kind: 'plugin_dirs_unconfirmed', file, value: '/Users/o/plugins' } } as const;
  const helper = { kind: 'settings', finding: { kind: 'credential_helper_unconfirmed', file, key: 'apiKeyHelper' } } as const;
  const nothingPending = { pluginDirs: null, credentialHelper: null };

  assert.equal(refusalNextStep(pluginDirs, { pluginDirs: { file, value: '/Users/o/plugins' }, credentialHelper: null }), 'confirm');
  assert.equal(refusalNextStep(pluginDirs, nothingPending), 'start-again');
  assert.equal(refusalNextStep(pluginDirs, { pluginDirs: { file, value: '/Users/o/other' }, credentialHelper: null }), 'fix-first');
  assert.equal(refusalNextStep(pluginDirs, { pluginDirs: null, credentialHelper: { file, key: 'apiKeyHelper' } }), 'start-again');
  assert.equal(refusalNextStep(helper, { pluginDirs: null, credentialHelper: { file, key: 'awsAuthRefresh' } }), 'fix-first');
  assert.equal(refusalNextStep(helper, { pluginDirs: null, credentialHelper: { file, key: 'apiKeyHelper' } }), 'confirm');
  assert.equal(refusalNextStep(helper, nothingPending), 'start-again');
  assert.equal(refusalNextStep({ kind: 'settings', finding: { kind: 'forbidden_env', file, variable: 'NODE_OPTIONS' } }, nothingPending), 'fix-first');
  assert.equal(refusalNextStep({ kind: 'dev_build', gate: 'gated', detail: 'dev build' }, nothingPending), 'fix-first');
});

test('the data directory change popover and the Diagnostics section say where the values come from in a sentence, not with the word untrusted', async () => {
  const { TitleBar } = await importTsx<{ TitleBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/TitleBar.tsx');
  const { Diagnostics } = await importTsx<{ Diagnostics: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Diagnostics.tsx');
  const loginShell = { status: 'read', shell: '/bin/zsh', startupFiles: 'login and interactive', values: {} };
  const dataDirs = [{ name: 'KEEL_DATA_DIR', used: '/Users/o/.claude', dropped: null }, { name: 'CLAUDE_CONFIG_DIR', used: null, dropped: null }];
  const diagnostics = renderToStaticMarkup(createElement(Diagnostics, { loginShell, dataDirs, metrics: null }));
  const note = '<p class="popover-note">Read from your login shell&#x27;s startup files, which any program can edit. binnacle shows what it read and cannot check it.</p>';
  const html = renderToStaticMarkup(
    createElement(TitleBar, {
      isDevBuild: false,
      loginShell,
      dataDirs,
      dataDirChanges: [{ name: 'KEEL_DATA_DIR', previous: null, current: '/Users/o/.claude' }, { name: 'CLAUDE_CONFIG_DIR', previous: '/Users/o/alt', current: null }],
      metrics: null,
      auth: null,
      keelSetup: null,
      onOpenKeelSetup: () => {},
      overview: null,
    }),
  );
  assert.equal(html.split(note).length - 1, 1);
  assert.equal(diagnostics.split(note).length - 1, 1);
  assert.doesNotMatch(html + diagnostics, /untrusted/);
  assert.match(diagnostics, /KEEL_DATA_DIR<\/span><span class="kv-v">\/Users\/o\/.claude \(default\)</);
  assert.match(diagnostics, /CLAUDE_CONFIG_DIR<\/span><span class="kv-v">not set: Claude Code uses ~\/.claude</);
  assert.match(html, /keel default → \/Users\/o\/.claude/);
  assert.match(html, /\/Users\/o\/alt → not set: Claude Code uses ~\/.claude/);
});

test('the data directories sheet starts on Use these and says what to check; the plugin directories sheet marks no button, so it starts on Not now', async () => {
  const { DataDirsSheet } = await importTsx<{ DataDirsSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const dataDirs = renderToStaticMarkup(createElement(DataDirsSheet, { loginShell: { status: 'read', shell: '/bin/zsh' }, dataDirs: [{ name: 'KEEL_DATA_DIR', used: '/Users/o/.claude', dropped: null }], onUse: () => {}, onQuit: () => {} }));
  const startsOn = (html: string) => [...html.matchAll(/<button[^>]*data-initial-focus=""[^>]*>([^<]*)</g)].map((match) => match[1]);

  assert.deepEqual(startsOn(dataDirs), ['Use these']);
  assert.match(dataDirs, /check that each one is a folder you expect before you continue/);
  assert.match(dataDirs, /\/Users\/o\/.claude<\/span><span class="kv-purpose">keel&#x27;s own logs and records<\/span>/);
  assert.equal((await import('../src/renderer/state/dataDirs.ts')).DATA_DIR_PURPOSE.KEEL_OVERLAY_DIR, "keel's owner overlay, including its registry of gated repos");

  const { DATA_DIR_PURPOSE, unsetDataDirText, KEEL_DEFAULT } = await import('../src/renderer/state/dataDirs.ts');
  assert.deepEqual(Object.keys(DATA_DIR_PURPOSE).sort(), [...DATA_DIR_NAMES].sort());
  assert.equal(unsetDataDirText('KEEL_DATA_DIR'), KEEL_DEFAULT);
  assert.equal(unsetDataDirText('KEEL_OVERLAY_DIR'), KEEL_DEFAULT);
  assert.equal(unsetDataDirText('KEEL_DATA_DIR', 'relative'), KEEL_DEFAULT);
  assert.equal(unsetDataDirText('CLAUDE_CONFIG_DIR'), 'not set: Claude Code uses ~/.claude');
  assert.equal(unsetDataDirText('CLAUDE_CONFIG_DIR', 'relative/dir'), 'not used: Claude Code uses ~/.claude');
  const dropped = renderToStaticMarkup(createElement(DataDirsSheet, { loginShell: { status: 'read', shell: '/bin/zsh' }, dataDirs: [{ name: 'CLAUDE_CONFIG_DIR', used: null, dropped: 'relative/dir' }], onUse: () => {}, onQuit: () => {} }));
  assert.match(dropped, /not used: Claude Code uses ~\/.claude/);
  assert.doesNotMatch(dropped, /not set/);
  const unset = renderToStaticMarkup(createElement(DataDirsSheet, { loginShell: { status: 'read', shell: '/bin/zsh' }, dataDirs: [{ name: 'CLAUDE_CONFIG_DIR', used: null, dropped: null }], onUse: () => {}, onQuit: () => {} }));
  assert.match(unset, /not set: Claude Code uses ~\/.claude/);
  assert.doesNotMatch(unset, /keel default/);

  const pluginDirs = renderToStaticMarkup(createElement(PluginDirsSheet, { file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins', onReview: () => {}, onClose: () => {} }));
  assert.deepEqual(startsOn(pluginDirs), []);
  assert.deepEqual([...pluginDirs.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]), ['Not now', 'Review in confirmation window…']);
});

test('the sheets that remove or stop something start on the button that does nothing', async () => {
  const { RemoveProjectSheet, CloseTabSheet, RemoveWorktreeSheet } = await importTsx<Record<string, FunctionComponent<Record<string, unknown>>>>('src/renderer/components/Sheets.tsx');
  const startsOn = (html: string) => [...html.matchAll(/<button[^>]*data-initial-focus=""[^>]*>([^<]*)</g)].map((match) => match[1]);
  const ignore = () => {};

  assert.deepEqual(startsOn(renderToStaticMarkup(createElement(RemoveProjectSheet!, { project: { id: 'p1', name: 'web-app', root: '/repo', problem: null, worktrees: [] }, runningSessions: [], archivedCount: 0, onRemove: ignore, onDone: ignore }))), ['Cancel']);
  assert.deepEqual(startsOn(renderToStaticMarkup(createElement(CloseTabSheet!, { session: { label: 'Chat 1' }, reason: 'working', onClose: ignore, onDone: ignore }))), ['Cancel']);
  const removeWorktree = renderToStaticMarkup(createElement(RemoveWorktreeSheet!, { api: { removalPlan: () => new Promise(ignore) }, worktree: { id: 'w2', path: '/repo-feat', branch: 'feat', head: null }, onDone: ignore }));
  assert.deepEqual(startsOn(removeWorktree), ['Close']);
});

test('the Remove project sheet says the archive marks of its worktrees are forgotten only when the project has an archived worktree', async () => {
  const { RemoveProjectSheet } = await importTsx<Record<string, FunctionComponent<Record<string, unknown>>>>('src/renderer/components/Sheets.tsx');
  const { projectRemovalText } = await import('../src/renderer/state/sheetText.ts');
  assert.equal(projectRemovalText(0), "It leaves binnacle's list only. The repository, its worktrees and files stay.");
  assert.equal(projectRemovalText(1), "It leaves binnacle's list only. The repository, its worktrees and files stay. Archive marks of its worktrees are forgotten.");
  const ignore = () => {};
  const project = { id: 'p1', name: 'web-app', root: '/repo', problem: null, worktrees: [] };
  const sheet = (archivedCount: number) => renderToStaticMarkup(createElement(RemoveProjectSheet!, { project, runningSessions: [], archivedCount, onRemove: ignore, onDone: ignore }));
  assert.doesNotMatch(sheet(0), /These sessions stop first/);
  const sheets = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.ok(sheets.includes('          <li key={session.id}>{stoppingSessionText(session.label, holds.get(session.id) ?? null)}</li>'));
  assert.ok(sheets.includes("    if (readHold === undefined || idList === '') return;\n    return readShellHolds(idList.split(' '), readHold, (sessionId, hold) => setHolds((known) => new Map(known).set(sessionId, hold)));\n  }, [idList, readHold]);\n"));
  assert.ok(sheets.includes('      <RemovalPlanText worktree={worktree} plan={plan} error={error} readHold={api.sessionHold} />'));
  assert.ok(sheets.includes('          {plan.runningSessions.length > 0 && <StoppingSessions sessions={plan.runningSessions} readHold={readHold} />}'));
  assert.ok(sheets.includes('      {runningSessions.length > 0 && <StoppingSessions sessions={runningSessions} readHold={readHold} />}'));
  assert.match(renderToStaticMarkup(createElement(RemoveProjectSheet!, { project, runningSessions: [{ id: 's1', label: 'Shell 1' }, { id: 's2', label: 'Chat 2' }], archivedCount: 0, onRemove: ignore, onDone: ignore })), /<div class="sheet-text">These sessions stop first:<ul class="stopping-sessions"><li>Shell 1<\/li><li>Chat 2<\/li><\/ul><\/div>/);
  assert.ok(sheet(2).includes('<p class="sheet-text">It leaves binnacle&#x27;s list only. The repository, its worktrees and files stay. Archive marks of its worktrees are forgotten.</p>'));
  assert.ok(sheet(0).includes('<p class="sheet-text">It leaves binnacle&#x27;s list only. The repository, its worktrees and files stay.</p>'));
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('            .map((session) => ({ id: session.id, label: session.label }))}\n          readHold={api.sessionHold}\n          archivedCount={archivedWorktreeCount(sheet.project, archivedPaths)}\n          onRemove={() => void removeProject(sheet.project, ownFolderIdBesideProject(projects, sheet.project.id))}\n'));
  assert.ok(app.includes('      await api.removeProject(project.id);\n      setSidebarFocusRequest(ownFolderBeside === null ? ADD_PROJECT_FOCUS : { worktreeId: ownFolderBeside, archived: false });\n'));
  assert.ok(app.includes("      {sheet?.kind === 'removeProject' && (\n        <RemoveProjectSheet\n          project={sheet.project}\n"));
});

test('the removal sheet of a worktree whose folder is gone says so, says the branch stays and offers the removal; a status it cannot read still only closes', async () => {
  const { RemovalPlanText } = await importTsx<Record<string, FunctionComponent<Record<string, unknown>>>>('src/renderer/components/Sheets.tsx');
  const worktree = { id: 'w2', path: '/repo-feat', branch: 'feat', head: null };
  const gone = renderToStaticMarkup(createElement(RemovalPlanText!, { worktree, plan: { ok: true, folderGone: true, changedFiles: 0, changedPaths: [], runningSessions: [{ id: 's1', label: 'Chat 1' }], ignored: null }, error: null }));
  assert.match(gone, /<p class="sheet-text">The folder is not there\. Removing drops git&#x27;s record of this worktree; the branch feat stays\.<\/p>/);
  assert.match(gone, /These sessions stop first:<ul class="stopping-sessions"><li>Chat 1<\/li><\/ul>/);
  assert.doesNotMatch(gone, /role="alert"/);
  const detached = renderToStaticMarkup(createElement(RemovalPlanText!, { worktree: { ...worktree, branch: null }, plan: { ok: true, folderGone: true, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: null }, error: null }));
  assert.match(detached, /The folder is not there\. Removing drops git&#x27;s record of this worktree\.<\/p>/);
  const present = renderToStaticMarkup(createElement(RemovalPlanText!, { worktree, plan: { ok: true, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: null }, error: null }));
  assert.doesNotMatch(present, /These sessions stop first/);
  assert.match(present, /The folder is removed; the branch feat stays\./);
  const unreadable = renderToStaticMarkup(createElement(RemovalPlanText!, { worktree, plan: { ok: false, error: 'Could not read the worktree status' }, error: null }));
  assert.match(unreadable, /<p class="inline-error" role="alert">Could not read the worktree status<\/p>/);

  const { RemovalActions } = await importTsx<Record<string, FunctionComponent<Record<string, unknown>>>>('src/renderer/components/Sheets.tsx');
  const buttons = (plan: unknown) => [...renderToStaticMarkup(createElement(RemovalActions!, { plan, error: null, busy: false, remove: async () => {}, onDone: () => {} })).matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]);
  assert.deepEqual(buttons({ ok: true, folderGone: true, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: null }), ['Cancel', 'Remove worktree']);
  assert.deepEqual(buttons({ ok: false, error: 'Could not read the worktree status' }), ['Close']);
});

test('the first project added, from the empty window whose Add project button then goes away, takes keyboard focus on its first listed row, in the sidebar or in the rail the narrow window draws; a later one leaves focus on the sidebar button', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("      const firstListedId = result.project.worktrees[0]?.id ?? null;\n      setSelectedWorktreeId(firstListedId);\n      if (projects.length === 0 && firstListedId !== null) setSidebarFocusRequest({ worktreeId: firstListedId, archived: false });\n    } else if (result.error === 'Cancelled') {\n"));
  assert.ok(app.includes('  }, [api, projects]);\n\n  const selectWorktree = useCallback(\n'));
  assert.doesNotMatch(app, /mode === 'compact'\) setSidebarFocusRequest/);
  assert.ok(app.includes('            archivedPaths={archivedPaths}\n            focusRequest={sidebarFocusRequest}\n            onFocused={clearSidebarFocusRequest}\n            {...holdSidebarFocus}\n            onSelectWorktree={selectWorktree}\n            onToggleProject={toggleProject}\n            onAddProject={() => void addProject()}\n            onOpenApprovals={() => setOverviewRequested(\'needs-you\')}\n          />\n        ) : (\n          <Sidebar\n'));
  assert.equal(app.split('            focusRequest={sidebarFocusRequest}\n            onFocused={clearSidebarFocusRequest}\n').length, 3);
});

test('the removal sheet lists git-ignored files with a box to tick, holds Remove worktree until it is ticked, and shows nothing of it when there are none or changed files block the removal', async () => {
  const { ignoredToConfirm } = (await import('../src/shared/worktreeFolder.ts')) as unknown as { ignoredToConfirm: (plan: unknown) => unknown };
  const sheets = await importTsx<{ IgnoredFilesConfirm: FunctionComponent<Record<string, unknown>>; RemovalActions: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const ignored = { count: 11, paths: ['.env', 'node_modules/', 'bad\nname/'], countCut: false, token: 'a'.repeat(64) };
  const plan = { ok: true, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [], ignored };
  const confirm = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(sheets.IgnoredFilesConfirm, { ignored, changed: false, accepted: false, busy: false, onAccept: () => {}, ...props }));
  assert.equal(confirm({}), '<div class="sheet-text ignored-files"><p>11 git-ignored files or folders are deleted with the worktree. Git keeps no copy.</p><ul class="mono changed-paths" aria-label="Git-ignored files"><li>.env</li><li>node_modules/</li><li>bad[U+000A]name/</li><li class="changed-paths-more">and 8 more</li></ul><label class="update-toggle"><input type="checkbox"/><span>Delete all of them too, including the ones not listed here</span></label></div>');
  assert.match(confirm({ ignored: { ...ignored, count: 3 } }), /<span>Delete these git-ignored files and folders too<\/span>/);
  assert.doesNotMatch(confirm({ changed: true, accepted: true }), /role="alert"/);
  assert.match(confirm({ changed: true, added: ['node_modules/'] }), /<li>\.env<\/li><li>node_modules\/<span class="changed-paths-new"> new<\/span><\/li><li>bad\[U\+000A\]name\/<\/li>/);
  assert.doesNotMatch(confirm({ changed: true }), /changed-paths-new/);
  const odd = { count: 2, paths: ['cache-\u202etxt.exe/', `cache-${'L'.repeat(150)}/`], countCut: false, token: 'a'.repeat(64) };
  assert.match(confirm({ ignored: odd }), new RegExp(`<li>cache-\\[U\\+202E\\]txt\\.exe/</li><li>cache-L{112}…/</li>`));
  assert.match(confirm({ accepted: true, busy: true }), /<input type="checkbox" disabled="" checked=""\/>/);
  assert.match(confirm({ changed: true }), /^<div class="sheet-text ignored-files"><p class="inline-error" role="alert">The git-ignored files changed\. Check the list\.<\/p><p>11 /);
  assert.equal(confirm({ ignored: { ...ignored, count: 3 } }).includes('changed-paths-more'), false);
  assert.match(confirm({ ignored: { ...ignored, count: 3 } }), /<li>bad\[U\+000A\]name\/<\/li><\/ul>/);
  assert.equal(ignoredToConfirm(plan), ignored);
  assert.equal(ignoredToConfirm({ ...plan, ignored: null }), null);
  assert.equal(ignoredToConfirm({ ...plan, changedFiles: 2 }), null);
  assert.equal(ignoredToConfirm(null), null);
  assert.equal(ignoredToConfirm({ ok: false, error: 'Unknown worktree' }), null);

  const actions = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(sheets.RemovalActions, { plan, error: null, busy: false, ignoredAccepted: false, remove: async () => {}, onDone: () => {}, ...props }));
  assert.match(actions({}), /^<div class="sheet-actions"><span class="sheet-actions-note">Tick the box to remove<\/span><button type="button" class="btn-ui"[^>]*>Cancel<\/button><button type="button" class="btn-ui danger" disabled="">Remove worktree<\/button><\/div>$/);
  assert.match(actions({ ignoredAccepted: true }), /^<div class="sheet-actions"><button type="button" class="btn-ui"[^>]*>Cancel<\/button><button type="button" class="btn-ui danger">Remove worktree<\/button><\/div>$/);
  assert.doesNotMatch(actions({ plan: { ...plan, ignored: null } }), /sheet-actions-note/);
  assert.doesNotMatch(actions({ plan: { ...plan, changedFiles: 2 } }), /sheet-actions-note/);
  assert.doesNotMatch(actions({ error: 'git worktree remove failed' }), /sheet-actions-note/);
  assert.match(actions({ plan: { ...plan, ignored: null } }), /<button type="button" class="btn-ui danger">Remove worktree<\/button>/);
  const source = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('  const ignored = error === null ? ignoredToConfirm(plan) : null;\n'));
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.ok(css.includes('dialog.sheet .inline-error {\n  margin: 8px 0 0;\n'));
  assert.ok(css.includes('dialog.sheet .ignored-files .inline-error {\n  margin: 0 0 10px;\n}\n'));
  assert.ok(css.includes('.ignored-files p {\n  margin: 0 0 6px;\n}\n'));
  assert.ok(source.includes('      {ignored !== null && <IgnoredFilesConfirm ignored={ignored} changed={ignoredChanged} added={addedIgnored} accepted={ignoredAccepted} busy={busy} onAccept={setIgnoredAccepted} />}\n      <RemovalActions plan={plan} error={error} busy={busy} ignoredAccepted={ignoredAccepted} remove={remove} onDone={onDone} />\n'));
});

test('while a worktree is being created or removed its sheet cannot be dismissed: Escape is held and Cancel is shown held and does nothing', async () => {
  const sheets = await importTsx<{ heldWhile: (busy: boolean, onDone: () => void) => Record<string, unknown>; submitHeldWhile: (busy: boolean, blocked: boolean) => Record<string, unknown>; RemovalActions: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const onDone = () => {};
  assert.deepEqual(sheets.heldWhile(false, onDone), { onClick: onDone });
  assert.deepEqual(sheets.heldWhile(true, onDone), { 'aria-disabled': true, onClick: undefined });
  assert.deepEqual(sheets.submitHeldWhile(true, false), { 'aria-disabled': true });
  assert.deepEqual(sheets.submitHeldWhile(false, true), { disabled: true });
  assert.deepEqual(sheets.submitHeldWhile(false, false), { disabled: false });
  const removable = { ok: true, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [], ignored: null };
  const actions = (busy: boolean) => renderToStaticMarkup(createElement(sheets.RemovalActions, { plan: removable, error: null, busy, ignoredAccepted: false, remove: async () => {}, onDone }));
  assert.match(actions(true), /<button type="button" class="btn-ui" autofocus="" data-initial-focus="" aria-disabled="true">Cancel<\/button><button type="button" class="btn-ui danger" disabled="">Removing…<\/button>/);
  assert.doesNotMatch(actions(false), /aria-disabled|disabled=""/);
  const source = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('    <Sheet title={`Remove worktree · ${name}`} onDismiss={onDone} dismissible={!busy}>\n'));
  assert.ok(source.includes('    <Sheet title={`New worktree · ${project.name}`} onDismiss={onDone} dismissible={!busy}>\n'));
  assert.ok(source.includes('          <button type="button" className="btn-ui" {...heldWhile(busy, onDone)}>\n            Cancel\n'));
  assert.ok(source.includes('          <button type="submit" className="btn-ui primary" {...submitHeldWhile(busy, blocked)}>\n'));
  assert.ok(source.includes('  const create = async () => {\n    if (busy || blocked) return;\n    focusedAtCreate.current = document.activeElement;\n    setBusy(true);\n'));
  assert.ok(source.includes("const NOT_FINISHED = { ok: false, error: 'binnacle could not finish this. Close the sheet and try again.' } as const;\n"));
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.ok(css.includes(".btn-ui:disabled,\n.btn-ui[aria-disabled='true'] {\n  color: var(--text-muted);\n  border-color: var(--border);\n}\n\n.btn-ui[aria-disabled='true'] {\n  pointer-events: none;\n}\n"));
});

test('the worktree to select after a create is the one on the new branch in that project, and none while it is not listed', async () => {
  const { worktreeOnBranch } = await import('../src/renderer/state/viewModel.ts');
  const main = { id: 'w1', path: '/repo', branch: 'main', head: null };
  const created = { id: 'w2', path: '/repo-fix-login', branch: 'fix-login', head: null };
  const projects = [
    { id: 'p1', name: 'web-app', root: '/repo', problem: null, worktrees: [main, created] },
    { id: 'p2', name: 'docs', root: '/docs', problem: null, worktrees: [{ id: 'w3', path: '/docs-fix-login', branch: 'fix-login', head: null }] },
  ];

  assert.equal(worktreeOnBranch(projects, 'p1', 'fix-login'), created);
  assert.equal(worktreeOnBranch(projects, 'p2', 'fix-login')?.id, 'w3');
  assert.equal(worktreeOnBranch(projects, 'p1', 'not-listed'), null);
  assert.equal(worktreeOnBranch(projects, 'gone', 'fix-login'), null);
});

test('a sheet is opened once, and the marked element is focused only after the dialog is open', async () => {
  const { showSheetOnce } = await importTsx<{ showSheetOnce: (dialog: Record<string, unknown>) => void }>('src/renderer/components/Sheet.tsx');
  const steps: string[] = [];
  const dialogWith = (marked: boolean) => {
    const dialog = {
      open: false,
      showModal: () => {
        dialog.open = true;
        steps.push('showModal');
      },
      querySelector: (selector: string) => {
        steps.push(`query ${selector} open=${String(dialog.open)}`);
        return marked ? { focus: () => steps.push('focus') } : null;
      },
    };
    return dialog;
  };

  const marked = dialogWith(true);
  showSheetOnce(marked);
  assert.deepEqual(steps, ['showModal', 'query [data-initial-focus] open=true', 'focus']);
  showSheetOnce(marked);
  assert.equal(steps.length, 3);

  steps.length = 0;
  showSheetOnce(dialogWith(false));

  const sheets = await importTsx<{ refusalBesidePlan: (plan: Record<string, unknown>, refusal: string) => string | null }>('src/renderer/components/Sheets.tsx');
  assert.equal(sheets.refusalBesidePlan({ ok: true, changedFiles: 1, changedPaths: ['late.txt'] }, 'Commit or discard the 1 uncommitted file first.'), null, 'the plan read again already says it and lists the file');
  assert.equal(sheets.refusalBesidePlan({ ok: true, changedFiles: 0, changedPaths: [] }, 'git refused'), 'git refused');
  assert.equal(sheets.refusalBesidePlan({ ok: false, error: 'Could not read the worktree status' }, 'git refused'), 'git refused');
  assert.equal(sheets.refusalBesidePlan({ ok: false, error: 'This worktree is locked.' }, 'This worktree is locked.'), null, 'the plan read again already shows the same words');
  assert.equal(sheets.refusalBesidePlan({ ok: false, error: 'Could not read the worktree status', changedFiles: 2 }, 'git refused'), 'git refused', 'a plan that could not be read shows no file count, so the refusal stays');
  const sheetsSource = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.ok(sheetsSource.includes("    const sheet = document.activeElement?.closest('dialog') ?? null;\n    setBusy(true);\n    if (sheet !== null) focusInitial(sheet);\n    const result = await api.removeWorktree(worktree.id, seenIgnoredToken(plan)).catch(() => NOT_FINISHED);\n    if (result.ok) {\n      setBusy(false);\n      onRemoved();\n      return;\n    }\n    const planNow = await api.removalPlan(worktree.id).catch(() => NOT_FINISHED);\n    setBusy(false);\n    setPlan(planNow);\n    setIgnoredAccepted(false);\n    const listChanged = 'ignoredChanged' in result && result.ignoredChanged === true;\n    setIgnoredChanged(listChanged);\n    setAddedIgnored(listChanged ? addedIgnoredPaths(plan, planNow) : []);\n    setError(listChanged ? null : refusalBesidePlan(planNow, result.error));\n"));
  const appSource = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(appSource.includes('    const ownFolderId = ownFolderIdOfProjectWith(projects, worktree.id);\n    if (worktree.id === selectedWorktreeId) setSelectedWorktreeId(ownFolderId);\n    if (ownFolderId !== null && ownFolderId !== worktree.id) setSidebarFocusRequest({ worktreeId: ownFolderId, archived: false });\n    setSheet(null);\n'));
  assert.ok(appSource.includes("      {sheet?.kind === 'removeWorktree' && <RemoveWorktreeSheet api={api} worktree={sheet.worktree} onRemoved={() => worktreeRemoved(sheet.worktree)} onDone={closeSheet} />}\n"));
  const { focusInitial } = await importTsx<{ focusInitial: (dialog: { querySelector: (selector: string) => unknown }) => void }>('src/renderer/components/Sheet.tsx');
  let focusedInitial = 0;
  focusInitial({ querySelector: (selector: string) => (selector === '[data-initial-focus]' ? { focus: () => void (focusedInitial += 1) } : null) });
  assert.equal(focusedInitial, 1);

  type FocusPage = { activeElement: unknown; body: unknown };
  const { closeSheetLeftOpen, announceReturnedFocus } = await importTsx<{ closeSheetLeftOpen: (dialog: { open: boolean; close: () => void }) => boolean; announceReturnedFocus: (page: FocusPage, afterCommit: (announce: () => void) => void) => void }>('src/renderer/components/Sheet.tsx');
  let closes = 0;
  assert.equal(closeSheetLeftOpen({ open: true, close: () => void (closes += 1) }), true);
  assert.equal(closes, 1, 'a sheet unmounted by its own button is closed, so the browser gives focus back to what opened it');
  assert.equal(closeSheetLeftOpen({ open: false, close: () => void (closes += 1) }), false);
  assert.equal(closes, 1, 'a sheet already closed by Escape is left alone');
  const sheetSource = readFileSync(new URL('../src/renderer/components/Sheet.tsx', import.meta.url), 'utf8');
  assert.ok(sheetSource.includes('  useLayoutEffect(() => {\n    const dialog = ref.current;\n    return () => {\n      unmounted.current = true;\n      if (dialog && closeSheetLeftOpen(dialog)) announceReturnedFocus(document, queueMicrotask);\n    };\n  }, []);\n'));

  const heard: string[] = [];
  const opener = { dispatchEvent: (event: Event) => heard.push(`${event.type} bubbles=${event.bubbles}`) };
  const body = {};
  const deferred: Array<() => void> = [];
  const later = (announce: () => void) => void deferred.push(announce);
  const page: FocusPage = { activeElement: opener, body };
  announceReturnedFocus(page, later);
  assert.deepEqual(heard, [], 'nothing is said while React is still committing');
  deferred.shift()?.();
  assert.deepEqual(heard, ['focusin bubbles=true'], 'React drops the focus event of a dialog closed during its commit, so the element that got focus back says it again');
  announceReturnedFocus(page, later);
  page.activeElement = body;
  deferred.shift()?.();
  assert.equal(heard.length, 1, 'focus that moved on in the meantime is not announced');
  announceReturnedFocus({ activeElement: body, body }, later);
  announceReturnedFocus({ activeElement: null, body }, later);
  assert.equal(deferred.length, 0, 'focus left on the page body has nothing to announce');
  assert.ok(sheetSource.includes('    const onClose = () => {\n      if (!unmounted.current) onDismiss();\n    };\n'));
  assert.deepEqual(steps, ['showModal', 'query [data-initial-focus] open=true']);
});

test('the window wires the first-use paths: the sheet effect opens through showSheetOnce, an unasked keel sheet is held until dismissed, a created worktree is selected, and a refusal reaches the confirmation sheets', async () => {
  const read = (file: string) => readFileSync(new URL(`../src/renderer/${file}`, import.meta.url), 'utf8');
  const sheet = read('components/Sheet.tsx');
  const app = read('App.tsx');
  const sessionArea = read('components/SessionArea.tsx');

  assert.match(sheet, /useEffect\(\(\) => \{\n    const dialog = ref\.current;\n    if \(!dialog\) return;\n    showSheetOnce\(dialog\);/);
  assert.match(app, /useEffect\(\(\) => \{\n    if \(keelSheetOpenedUnasked\) setKeelSheetRequested\(true\);\n  \}, \[keelSheetOpenedUnasked\]\);/);
  assert.match(app, /\(keelSheetRequested \|\| keelSheetOpenedUnasked\)\n      \? keelSetup/);
  assert.match(app, /onCreated=\{\(branch, firstMessage\) => \{\n            setSheet\(null\);\n            void selectCreatedWorktree\(sheet\.project\.id, branch, firstMessage\);/);
  assert.match(app, /const created = worktreeOnBranch\(latest\.projects, projectId, branch\);\n      if \(!created\) \{\n        if \(firstMessage\.trim\(\) !== ''\) setStartError\(selectedWorktreeNow\.current, failedStart\(worktreeNotListedError\(firstMessage\)\)\);\n        return;\n      \}\n      selectWorktree\(created\.id\);\n      if \(firstMessage\.trim\(\) === ''\) return setSidebarFocusRequest\(\{ worktreeId: created\.id, archived: false \}\);\n      const first = await startFirstChat\(api, created\.id, firstMessage\);/);
  assert.match(app, /pendingConfirmations=\{\{ pluginDirs: pendingPluginDirs, credentialHelper: pendingCredentialHelper \}\}\n            onOpenConfirmation=\{reopenConfirmSheets\}/);
  assert.match(sessionArea, /const nextStep = refusalNextStep\(session\.state\.refusal, props\.pendingConfirmations\);\n\s+return <RefusalPanel [^\n]*onOpenConfirmation=\{nextStep === 'confirm' \? props\.onOpenConfirmation : undefined\} onStartAgain=\{nextStep === 'start-again' && refusal === null \? \(\) => startAgain\(session\) : undefined\}/);
  assert.match(sessionArea, /props\.onStartAgain\(session\.id, session\.kind, spawnSize\(measured\)\);/);
  assert.match(app, /const startAgainAfterRefusal = useCallback\(\n    async \(sessionId: string, kind: SessionKind, size: TerminalSize\) => \{\n      await closeSession\(sessionId\);\n      await createSession\(kind, size\);/);
  assert.match(app, /onStartAgain=\{\(sessionId, kind, size\) => void startAgainAfterRefusal\(sessionId, kind, size\)\}/);
});

test('the branch name field shows the name rule only for a typed name that breaks it', async () => {
  const { BranchNameField } = await importTsx<{ BranchNameField: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const { BRANCH_NAME_RULE } = await import('../src/shared/refName.ts');
  const field = (value: string) => renderToStaticMarkup(createElement(BranchNameField, { value, onChange: () => {} }));
  const ruleShown = (html: string) => html.includes('<span class="inline-error">Use letters, digits,');

  assert.equal(ruleShown(field('Fix Login Bug!')), true);
  assert.match(field('Fix Login Bug!'), /<input[^>]*aria-invalid="true"/);
  assert.ok(field('refs/heads/x').includes(BRANCH_NAME_RULE.slice(-30).replaceAll('"', '&quot;')));

  for (const value of ['', '   ', 'fix-login', ' fix-login ']) {
    assert.equal(ruleShown(field(value)), false, value);
    assert.match(field(value), /<input[^>]*aria-invalid="false"/, value);
  }
});

test('the new worktree sheet takes the first message and offers Cancel while the base branches are fetched, with Create off', async () => {
  const { NewWorktreeSheet } = await importTsx<{ NewWorktreeSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const html = renderToStaticMarkup(
    createElement(NewWorktreeSheet, { firstMessageRefusal: () => null, api: { listBases: () => new Promise(() => {}) }, project: { id: 'p1', name: 'web-app', root: '/repo', problem: null, worktrees: [] }, onCreated: () => {}, onDone: () => {} }),
  );
  assert.match(html, /<span>Base branch<\/span><span class="field-note" role="status">Fetching branches…<\/span>/);
  assert.match(html, /<textarea[^>]*data-initial-focus=""/);
  assert.match(html, /<button type="button" class="btn-ui">Cancel<\/button><button type="submit" class="btn-ui primary" disabled="">Create<\/button>/);
  assert.doesNotMatch(html, /<select|included-files/);
});

test('the new worktree sheet lists the files .worktreeinclude copies with the count of those not shown, and shows a refusal as its one line', async () => {
  const { IncludedFilesNote } = await importTsx<{ IncludedFilesNote: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const note = (plan: unknown) => renderToStaticMarkup(createElement(IncludedFilesNote, { plan }));

  const copied = note({ kind: 'copy', count: 5, paths: ['.env', 'config/local.json'] });
  assert.match(copied, /<p>5 git-ignored files named in \.worktreeinclude are copied into the new worktree\.<\/p>/);
  assert.match(copied, /<ul[^>]*aria-label="Files copied into the new worktree"><li>\.env<\/li><li>config\/local\.json<\/li><li class="changed-paths-more">and 3 more<\/li><\/ul>/);
  assert.doesNotMatch(note({ kind: 'copy', count: 1, paths: ['.env'] }), /changed-paths-more/);
  assert.equal(note(null), '');
  assert.doesNotMatch(note({ kind: 'copy', count: 1, paths: ['a\u200bb.env'] }), /a\u200bb/);

  const refused = note({ kind: 'refused', reason: '.worktreeinclude names more than 500 git-ignored files. None is copied.' });
  assert.equal(refused, '<p class="sheet-text included-files">.worktreeinclude names more than 500 git-ignored files. None is copied.</p>');
});

test('the base branch field draws an invisible character in a name as its code point but keeps the raw name as the value sent, says how many branches it leaves out, and offers no select when none is left', async () => {
  const { BaseBranchField } = await importTsx<{ BaseBranchField: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const { notListedBasesText } = await import('../src/shared/refName.ts');
  const { NO_BASE_TEXT } = await import('../src/renderer/state/sheetText.ts');
  const field = (bases: Record<string, unknown>) => renderToStaticMarkup(createElement(BaseBranchField, { bases: { ok: true, source: 'remote', preferred: null, fetchFailed: null, notListed: 0, ...bases }, value: 'origin/main', onChange: () => {} }));

  const listed = field({ bases: ['origin/main', 'origin/\u3164x'] });
  assert.match(listed, /<option value="origin\/\u3164x">origin\/\[U\+3164\]x<\/option>/);
  assert.match(listed, /<option value="origin\/main" selected="">origin\/main<\/option>/);
  assert.doesNotMatch(listed, /field-note/);

  const someLeftOut = field({ bases: ['origin/main'], notListed: 3 });
  assert.ok(someLeftOut.includes(`<span class="field-note">${notListedBasesText(3, 'remote').replaceAll('"', '&quot;')}</span>`));

  assert.equal(NO_BASE_TEXT, 'No branch to start from. Create or rename a branch in the place named beside Base branch, so its name is one binnacle starts from; then open this sheet again.');
  assert.doesNotMatch(NO_BASE_TEXT, /remote/, 'true in a repository with no remote, where the list reads local branches');
  const noneLeft = field({ bases: [], notListed: 2 });
  assert.doesNotMatch(noneLeft, /<select/);
  assert.ok(noneLeft.includes(`<span class="inline-error">${NO_BASE_TEXT}</span>`));
  assert.ok(noneLeft.includes(notListedBasesText(2, 'remote').replaceAll('"', '&quot;')));

  const sheets = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.match(sheets, /<BaseBranchField bases=\{bases\} value=\{base\} onChange=\{setBase\} \/>/);
  assert.match(sheets, /\{\.\.\.submitHeldWhile\(busy, blocked\)\}/);
});

test('the folder preview is the folder the worktree will get, and a dash until the branch name is one git takes', async () => {
  const { worktreeFolderPreview } = await import('../src/shared/worktreeFolder.ts');
  assert.equal(worktreeFolderPreview('/Users/o/git/web-app', 'feat/login'), '/Users/o/git/web-app-feat-login');
  for (const name of ['', 'Fix Login Bug!', 'refs/heads/x']) assert.equal(worktreeFolderPreview('/repo', name), '—', name);
});

test('the new worktree sheet hands the trimmed branch name to onCreated on success, clears a stale error while typing and previews the folder from the trimmed name', async () => {
  const sheets = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(sheets, /const branchName = branch\.trim\(\);/);
  assert.match(sheets, /const branch = typedBranch \?\? newWorktreeBranchName\(firstMessage, openedAt, taken\);/);
  assert.match(sheets, /const editBranch = \(value: string\) => \{\n    setTypedBranch\(value\);\n    setError\(null\);\n  \};/);
  assert.match(sheets, /const result = await api\.createWorktree\(project\.id, base, branchName\)\.catch\(\(\) => NOT_FINISHED\);\n    setBusy\(false\);\n    if \(result\.ok\) onCreated\(branchName, firstMessage\);\n    else setError\(result\.error\);/);
  assert.match(sheets, /<BranchNameField value=\{branch\} onChange=\{editBranch\} \/>/);
  assert.match(sheets, /<code className="folder-preview">\{worktreeFolderPreview\(project\.root, branchName\)\}<\/code>/);
  assert.match(app, /const keelSheetOpenedUnasked = keelSheetOpensUnasked\(keelSetup\);/);
});

test('the new worktree sheet starts on the preferred base, and on the first listed one when none is preferred', async () => {
  const { startingBase } = await import('../src/renderer/state/sheetText.ts');
  const sheets = readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.equal(startingBase({ bases: ['origin/alpha', 'origin/main'], preferred: 'origin/main' }), 'origin/main');
  assert.equal(startingBase({ bases: ['origin/alpha', 'origin/main'], preferred: null }), 'origin/alpha');
  assert.equal(startingBase({ bases: [], preferred: null }), '');
  assert.match(sheets, /if \(listed\.ok\) setBase\(startingBase\(listed\)\);/);
});

test('a refused start reads the pending confirmations again and leaves a dismissed sheet closed; only the refusal button clears the dismissal', async () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const readPendingConfirmations = useCallback\(\(\) => \{\n    void api\.snapshot\(\)\.then\(setSnapshot\);\n  \}, \[api\]\);/);
  assert.match(app, /const reopenConfirmSheets = useCallback\(\(\) => \{\n    setPluginDirsDismissed\(null\);\n    setCredentialHelperDismissed\(null\);\n    readPendingConfirmations\(\);/);
  assert.equal(app.match(/phase === 'refused'\) readPendingConfirmations\(\);/g)?.length, 3);
  assert.doesNotMatch(app, /phase === 'refused'\) reopenConfirmSheets\(\)/);
});

test('the empty approval queue says what will be listed there, the memory chip says what it measures, and the git title says what is unverified', async () => {
  const { EMPTY_QUEUE_TEXT } = await import('../src/renderer/state/gateText.ts');
  const { TitleBar } = await importTsx<{ TitleBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/TitleBar.tsx');
  assert.equal(EMPTY_QUEUE_TEXT, 'Nothing needs your approval. A review that passed and waits for your approval is listed here.');
  const metrics = { totalMb: 476, budgetMb: 512, level: 'warning', app: [], agents: { kind: 'read', mb: 0, processes: [] } };
  const titleBar = renderToStaticMarkup(createElement(TitleBar, { isDevBuild: false, loginShell: null, dataDirs: [], dataDirChanges: [], metrics, auth: null, keelSetup: null, onOpenKeelSetup: () => {}, overview: null }));
  assert.match(titleBar, /<button[^>]*data-tip="Memory used by binnacle&#x27;s own processes\. Click for each one, and for what agent sessions use on top\."[^>]*>476 MB[^<]*<\/button>/);
});

test('the project row keeps Remove project apart from New worktree, and a listed path breaks at its own breaks before it breaks inside a word', async () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.project-row \.row-actions \{\n  flex-shrink: 0;\n  gap: 12px;\n  margin-left: auto;\n\}/);
  assert.match(css, /\.kv-v \{[^}]*word-break: normal;\n  overflow-wrap: anywhere;\n\}/);
});

test('the empty session area keeps the warning above the choices and the session cap below them', () => {
  const html = emptyState({ hasProjects: true, worktreeSelected: true, canCreate: false, pendingNote: 'Confirm settings' });
  assert.match(html, /session-start-text.*Confirm settings.*New Agent Terminal.*New Chat.*New Shell.*New Codex Chat.*<p class="placeholder-note">8\/8 running<\/p>/);
  assert.doesNotMatch(emptyState({ hasProjects: true, worktreeSelected: false }), /session-choice/);
});

test('the removal sheet names the changed files it stops on, and says how many more there are', async () => {
  const { unlistedChangedFilesText, REMOVAL_PATHS_SHOWN } = await import('../src/shared/worktreeFolder.ts');
  assert.equal(REMOVAL_PATHS_SHOWN, 5);
  assert.equal(unlistedChangedFilesText(5, 5), null);
  assert.equal(unlistedChangedFilesText(6, 5), 'and 1 more');
  assert.equal(unlistedChangedFilesText(12, 5), 'and 7 more');
  const { RemovalPlanText } = await importTsx<Record<string, FunctionComponent<Record<string, unknown>>>>('src/renderer/components/Sheets.tsx');
  const worktree = { id: 'w2', path: '/repo-feat', branch: 'feat', head: null };
  const stopped = (changedFiles: number, changedPaths: string[]) => renderToStaticMarkup(createElement(RemovalPlanText!, { worktree, plan: { ok: true, folderGone: false, changedFiles, changedPaths, runningSessions: [{ id: 's1', label: 'Chat 1' }], ignored: null }, error: null }));
  assert.ok(stopped(7, ['src/a  b.ts', 'bad\nname.ts', `${'d'.repeat(130)}/`]).endsWith(`<p class="inline-error" role="alert">Commit or discard the 7 uncommitted files first.</p><ul class="sheet-text mono changed-paths" aria-label="Changed files"><li>src/a  b.ts</li><li>bad[U+000A]name.ts</li><li>${'d'.repeat(118)}…/</li><li class="changed-paths-more">and 4 more</li></ul>`));
  assert.ok(stopped(1, ['only.ts']).endsWith('<p class="inline-error" role="alert">Commit or discard the 1 uncommitted file first.</p><ul class="sheet-text mono changed-paths" aria-label="Changed files"><li>only.ts</li></ul>'));
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.changed-paths li {\n  white-space: pre-wrap;\n}\n'));
  assert.ok(css.includes('.stopping-sessions {\n  margin: 2px 0 0;\n  padding: 0;\n  list-style: none;\n  color: var(--text-primary);\n  overflow-wrap: anywhere;\n}\n'));
  assert.ok(css.includes('.sheet-actions-note {\n  margin-right: auto;\n  align-self: center;\n  font-size: 12px;\n  color: var(--text-muted);\n}\n'));
});

test('a failed Add project says which folder on one line, and an already added project is selected only when it has a worktree to select', async () => {
  const { addProjectErrorText, alreadyAddedWorktreeId } = await import('../src/renderer/state/sheetText.ts');
  assert.equal(addProjectErrorText({ error: 'Not a git repository', detail: '/tmp/plain' }, false), 'Not a git repository: /tmp/plain');
  assert.equal(addProjectErrorText({ error: 'Already added', detail: '/repos/web-app' }, true), 'Already added: /repos/web-app. It is selected now.');
  assert.equal(addProjectErrorText({ error: 'Already added', detail: '/repos/web-app' }, false), 'Already added: /repos/web-app');
  assert.equal(addProjectErrorText({ error: 'Git failed' }, false), 'Git failed');
  assert.equal(addProjectErrorText({ error: BARE_REPOSITORY_ERROR }, false), 'This is a bare repository. binnacle needs a folder with checked-out files: add one of its worktree folders, or make one with git worktree add.');
  assert.equal(addProjectErrorText({ error: 'Not a git repository', detail: '/tmp/a\nGit failed\u202e' }, false), 'Not a git repository: /tmp/a Git failed');

  const listed = {
    id: 'p1',
    name: 'web-app',
    root: '/repos/web-app',
    problem: null,
    worktrees: [
      { id: 'w1', path: '/repos/web-app', branch: 'main', head: null },
      { id: 'w2', path: '/repos/web-app-feat', branch: 'feat', head: null },
    ],
  };
  const broken = { id: 'p2', name: 'gone', root: '/repos/gone', problem: 'Not a git repository', worktrees: [] };
  assert.equal(alreadyAddedWorktreeId([listed, broken], 'p1'), 'w1');
  assert.equal(alreadyAddedWorktreeId([listed, broken], 'p1', 'w2'), 'w2', 'the worktree whose folder was picked');
  assert.equal(alreadyAddedWorktreeId([listed, broken], 'p1', 'w9'), 'w1', 'a worktree the page does not list yet');
  assert.equal(alreadyAddedWorktreeId([listed, broken], 'p2', 'w2'), null, 'a worktree of another project is not selected');
  assert.equal(alreadyAddedWorktreeId([listed, broken], 'p2'), null);
  assert.equal(alreadyAddedWorktreeId([listed, broken], 'p9'), null);
  assert.equal(alreadyAddedWorktreeId([listed, broken], undefined), null);

  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /\(worktreeId: string\) => \{\n\s+setAddProjectError\(null\);\n\s+setSelectedWorktreeId\(worktreeId\);/);
  assert.match(app, /setAddProjectError\(null\);\n\s+setSelectedWorktreeId\(target\.worktreeId\);/);
  assert.match(app, /async \(project: ProjectView, ownFolderBeside: string \| null\) => \{\n\s+setAddProjectError\(null\);\n\s+setSheet\(null\);\n\s+setOwnCollapsedRoots/);
  assert.match(app, /const showSession = \(worktreeId: string, sessionId: string\) => \{\n\s+setAddProjectError\(null\);\n\s+setSelectedWorktreeId\(worktreeId\);/);
  assert.match(app, /else if \(action\.kind === 'session'\) showSessionForUse\(action\.worktreeId, action\.sessionId\);/);
  assert.match(app, /const existingWorktreeId = alreadyAddedWorktreeId\(projects, result\.projectId, result\.worktreeId\);\n\s+setAddProjectError\(addProjectErrorText\(result, existingWorktreeId !== null\)\);\n\s+if \(existingWorktreeId !== null\) setSelectedWorktreeId\(existingWorktreeId\);/);
});

test('main reads the chosen claude only after the confirmation key is in use, and hands it to the binary lookup', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(main, /const checked = appState\.useConfirmationKey\(await confirmationKey\);\n  log\('confirmations\.checked', \{ \.\.\.checked \}\);\n  const runtime = await prepareRuntime\(log, appState\.state\(\)\.chosenClaudePath\);/);
  assert.match(main, /const binaries = await resolveBinaries\(host\.home, isExecutable, chosenClaude\);/);
  assert.match(main, /return \{ host, binaries, chosenClaudeAtStart: chosenClaude, loginShell, spawnEnv \};/);
  assert.match(main, /properties: \['openFile', 'showHiddenFiles', 'noResolveAliases'\]/, 'an installed claude is a symlink to a file with another name, so the dialog must hand back the link');
});

test('the setup screen offers Check again beside Quit, says that binnacle does not look by itself, and says when claude is still missing', async () => {
  const { SetupScreen, CLAUDE_CHECK_TEXT } = await importTsx<{ SetupScreen: FunctionComponent<Record<string, unknown>>; CLAUDE_CHECK_TEXT: Record<string, string> }>('src/renderer/components/SetupScreen.tsx');
  const html = renderToStaticMarkup(createElement(SetupScreen, { missing: [{ name: 'claude', path: null, searched: ['/opt/homebrew/bin/claude'] }], claudeChoice: { saved: null, atStart: null }, onChooseClaude: async () => ({ status: 'cancelled' }), onClearClaudeChoice: () => {}, onCheckAgain: async () => false, onQuit: () => {} }));
  assert.match(html, /then press Check again\. binnacle does not look by itself while this screen is open\./);
  assert.match(html, /<p role="status"><\/p>/);
  assert.equal(CLAUDE_CHECK_TEXT.still_missing, 'claude is still not in any of these paths.');
  assert.deepEqual([...html.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]), ['Choose claude…', 'Check again', 'Quit binnacle']);
  assert.match(html, /If claude is installed somewhere else, choose the file\./);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /<SetupScreen missing=\{missing\} claudeChoice=\{snapshot!\.claudeChoice\} onChooseClaude=\{\(\) => api\.chooseClaude\(\)\} onClearClaudeChoice=\{\(\) => api\.clearClaudeChoice\(\)\} onCheckAgain=\{\(\) => api\.checkClaude\(\)\} onQuit=\{\(\) => api\.quit\(\)\} \/>/);
});

test('the palette opens the new worktree sheet for the named project', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /else if \(action\.kind === 'new-worktree'\) openNewWorktreeSheet\(action\.projectId\);/);
  assert.match(app, /const project = projects\.find\(\(candidate\) => candidate\.id === projectId\);\n\s+if \(project\) setSheet\(\{ kind: 'newWorktree', project \}\);/);
  assert.ok(app.includes("      {sheet?.kind === 'newWorktree' && <NewWorktreeSheet\n          key={sheet.project.id}\n          api={api}\n"), 'another project starts a fresh sheet, without the branch name and first message typed for the first');
});

test('the empty session area says beforehand that a waiting confirmation refuses a new session, with the way to the sheet', async () => {
  const { pendingConfirmationNote } = await import('../src/renderer/state/viewModel.ts');
  const pluginDirs = { file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins' };
  const credentialHelper = { file: '/Users/o/.claude/settings.json', key: 'apiKeyHelper' };
  assert.equal(pendingConfirmationNote({ pluginDirs: null, credentialHelper: null }), null);
  assert.equal(pendingConfirmationNote({ pluginDirs, credentialHelper: null }), 'A new Agent Terminal or Chat is refused until you confirm CLAUDE_CODE_PLUGIN_DIRS.');
  assert.equal(pendingConfirmationNote({ pluginDirs: null, credentialHelper }), 'A new Agent Terminal or Chat is refused until you confirm apiKeyHelper.');
  assert.equal(pendingConfirmationNote({ pluginDirs, credentialHelper }), 'A new Agent Terminal or Chat is refused until you confirm CLAUDE_CODE_PLUGIN_DIRS.');

  const render = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(SessionEmptyState, { hasProjects: true, worktreeSelected: true, canCreate: true, refusedReason: '', onCreate: () => {}, onAddProject: () => {}, ...props }));
  const waiting = render({ pendingNote: 'A new Agent Terminal or Chat is refused until you confirm CLAUDE_CODE_PLUGIN_DIRS.', onOpenConfirmation: () => {} });
  assert.match(waiting, /<p class="pending-note" role="status"><span>A new Agent Terminal or Chat is refused until you confirm CLAUDE_CODE_PLUGIN_DIRS\.<\/span> <button type="button" class="link-btn">Open the confirmation sheet<\/button><\/p>/);
  assert.doesNotMatch(render({ pendingNote: null, onOpenConfirmation: () => {} }), /pending-note/);
  assert.doesNotMatch(render({}), /pending-note/);

  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(area, /onCloseTab=\{\(\) => props\.onCloseSession\(session\.id\)\}/);
});

test('the plugin directories sheet says what the value does before it asks', () => {
  const html = renderToStaticMarkup(createElement(PluginDirsSheet, { file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins', onReview: () => {}, onClose: () => {} }));
  assert.match(html, /<p class="sheet-text">Claude Code loads each folder in this value as a plugin in every session\. Sessions stay refused until you confirm this value/);
});

test('the diff drawer draws no body and no size without a worktree, and takes its height only when files are listed', () => {
  const source = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');
  assert.match(source, /const bodyShown = open && worktreeId !== null;\n\s+const sized = bodyShown && !folderGone && drawerTakesHeight\(summary, listedFilesBefore\);/);
  assert.match(source, /setSummary\(read\);\n\s+setListedFilesBefore\(listsFiles\(read\)\);/);
  assert.match(source, /className=\{`diff-drawer \$\{bodyShown \? 'open' : 'collapsed'\}`\}\n\s+aria-label="Diff"\n\s+style=\{sized \? \{ height \} : undefined\}\n\s+onKeyDown=\{stepByKey\}\n[\s\S]+?\n    >\n\s+\{sized && \(/);
  assert.match(source, /aria-expanded=\{bodyShown\} disabled=\{worktreeId === null\}/);
  assert.match(source, /\{bodyShown && \(\n\s+<DiffBody/);
  const lines = readFileSync(new URL('../src/renderer/components/DiffFileLines.tsx', import.meta.url), 'utf8');
  assert.match(lines, /patchRows\(diff\.lines\)/);
  assert.match(lines, /diffLimitText\(\{ \.\.\.diff, lines: patch\.rows\.map\(\(row\) => row\.text\), totalLines: diff\.totalLines - patch\.hidden \}\)/);
});

test('the diff drawer takes its height while files are listed, and keeps what it had while the next summary is read', async () => {
  const { drawerTakesHeight } = await importTsx<{ drawerTakesHeight: (summary: unknown, listedFilesBefore: boolean) => boolean }>('src/renderer/components/DiffDrawer.tsx');
  const file = { path: 'a', added: 1, deleted: 0, binary: false, change: 'modified' };
  assert.equal(drawerTakesHeight({ kind: 'read', base: 'refs/heads/main', added: 1, deleted: 0, files: [file] }, false), true);
  assert.equal(drawerTakesHeight({ kind: 'read', base: 'refs/heads/main', added: 0, deleted: 0, files: [] }, true), false);
  assert.equal(drawerTakesHeight({ kind: 'failed', base: null, error: 'x' }, true), false);
  assert.equal(drawerTakesHeight(null, true), true);
  assert.equal(drawerTakesHeight(null, false), false);
});

test('the confirmation sheet of a settings command says what that command is for, and a refused project or local setting is called a command setting', async () => {
  const sheet = (settingKey: string) =>
    renderToStaticMarkup(createElement(CredentialHelperSheet, { file: '/Users/o/.claude/settings.json', settingKey, digestPrefix: '9f2c41aa07b3', onReview: () => {}, onClose: () => {} }));
  const wrapper = sheet('processWrapper');
  assert.ok(wrapper.includes('Confirm processWrapper'));
  assert.ok(wrapper.includes('Claude puts this command in front of the background processes it starts. Sessions stay refused until you confirm it.'));
  assert.ok(wrapper.includes('9f2c41aa07b3…'));
  assert.ok(sheet('customHeadersHelper').includes('Claude runs this command for HTTP headers it adds to its requests. Sessions stay refused'));
  assert.ok(sheet('apiKeyHelper').includes('Claude runs this command for credentials. Sessions stay refused'));
  const { settingsFindingText } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(
    settingsFindingText({ kind: 'credential_helper_forbidden', file: '/wt/.claude/settings.json', key: 'processWrapper' }),
    'processWrapper in /wt/.claude/settings.json: a setting that makes claude run a command, allowed only in user settings',
  );
});

test('each start button describes the mode it starts, while disabled buttons announce the refusal instead', () => {
  const start = { hasProjects: true, worktreeSelected: true };
  const html = emptyState(start);
  const choices = [...html.matchAll(/<button [^>]*aria-describedby="([^"]+)"[^>]*>([^<]+)/g)];
  assert.deepEqual(choices.map(match => match[2]), ['New Agent Terminal', 'New Chat', 'New Shell', 'New Codex Chat']);
  const descriptions = choices.map(match => html.split('id="' + match[1] + '">')[1]?.split('<')[0]);
  assert.deepEqual(descriptions, [
    'Run Claude Code as in Terminal.app. Delivery cannot show its plan or agents.',
    'Review permission requests and blocked calls as cards. See plans and agents in Delivery.',
    'Run your own commands in this worktree. keel does not check what you type here.',
    'Ask Codex to review code. Read-only mode requested, without web search or MCP servers; your other Codex settings apply. A file change inside this worktree can be allowed once on its card. So can a command, where the keel hook for Codex is installed and checks it first; a repository keel gates needs that hook for both. Any other request can only be denied. Binnacle cannot verify these limits.',
  ]);
  assert.doesNotMatch(emptyState({ ...start, canCreate: false }), /aria-describedby/);
});

test('at the session cap the four start buttons are disabled, their descriptions stay beside them, and the reason is shown once under them', () => {
  const html = emptyState({ hasProjects: true, worktreeSelected: true, canCreate: false });
  assert.equal([...html.matchAll(/<button type="button" class="btn-ui" disabled=""/g)].length, 4);
  assert.deepEqual(
    [...html.matchAll(/<p id="session-note-[a-z]+">([^<]*)<\/p>/g)].map((match) => match[1]),
    [
      'Run Claude Code as in Terminal.app. Delivery cannot show its plan or agents.',
      'Review permission requests and blocked calls as cards. See plans and agents in Delivery.',
      'Run your own commands in this worktree. keel does not check what you type here.',
      'Ask Codex to review code. Read-only mode requested, without web search or MCP servers; your other Codex settings apply. A file change inside this worktree can be allowed once on its card. So can a command, where the keel hook for Codex is installed and checks it first; a repository keel gates needs that hook for both. Any other request can only be denied. Binnacle cannot verify these limits.',
    ],
  );
  assert.equal(html.split('>8/8 running<').length - 1, 1);
  assert.match(html, /<p class="placeholder-note">8\/8 running<\/p><\/div>$/);
});
