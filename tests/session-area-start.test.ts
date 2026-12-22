import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProjectView } from '../src/shared/ipc.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { SessionEmptyState } = await importTsx<{ SessionEmptyState: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/SessionEmptyState.tsx');
const { SessionTabBar } = await importTsx<{ SessionTabBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/SessionTabBar.tsx');
const { NewSessionMenu } = await importTsx<{ NewSessionMenu: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/NewSessionMenu.tsx');
const { GatePanel } = await importTsx<{ GatePanel: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/GatePanel.tsx');
const { DeliveryPanel } = await importTsx<{ DeliveryPanel: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/DeliveryPanel.tsx');
const { ArtifactsView } = await importTsx<{ ArtifactsView: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/ArtifactsPanel.tsx');
const { ProgressNotesView } = await importTsx<{ ProgressNotesView: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/ProgressPanel.tsx');
const { capReachedText, capRefusal: refusalAtCap, failedStart, goneFolderOf, newSessionRefusal, shortcutRefusalNote, shownStartError, withoutStaleCapRefusal, withoutStaleCapRefusals, withStartError } = await import('../src/renderer/state/viewModel.ts');
const { focusAfterTabsChanged } = await import('../src/renderer/state/tabFocus.ts');

const ignore = () => {};
const PENDING = 'A new Agent Terminal or Chat is refused until you confirm CLAUDE_CODE_PLUGIN_DIRS.';
const TAB = { id: 's1', worktreeId: 'w2', kind: 'terminal', label: 'Agent terminal 1', state: { phase: 'working' } };
const GONE_PATH = '/Users/owner/git/web-app-feat';

const tabBar = (props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(SessionTabBar, { tabs: [], activeSessionId: null, worktreeSelected: true, folderGone: false, refusedReason: null, pendingNote: null, createError: null, menuCloseSignal: 0, onCreate: ignore, onSelectSession: ignore, onCloseSession: ignore, onOpenWorktree: ignore, onDismissError: ignore, ...props }));
const emptyState = (props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(SessionEmptyState, { hasProjects: true, worktreeSelected: true, canCreate: true, refusedReason: '', onCreate: ignore, onAddProject: ignore, ...props }));

test('worktree actions come after the start buttons, so a short session strip keeps the buttons in view', () => {
  const html = emptyState({ tasks: createElement('section', { className: 'work-actions' }), canCreate: false, refusedReason: '8/8 running' });
  assert.ok(html.indexOf('session-start-text') < html.indexOf('empty-actions'));
  assert.ok(html.indexOf('8/8 running</p>') < html.indexOf('work-actions'));
});

test('the empty state, and the New session menu list Agent Terminal first, then Chat, then Shell, then Codex Chat', () => {
  const empty = emptyState({});
  assert.deepEqual([...empty.matchAll(/<button type="button" class="btn-ui"[^>]*>([^<]*)<kbd/g)].map((match) => match[1]), ['New Agent Terminal', 'New Chat', 'New Shell', 'New Codex Chat']);
  const menu = renderToStaticMarkup(createElement(NewSessionMenu, { allowed: true, refusedReason: '', pendingNote: null, onCreate: ignore, closeSignal: 0 }));
  assert.deepEqual([...menu.matchAll(/<span class="menu-item-label">([^<]*)<\/span>/g)].map((match) => match[1]), ['New Agent Terminal', 'New Chat', 'New Shell', 'New Codex Chat']);
});

test('with no tab open the tab bar draws no + and no cap tag; with a tab open it draws both', () => {
  const none = tabBar({ refusedReason: '8/8 running' });
  assert.doesNotMatch(none, /new-tab-btn/);
  assert.doesNotMatch(none, /cap-tag/);
  const open = tabBar({ tabs: [TAB], activeSessionId: 's1', refusedReason: '8/8 running' });
  assert.match(open, /<button type="button" class="new-tab-btn" disabled="" data-tip="8\/8 running" aria-description="8\/8 running"/);
  assert.match(open, /<span class="cap-tag">8\/8 running<\/span>/);
});

test('the New session menu carries the pending-confirmation warning outside its items and points the menu at it', () => {
  const html = tabBar({ tabs: [TAB], activeSessionId: 's1', pendingNote: PENDING });
  assert.match(html, /<p id="([^"]+)" class="menu-note">A new Agent Terminal or Chat is refused until you confirm CLAUDE_CODE_PLUGIN_DIRS\.<\/p><div class="new-session-items" role="menu" aria-label="New session" aria-describedby="\1">/);
  const quiet = tabBar({ tabs: [TAB], activeSessionId: 's1' });
  assert.doesNotMatch(quiet, /menu-note|aria-describedby/);
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(area, /const pendingNote = pendingConfirmationNote\(props\.pendingConfirmations\);/);
  assert.match(area, /refusedReason=\{refusal\}\n\s+pendingNote=\{pendingNote\}/);
  assert.match(area, /<SessionEmptyState [^\n]*pendingNote=\{pendingNote\}/);
});

test('one refusal decides the +, the empty-state buttons and the shortcuts: a gone folder first, then the session cap', () => {
  assert.equal(newSessionRefusal(2, 8, false), null);
  assert.equal(newSessionRefusal(8, 8, false), '8/8 running');
  assert.equal(newSessionRefusal(2, 8, true), 'The folder is not there');
  assert.equal(newSessionRefusal(8, 8, true), 'The folder is not there');
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(area, /<ChatView [^\n]*resumeRefusal=\{refusal\}/);
  assert.match(area, /const refusal = newSessionRefusal\(running, props\.sessionCap, props\.goneFolder !== null\);/);
  assert.match(area, /if \(!worktreeSelected\) return;\n\s+if \(refusal === null\) \{\n\s+create\(kind\);\n\s+return;\n\s+\}\n\s+const note = shortcutRefusalNote\(running, props\.sessionCap, props\.goneFolder !== null\);\n\s+if \(note !== null\) props\.onStartRefused\(note\);/);
  assert.match(area, /<SessionEmptyState [^\n]*canCreate=\{refusal === null\} refusedReason=\{refusal \?\? ''\}/);
});

test('a start command at the session cap says why through the session error line, with the cap taken from the one cap value', () => {
  assert.equal(capReachedText(8), '8 sessions are running, the most binnacle starts. Close a tab to start another.');
  assert.equal(capReachedText(5), '5 sessions are running, the most binnacle starts. Close a tab to start another.');
  assert.equal(shortcutRefusalNote(8, 8, false), capReachedText(8));
  assert.equal(shortcutRefusalNote(9, 8, false), capReachedText(8));
  assert.equal(shortcutRefusalNote(7, 8, false), null);
  assert.equal(shortcutRefusalNote(8, 8, true), null);
  const html = tabBar({ tabs: [TAB], activeSessionId: 's1', refusedReason: '8/8 running', createError: capReachedText(8) });
  assert.match(html, /<div class="session-error"><p class="inline-error" role="alert">8 sessions are running, the most binnacle starts\. Close a tab to start another\.<\/p><button type="button" class="icon-btn" aria-label="Dismiss error"/);
  assert.match(html, /<span class="cap-tag">8\/8 running<\/span>/);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /sessionCap=\{snapshot\?\.sessionCap \?\? 0\}/);
  assert.match(app, /onStartRefused=\{\(note\) => setStartError\(selectedWorktreeId, \{ kind: 'cap', text: note \}\)\}/);
});

test('the cap refusal line goes once a tab closes and a start is possible again, while any other start error stays', () => {
  const capRefusal = { kind: 'cap', text: capReachedText(8) } as const;
  assert.equal(shownStartError(capRefusal, 8, 8), capReachedText(8));
  assert.equal(shownStartError(capRefusal, 7, 8), null);
  assert.equal(shownStartError(failedStart('Worktree folder is gone'), 7, 8), 'Worktree folder is gone');
  assert.equal(shownStartError(failedStart('Worktree folder is gone'), 8, 8), 'Worktree folder is gone');
  assert.equal(shownStartError(failedStart(null), 8, 8), null);
  assert.equal(shownStartError(null, 8, 8), null);
  assert.equal(withoutStaleCapRefusal(capRefusal, 8, 8), capRefusal);
  assert.equal(withoutStaleCapRefusal(capRefusal, 7, 8), null, 'a refusal dropped below the cap does not come back when a past chat or a restored tab brings the count to the cap again');
  const failed = failedStart('Worktree folder is gone');
  assert.equal(withoutStaleCapRefusal(failed, 7, 8), failed);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /createError=\{shownStartError\(startErrors\.get\(selectedWorktreeId\) \?\? null, runningSessions, sessionCap\)\}/);
  assert.match(app, /const sessionCap = snapshot\?\.sessionCap \?\? 0;\n  useEffect\(\(\) => setStartErrors\(\(current\) => withoutStaleCapRefusals\(current, runningSessions, sessionCap\)\), \[runningSessions, sessionCap\]\);/);
  assert.match(app, /const runningSessions = sessions\.filter\(\(session\) => isLiveSession\(session\.state\)\)\.length;/);
  assert.match(app, /if \(!result\.ok\) \{\n      setStartError\(selectedWorktreeId, failedStart\(result\.error\)\);\n      return result\.error;\n    \}\n    setStartError\(selectedWorktreeId, null\);/);
  assert.match(app, /const first = await startFirstChat\(api, created\.id, firstMessage\);\n      setStartError\(created\.id, failedStart\(first\.error\)\);/);
  assert.match(app, /const result = await api\.resumeSession\(sessionId, size\.cols, size\.rows\);\n      setStartError\(selectedWorktreeId, failedStart\(result\.ok \? null : result\.error\)\);/);
  assert.match(app, /async \(sessionId: string, size: TerminalSize\) => \{\n      const refusedAtCap = capRefusal\(runningSessions, sessionCap\);\n      if \(refusedAtCap !== null\) \{\n        setStartError\(selectedWorktreeId, refusedAtCap\);\n        return;\n      \}\n      const result = await api\.resumeSession/);
  assert.match(app, /\[api, selectedWorktreeId, showStartedTab, setStartError, readPendingConfirmations, runningSessions, sessionCap\],/);
  assert.match(app, /const refusedAtCap = capRefusal\(runningSessions, sessionCap\);\n    if \(refusedAtCap !== null\) \{\n      setStartError\(selectedWorktreeId, refusedAtCap\);\n      return refusedAtCap\.text;\n    \}\n    const result = await startSessionOfKind\(api, selectedWorktreeId, kind, size\);/);
  assert.match(app, /showStartedTab\(selectedWorktreeId, result\.session\.id, true\);\n    return isLiveSession\(result\.session\.state\) \? null : [^\n]*\n  \}, \[api, selectedWorktreeId, showStartedTab, setStartError, readPendingConfirmations, runningSessions, sessionCap\]\);/);
  assert.deepEqual(refusalAtCap(8, 8), { kind: 'cap', text: '8 sessions are running, the most binnacle starts. Close a tab to start another.' });
  assert.equal(refusalAtCap(7, 8), null);
  assert.equal(shownStartError(refusalAtCap(8, 8), 7, 8), null);
  assert.match(app, /const result = await api\.openWorktree\(selectedWorktreeId, opener\);\n      setStartError\(selectedWorktreeId, failedStart\(result\.ok \? null : result\.error\)\);/);
});

test('each worktree keeps its own start error, and a stale cap refusal leaves the others alone', () => {
  const capRefusal = { kind: 'cap', text: capReachedText(8) } as const;
  const failed = failedStart('claude not found');
  const both = withStartError(withStartError(new Map(), 'w1', failed), 'w2', capRefusal);
  assert.deepEqual([...both.keys()], ['w1', 'w2']);
  assert.equal(withoutStaleCapRefusals(both, 8, 8), both);
  assert.deepEqual([...withoutStaleCapRefusals(both, 7, 8)], [['w1', failed]]);
  assert.deepEqual([...withStartError(both, 'w1', null).keys()], ['w2']);
  assert.equal(withStartError(both, 'w3', null), both);
});

test('when the last tab closes, focus goes to the empty state\'s opening line, which starts nothing on Enter, and not to a button that starts a session', () => {
  assert.equal(focusAfterTabsChanged({ ids: ['s1'], selectedId: 's1' }, { ids: [], selectedId: 's1' }, 'lost'), 'empty-state');
  const focus = readFileSync(new URL('../src/renderer/state/tabFocus.ts', import.meta.url), 'utf8');
  assert.match(focus, /SESSION_START_FOCUS_SELECTOR = '\.empty-state \.session-start-text'/);
  assert.doesNotMatch(focus, /btn-ui/);
  assert.match(emptyState({}), /<div class="empty-state session-start"><h2 class="session-start-text" tabindex="-1">Start a session<\/h2>/);
  assert.match(emptyState({}), /<div class="empty-actions"><div class="session-choice"><button type="button" class="btn-ui"/);
});

test('a gone folder is read from the selected worktree: removable only when listed and not the project folder', () => {
  const project: ProjectView = {
    id: 'p1',
    name: 'web-app',
    root: '/repo',
    problem: null,
    worktrees: [
      { id: 'w1', path: '/repo', branch: 'main', head: null, folderGone: true },
      { id: 'w2', path: GONE_PATH, branch: 'feat', head: null, folderGone: true },
      { id: 'w3', path: '/repo-moved', branch: 'moved', head: null, folderGone: true, unlisted: true },
      { id: 'w4', path: '/repo-here', branch: 'here', head: null },
    ],
  };
  assert.deepEqual(goneFolderOf([project], 'w2'), { path: GONE_PATH, removable: true });
  assert.deepEqual(goneFolderOf([project], 'w1'), { path: '/repo', removable: false });
  assert.deepEqual(goneFolderOf([project], 'w3'), { path: '/repo-moved', removable: false });
  assert.equal(goneFolderOf([project], 'w4'), null);
  assert.equal(goneFolderOf([project], null), null);
});

test('a worktree whose folder is gone shows one statement, its path once and Remove worktree… in place of the start buttons', () => {
  const html = emptyState({ goneFolder: { path: GONE_PATH, removable: true }, onRemoveWorktree: ignore });
  assert.equal(
    html,
    `<div class="empty-state"><p class="folder-gone-text" tabindex="-1">This worktree&#x27;s folder is not there. It was deleted or moved outside binnacle, so no session can start in it.</p><p class="folder-gone-path">${GONE_PATH}</p><div class="empty-actions"><button type="button" class="btn-ui">Remove worktree…</button></div></div>`,
  );
  const fixed = emptyState({ goneFolder: { path: '/repo', removable: false }, onRemoveWorktree: ignore });
  assert.doesNotMatch(fixed, /Remove worktree|New Agent Terminal|New Chat/);

  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(area, /\{props\.goneFolder !== null && tabs\.length > 0 && \(\n\s+<div className="placeholder-note session-worktree-note folder-gone-note" role="status">\n\s+<FolderGoneStatement goneFolder=\{props\.goneFolder\}/);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const goneFolder = goneFolderOf\(projects, selectedWorktreeId\);/);
  assert.match(app, /goneFolder=\{goneFolder\}\n\s+onRemoveWorktree=\{\(\) => \{\n\s+if \(selectedWorktree\) setSheet\(\{ kind: 'removeWorktree', worktree: selectedWorktree \}\);/);
});

test('an ended tab in a worktree whose folder is gone offers no Resume, since no session can start there', async () => {
  const { resumeOffered } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(resumeOffered(true, false), true);
  assert.equal(resumeOffered(true, true), false);
  assert.equal(resumeOffered(undefined, false), false);
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.equal(area.match(/resumable=\{resumeOffered\(session\.resumable, props\.goneFolder !== null\)\}/g)?.length, 1);
  assert.equal(area.match(/resumeLabel=\{terminalResumeLabel\(session, props\.goneFolder !== null\)\}/g)?.length, 1);
  assert.doesNotMatch(area, /resumable=\{session\.resumable === true\}/);
});

test('an ended Shell offers Start shell again, an agent terminal with a saved conversation offers Resume session, and neither is offered where the folder is gone', async () => {
  const { terminalResumeLabel } = await import('../src/renderer/state/viewModel.ts');
  const ended = { phase: 'ended', exitCode: 0 } as const;
  assert.equal(terminalResumeLabel({ kind: 'shell', state: ended }, false), 'Start shell again');
  assert.equal(terminalResumeLabel({ kind: 'shell', state: ended }, true), null);
  assert.equal(terminalResumeLabel({ kind: 'shell', state: { phase: 'open' } }, false), null);
  assert.equal(terminalResumeLabel({ kind: 'shell', state: { phase: 'error', message: 'x' }, resumable: true }, false), null);
  assert.equal(terminalResumeLabel({ kind: 'terminal', state: ended, resumable: true }, false), 'Resume session');
  assert.equal(terminalResumeLabel({ kind: 'terminal', state: ended, resumable: true }, true), null);
  assert.equal(terminalResumeLabel({ kind: 'terminal', state: ended }, false), null);
  const view = readFileSync(new URL('../src/renderer/terminal/TerminalView.tsx', import.meta.url), 'utf8');
  assert.match(view, /\{state\.phase === 'ended' && \(\n\s+<div className="terminal-footer">\n\s+<span>Session ended \(exit \{state\.exitCode\}\)<\/span>\n\s+\{resumeLabel !== null && \(/, 'the button is drawn only in an ended session’s footer');
  assert.match(view, /\{resumeLabel !== null && \(\n\s+<button type="button" className="btn-ui" onClick=\{onResume\}>\n\s+\{resumeLabel\}/);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /await api\.resumeSession\(sessionId, size\.cols, size\.rows\);[\s\S]{0,700}showStartedTab\(result\.session\.worktreeId, result\.session\.id, true\);/, 'the button leaves the page when the session starts, so focus goes into the session');
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(area, /const resume = \(session: SessionView\) => \{\n    const measured = !isTranscriptKind\(session\.kind\) && measureRef\.current/);
});

test('when the last tab closes in a worktree whose folder is gone, focus lands on the statement, not on Remove worktree…', async () => {
  const { emptyStateFocusTarget, SESSION_START_FOCUS_SELECTOR, FOLDER_GONE_FOCUS_SELECTOR } = await import('../src/renderer/state/tabFocus.ts');
  const html = emptyState({ goneFolder: { path: GONE_PATH, removable: true }, onRemoveWorktree: ignore });
  assert.match(html, /<div class="empty-state"><p class="folder-gone-text" tabindex="-1">/);
  const found = (present: string[]) => ({ querySelector: (selector: string) => (present.includes(selector) ? ({ selector } as unknown as HTMLElement) : null) });
  assert.deepEqual(emptyStateFocusTarget(found([FOLDER_GONE_FOCUS_SELECTOR, SESSION_START_FOCUS_SELECTOR])), { selector: FOLDER_GONE_FOCUS_SELECTOR });
  assert.deepEqual(emptyStateFocusTarget(found([SESSION_START_FOCUS_SELECTOR])), { selector: SESSION_START_FOCUS_SELECTOR });
  assert.equal(emptyStateFocusTarget(found(['.empty-actions .btn-ui:not(:disabled)'])), null);
  assert.equal(FOLDER_GONE_FOCUS_SELECTOR, '.empty-state .folder-gone-text');
  assert.equal(emptyStateFocusTarget(null), null);
  const bar = readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.match(bar, /else if \(target === 'empty-state'\) emptyStateFocusTarget\(barRef\.current\?\.parentElement\)\?\.focus\(\);/);
});

test('compact worktree actions retain their name, tooltip, visible label and distinct icon in menu order', () => {
  const actions = (editor: string) => {
    const html = tabBar({ editor });
    return [...html.matchAll(/<button type="button" class="worktree-action" aria-label="([^"]+)" data-tip="\1"><svg aria-hidden="true"[^>]*><path d="([^"]+)"[^>]*><\/path><\/svg><span>\1<\/span><\/button>/g)];
  };
  const labels = ['Past chats', 'Open in Terminal', 'Show in Finder'];
  assert.deepEqual(actions('none').map(match => match[1]), labels);
  const withEditor = actions('vscode');
  assert.deepEqual(withEditor.map(match => match[1]), [...labels, 'Open in Visual Studio Code']);
  assert.equal(new Set(withEditor.map(match => match[2])).size, 4);
  assert.equal(actions('xcode').at(-1)?.[1], 'Open in Xcode');
  assert.doesNotMatch(tabBar({ worktreeSelected: false, editor: 'xcode' }), /worktree-openers|Open in|Show in Finder|Past chats/);
});

test('a missing folder leaves history available and explains each disabled opener', () => {
  const gone = tabBar({ editor: 'vscode', folderGone: true, refusedReason: 'The folder is not there' });
  assert.match(gone, /aria-label="Past chats" data-tip="Past chats">/);
  const disabled = [...gone.matchAll(/class="worktree-action" aria-label="([^"]+)" disabled="" data-tip="The folder is not there" aria-description="The folder is not there"/g)];
  assert.deepEqual(disabled.map(match => match[1]), ['Open in Terminal', 'Show in Finder', 'Open in Visual Studio Code']);
  assert.doesNotMatch(tabBar({}), /class="worktree-action"[^>]*disabled/);
});

test('the gate, delivery, artifacts and progress panels of a gone folder say so in one short line, with no keel or git text', () => {
  const keelLine = 'exit 2: keel: /Users/owner/git/web-app-feat is not in a git repository';
  const view = { worktreeId: 'w2', git: { kind: 'unknown', detail: 'The folder is not there' }, checking: false, checkedAt: null, check: { kind: 'unknown', detail: keelLine }, show: { kind: 'not_read' }, score: null, denies: { kind: 'read', rows: [] }, registryChanges: [] };
  const gate = renderToStaticMarkup(createElement(GatePanel, { worktreeName: 'feat', folderGone: true, view, openSessions: [], onJumpToSession: ignore }));
  const delivery = renderToStaticMarkup(createElement(DeliveryPanel, { worktreeId: 'w2', worktreeName: 'feat', folderGone: true, view, sessions: [], needing: [], activeSessionId: null, deliveries: {}, queue: [], onJumpToSession: ignore, onOpenApproval: ignore }));
  const artifacts = renderToStaticMarkup(createElement(ArtifactsView, { worktreeId: 'w2', worktreeName: 'feat', folderGone: true, list: { kind: 'failed', error: 'The folder is not there' }, filter: '', onFilter: ignore, openName: null, content: null, now: new Date(), focusName: null, focusBack: false, onOpen: ignore, onBack: ignore, onRefresh: ignore, onFocused: ignore, onBackFocused: ignore }));
  const progress = renderToStaticMarkup(createElement(ProgressNotesView, { worktreeId: 'w2', worktreeName: 'feat', folderGone: true, list: { kind: 'read', notes: [], file: '/Users/owner/Library/Application Support/binnacle/progress/1b6091c5a4974e8c.md' }, now: new Date(), text: '', adding: false, refusal: null, onText: ignore, onAdd: ignore }));
  for (const html of [gate, delivery, artifacts, progress]) {
    assert.equal(html.match(/<div class="placeholder-note">The folder is not there<\/div>/g)?.length, 1);
    assert.doesNotMatch(html, /keel:|is not in a git repository|could not be listed|\/Users\/owner/);
  }
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.equal(app.match(/folderGone=\{goneFolder !== null\}/g)?.length, 6);
});

test('the New Shell menu item and a shell tab say that keel does not check what is typed there; the other kinds carry no such line', () => {
  const menu = renderToStaticMarkup(createElement(NewSessionMenu, { allowed: true, refusedReason: '', pendingNote: null, onCreate: ignore, closeSignal: 0 }));
  assert.deepEqual([...menu.matchAll(/role="menuitem" aria-label="([^"]*)"[^>]*aria-description="([^"]*)"/g)].map((match) => [match[1], match[2]]), [['New Shell', 'Your shell: keel does not check what is typed here']]);
  const shellTab = tabBar({ tabs: [{ ...TAB, kind: 'shell', label: 'Shell 1', state: { phase: 'open' } }], activeSessionId: 's1' });
  assert.match(shellTab, /<span class="tab-kind tab-kind-shell" data-tip="Your shell: keel does not check what is typed here" aria-hidden="true">\$<\/span>/);
  assert.match(tabBar({ tabs: [TAB], activeSessionId: 's1' }), /<span class="tab-kind tab-kind-terminal" aria-hidden="true">/);
});
