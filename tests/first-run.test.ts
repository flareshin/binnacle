import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTsx } from './helpers/renderTsx.ts';

const { SessionEmptyState } = await importTsx<{ SessionEmptyState: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/SessionEmptyState.tsx');
const { PluginDirsSheet } = await importTsx<{ PluginDirsSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');

const emptyState = (props: { hasProjects: boolean; worktreeSelected: boolean; canCreate?: boolean }) =>
  renderToStaticMarkup(createElement(SessionEmptyState, { canCreate: true, refusedReason: '8/8 running', onCreate: () => {}, onAddProject: () => {}, ...props }));

test('with no project the centre says what a project is and offers the one next step; later empty states stay one line', () => {
  const welcome = emptyState({ hasProjects: false, worktreeSelected: false });
  assert.match(welcome, /<h2[^>]*>Add a project<\/h2>/);
  assert.match(welcome, /Pick a git repository on this Mac\./);
  assert.deepEqual([...welcome.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]), ['Add project…']);

  assert.equal(emptyState({ hasProjects: true, worktreeSelected: false }), '<div class="empty-state">Select a worktree</div>');
});

test('a worktree with no session offers New Chat and New Agent Terminal as buttons with their menu shortcuts', () => {
  const html = emptyState({ hasProjects: true, worktreeSelected: true });
  assert.match(html, /<p>Open Agent Terminal or Chat<\/p>/);
  const buttons = [...html.matchAll(/<button type="button" class="btn-ui"([^>]*)>([^<]*)<kbd class="shortcut-hint" aria-hidden="true">([^<]*)<\/kbd><\/button>/g)].map((match) => [match[2], match[3], /aria-keyshortcuts="([^"]*)"/.exec(match[1]!)?.[1]]);
  assert.deepEqual(buttons, [
    ['New Chat', '⇧⌘T', 'Meta+Shift+T'],
    ['New Agent Terminal', '⌘T', 'Meta+T'],
  ]);
  assert.doesNotMatch(html, /disabled/);
});

test('at the session cap both empty-state buttons are disabled and the reason is shown under them', () => {
  const html = emptyState({ hasProjects: true, worktreeSelected: true, canCreate: false });
  assert.equal([...html.matchAll(/<button type="button" class="btn-ui" disabled="" data-tip="8\/8 running" aria-description="8\/8 running"/g)].length, 2);
  assert.match(html, /<p class="placeholder-note">8\/8 running<\/p>/);
});

test('the empty-state buttons call the same create handler as the New session menu, with the kind, and ask for focus in the new session', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(source, /<SessionTabBar\n(?:\s+[^\n]*\n)*?\s+refusedReason=\{gate\.allowed \? null : gate\.reason\}\n(?:\s+[^\n]*\n)*?\s+onCreate=\{create\}\n/);
  const tabBar = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.match(tabBar, /<NewSessionMenu allowed=\{refusedReason === null\} refusedReason=\{refusedReason \?\? ''\} onCreate=\{onCreate\}/);
  assert.match(source, /<SessionEmptyState [^\n]*canCreate=\{gate\.allowed\} refusedReason=\{refusedReason\} onCreate=\{\(kind\) => create\(kind, FOCUS_CREATED\)\}/);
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

test('the new-session menu and its button share one name, and both items are disabled with the reason on the button when no session may start', async () => {
  const { NewSessionMenu } = await importTsx<{ NewSessionMenu: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/NewSessionMenu.tsx');
  const menu = (allowed: boolean) => renderToStaticMarkup(createElement(NewSessionMenu, { allowed, refusedReason: 'session cap reached', onCreate: () => {}, closeSignal: 0 }));
  assert.match(menu(true), /<div[^>]*role="menu"[^>]*aria-label="New session"/);
  assert.match(menu(true), /<button[^>]*class="new-tab-btn"[^>]*data-tip="New session"[^>]*aria-label="New session"/);
  assert.deepEqual([...menu(true).matchAll(/role="menuitem" aria-label="([^"]*)"/g)].map((match) => match[1]), ['New Agent Terminal', 'New Chat']);
  assert.deepEqual([...menu(true).matchAll(/aria-keyshortcuts="([^"]*)" tabindex="-1"/g)].map((match) => match[1]), ['Meta+T', 'Meta+Shift+T']);
  assert.deepEqual([...menu(true).matchAll(/<kbd class="shortcut-hint" aria-hidden="true">([^<]*)<\/kbd>/g)].map((match) => match[1]), ['⌘T', '⇧⌘T']);
  assert.match(menu(true), /<button[^>]*class="new-tab-btn"[^>]*aria-haspopup="menu"/);
  assert.match(menu(false), /class="new-tab-btn" disabled="" data-tip="session cap reached" aria-description="session cap reached"/);
  assert.equal([...menu(false).matchAll(/role="menuitem"[^>]*disabled=""/g)].length, 2);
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
});

test('the data directories sheet starts on Use these and says what to check; the plugin directories sheet marks no button, so it starts on Not now', async () => {
  const { DataDirsSheet } = await importTsx<{ DataDirsSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const dataDirs = renderToStaticMarkup(createElement(DataDirsSheet, { loginShell: { status: 'read', shell: '/bin/zsh' }, dataDirs: [{ name: 'KEEL_DATA_DIR', used: '/Users/o/.claude', dropped: null }], onUse: () => {}, onQuit: () => {} }));
  const startsOn = (html: string) => [...html.matchAll(/<button[^>]*data-initial-focus=""[^>]*>([^<]*)</g)].map((match) => match[1]);

  assert.deepEqual(startsOn(dataDirs), ['Use these']);
  assert.match(dataDirs, /check that each one is a folder you expect before you continue/);

  const pluginDirs = renderToStaticMarkup(createElement(PluginDirsSheet, { file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins', onReview: () => {}, onClose: () => {} }));
  assert.deepEqual(startsOn(pluginDirs), []);
  assert.deepEqual([...pluginDirs.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]), ['Not now', 'Review in confirmation window…']);
});

test('the sheets that remove or stop something start on the button that does nothing', async () => {
  const { RemoveProjectSheet, CloseTabSheet, RemoveWorktreeSheet } = await importTsx<Record<string, FunctionComponent<Record<string, unknown>>>>('src/renderer/components/Sheets.tsx');
  const startsOn = (html: string) => [...html.matchAll(/<button[^>]*data-initial-focus=""[^>]*>([^<]*)</g)].map((match) => match[1]);
  const ignore = () => {};

  assert.deepEqual(startsOn(renderToStaticMarkup(createElement(RemoveProjectSheet!, { project: { id: 'p1', name: 'web-app', root: '/repo', problem: null, worktrees: [] }, runningSessions: [], onRemove: ignore, onDone: ignore }))), ['Cancel']);
  assert.deepEqual(startsOn(renderToStaticMarkup(createElement(CloseTabSheet!, { session: { label: 'Chat 1' }, warning: 'working', onClose: ignore, onDone: ignore }))), ['Cancel']);
  const removeWorktree = renderToStaticMarkup(createElement(RemoveWorktreeSheet!, { api: { removalPlan: () => new Promise(ignore) }, worktree: { id: 'w2', path: '/repo-feat', branch: 'feat', head: null }, onDone: ignore }));
  assert.deepEqual(startsOn(removeWorktree), ['Close']);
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
  assert.deepEqual(steps, ['showModal', 'query [data-initial-focus] open=true']);
});

test('the window wires the first-use paths: the sheet effect opens through showSheetOnce, an unasked keel sheet is held until dismissed, a created worktree is selected, and a refusal reaches the confirmation sheets', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (file: string) => readFileSync(new URL(`../src/renderer/${file}`, import.meta.url), 'utf8');
  const sheet = read('components/Sheet.tsx');
  const app = read('App.tsx');
  const sessionArea = read('components/SessionArea.tsx');

  assert.match(sheet, /useEffect\(\(\) => \{\n    const dialog = ref\.current;\n    if \(!dialog\) return;\n    showSheetOnce\(dialog\);/);
  assert.match(app, /useEffect\(\(\) => \{\n    if \(keelSheetOpenedUnasked\) setKeelSheetRequested\(true\);\n  \}, \[keelSheetOpenedUnasked\]\);/);
  assert.match(app, /\(keelSheetRequested \|\| keelSheetOpenedUnasked\)\n      \? keelSetup/);
  assert.match(app, /onCreated=\{\(branch\) => \{\n            setSheet\(null\);\n            void selectCreatedWorktree\(sheet\.project\.id, branch\);/);
  assert.match(app, /const created = worktreeOnBranch\(latest\.projects, projectId, branch\);\n      if \(created\) selectWorktree\(created\.id\);/);
  assert.match(app, /pendingConfirmations=\{\{ pluginDirs: pendingPluginDirs, credentialHelper: pendingCredentialHelper \}\}\n            onOpenConfirmation=\{reopenConfirmSheets\}/);
  assert.match(sessionArea, /const awaitsConfirmation = refusalAwaitsConfirmation\(session\.state\.refusal, props\.pendingConfirmations\);\n\s+return <RefusalPanel [^\n]*onOpenConfirmation=\{awaitsConfirmation \? props\.onOpenConfirmation : undefined\}/);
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

test('the new worktree sheet shows only the fetching line until the base branches arrive', async () => {
  const { NewWorktreeSheet } = await importTsx<{ NewWorktreeSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const html = renderToStaticMarkup(
    createElement(NewWorktreeSheet, { api: { listBases: () => new Promise(() => {}) }, project: { id: 'p1', name: 'web-app', root: '/repo', problem: null, worktrees: [] }, onCreated: () => {}, onDone: () => {} }),
  );
  assert.match(html, /Fetching branches…/);
  assert.doesNotMatch(html, /<form|<button/);
});

test('the folder preview is the folder the worktree will get, and a dash until the branch name is one git takes', async () => {
  const { worktreeFolderPreview } = await import('../src/shared/worktreeFolder.ts');
  assert.equal(worktreeFolderPreview('/Users/o/git/web-app', 'feat/login'), '/Users/o/git/web-app-feat-login');
  for (const name of ['', 'Fix Login Bug!', 'refs/heads/x']) assert.equal(worktreeFolderPreview('/repo', name), '—', name);
});

test('the new worktree sheet hands the trimmed branch name to onCreated on success, clears a stale error while typing and previews the folder from the trimmed name', async () => {
  const sheets = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(sheets, /const branchName = branch\.trim\(\);/);
  assert.match(sheets, /const editBranch = \(value: string\) => \{\n    setBranch\(value\);\n    setError\(null\);\n  \};/);
  assert.match(sheets, /const result = await api\.createWorktree\(project\.id, base, branchName\);\n    setBusy\(false\);\n    if \(result\.ok\) onCreated\(branchName\);\n    else setError\(result\.error\);/);
  assert.match(sheets, /<BranchNameField value=\{branch\} onChange=\{editBranch\} \/>/);
  assert.match(sheets, /<code className="folder-preview">\{worktreeFolderPreview\(project\.root, branchName\)\}<\/code>/);
  assert.match(app, /const keelSheetOpenedUnasked = keelSheetOpensUnasked\(keelSetup\);/);
});

test('the new worktree sheet starts on the preferred base, and on the first listed one when none is preferred', async () => {
  const { startingBase } = await import('../src/renderer/state/sheetText.ts');
  const sheets = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/Sheets.tsx', import.meta.url), 'utf8');
  assert.equal(startingBase({ bases: ['origin/alpha', 'origin/main'], preferred: 'origin/main' }), 'origin/main');
  assert.equal(startingBase({ bases: ['origin/alpha', 'origin/main'], preferred: null }), 'origin/alpha');
  assert.equal(startingBase({ bases: [], preferred: null }), '');
  assert.match(sheets, /if \(listed\.ok\) setBase\(startingBase\(listed\)\);/);
});

test('a refused start reads the pending confirmations again and leaves a dismissed sheet closed; only the refusal button clears the dismissal', async () => {
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const readPendingConfirmations = useCallback\(\(\) => \{\n    void api\.snapshot\(\)\.then\(setSnapshot\);\n  \}, \[api\]\);/);
  assert.match(app, /const reopenConfirmSheets = useCallback\(\(\) => \{\n    setPluginDirsDismissed\(null\);\n    setCredentialHelperDismissed\(null\);\n    readPendingConfirmations\(\);/);
  assert.equal(app.match(/phase === 'refused'\) readPendingConfirmations\(\);/g)?.length, 2);
  assert.doesNotMatch(app, /phase === 'refused'\) reopenConfirmSheets\(\)/);
});

test('the empty approval queue says what will be listed there, the memory chip says what it measures, and the git title says what is unverified', async () => {
  const { EMPTY_QUEUE_TEXT } = await import('../src/renderer/state/gateText.ts');
  const { TitleBar } = await importTsx<{ TitleBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/TitleBar.tsx');
  assert.equal(EMPTY_QUEUE_TEXT, 'Nothing needs your approval. A review that passed and waits for your signature is listed here.');
  const metrics = { totalMb: 476, budgetMb: 4096, level: 'normal', app: [], agents: { kind: 'read', mb: 0, processes: [] } };
  const titleBar = renderToStaticMarkup(createElement(TitleBar, { isDevBuild: false, loginShell: null, dataDirs: [], dataDirChanges: [], metrics, auth: null, keelSetup: null, onOpenKeelSetup: () => {} }));
  assert.match(titleBar, /<button[^>]*data-tip="Memory used by binnacle and its sessions\. Click for each process\."[^>]*>476 MB<\/button>/);
});

test('the project row keeps Remove project apart from New worktree, and a listed path breaks at its own breaks before it breaks inside a word', async () => {
  const css = (await import('node:fs')).readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.project-row \.row-actions \{\n  gap: 12px;\n\}/);
  assert.match(css, /\.kv-v \{[^}]*word-break: normal;\n  overflow-wrap: anywhere;\n\}/);
});
