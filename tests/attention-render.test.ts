import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProjectView, SessionView } from '../src/shared/ipc.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { SessionTabBar } = await importTsx<{ SessionTabBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/SessionTabBar.tsx');
const { Sidebar } = await importTsx<{ Sidebar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sidebar.tsx');
const { SidebarRail } = await importTsx<{ SidebarRail: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Rails.tsx');

const PROJECTS: ProjectView[] = [
  { id: 'p1', name: 'web-app', root: '/repos/web-app', problem: null, worktrees: [{ id: 'w1', path: '/repos/web-app', branch: 'main', head: null }, { id: 'w2', path: '/repos/web-app-feat', branch: 'feat', head: null }] },
  { id: 'p2', name: 'api', root: '/repos/api', problem: null, worktrees: [{ id: 'w3', path: '/repos/api', branch: 'main', head: null }] },
];
const FINISHED: SessionView = { id: 's1', worktreeId: 'w2', kind: 'chat', label: 's1', state: { phase: 'waiting', estimated: false } };
const ignore = () => {};

test('an unseen tab draws the diamond beside its state mark and says unseen in its name; a seen tab does not', () => {
  const props = { tabs: [FINISHED], activeSessionId: null, worktreeSelected: true, folderGone: false, refusedReason: null, pendingNote: null, createError: null, menuCloseSignal: 0, onCreate: ignore, onSelectSession: ignore, onCloseSession: ignore, onOpenWorktree: ignore, onDismissError: ignore };
  const unseen = renderToStaticMarkup(createElement(SessionTabBar, { ...props, unseen: new Set(['s1']) }));
  assert.match(unseen, /aria-label="s1, waiting for input, unseen"/);
  assert.match(unseen, /<span class="tab-mark" data-tip="waiting for input" aria-hidden="true">●<\/span><span class="unseen-mark" data-tip="unseen" aria-hidden="true">◆<\/span>/);
  const seen = renderToStaticMarkup(createElement(SessionTabBar, { ...props, unseen: new Set() }));
  assert.match(seen, /aria-label="s1, waiting for input"/);
  assert.doesNotMatch(seen, /◆|, unseen/);
});

function sidebar(collapsedRoots: string[], unseen: ReadonlySet<string>): string {
  return renderToStaticMarkup(
    createElement(Sidebar, { projects: PROJECTS, sessions: [FINISHED], unseen, worktreeTitles: {}, selectedWorktreeId: 'w3', collapsedRoots, addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
}

test('the worktree row and a collapsed project row carry the diamond and say unseen in words', () => {
  const expanded = sidebar([], new Set(['s1']));
  assert.match(expanded, /aria-label="feat, waiting for your input, has an unseen session, /);
  assert.match(expanded, /<span class="act-mark act-waiting" data-tip="waiting for your input" aria-hidden="true">●<\/span><span class="unseen-mark" data-tip="has an unseen session" aria-hidden="true">◆<\/span>/);
  const collapsed = sidebar(['/repos/web-app'], new Set(['s1']));
  assert.match(collapsed, /aria-label="web-app, a worktree in this project waits for your input, a worktree in this project has an unseen session"/);
  assert.match(collapsed, /<span class="unseen-mark" data-tip="a worktree in this project has an unseen session" aria-hidden="true">◆<\/span>/);
  assert.doesNotMatch(sidebar([], new Set()), /◆|unseen session/);
});

test('the 56 px rail draws the diamond on the worktree and on a collapsed project, named in words', () => {
  const rail = (collapsedRoots: string[]) => renderToStaticMarkup(createElement(SidebarRail, { projects: PROJECTS, sessions: [FINISHED], unseen: new Set(['s1']), gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w3', collapsedRoots, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore }));
  assert.match(rail([]), /aria-label="feat, waiting for your input, has an unseen session, [^"]*"[^>]*><span class="row-marks"><span class="act-mark act-waiting" aria-hidden="true">●<\/span><span class="unseen-mark" data-tip="has an unseen session" aria-hidden="true">◆<\/span><\/span>/);
  assert.match(rail(['/repos/web-app']), /aria-label="web-app, a worktree in this project waits for your input, a worktree in this project has an unseen session"[^>]*>.*<span class="unseen-mark"/);
});

const layoutOf = (html: string) => [...html.matchAll(/<(\w+)(?:[^>]*? class="([^"]*)")?[^>]*>/g)].map((match) => `${match[1]}.${match[2] ?? ''}`);

test('the unseen mark changes no row height: every tab, worktree row, collapsed project row and rail row draws the same boxes seen and unseen, the slot kept empty when seen', () => {
  const tabProps = { tabs: [FINISHED], activeSessionId: null, worktreeSelected: true, folderGone: false, refusedReason: null, pendingNote: null, createError: null, menuCloseSignal: 0, onCreate: ignore, onSelectSession: ignore, onCloseSession: ignore, onOpenWorktree: ignore, onDismissError: ignore };
  const tabs = (unseen: ReadonlySet<string>) => renderToStaticMarkup(createElement(SessionTabBar, { ...tabProps, unseen }));
  const rail = (collapsedRoots: string[], unseen: ReadonlySet<string>) => renderToStaticMarkup(createElement(SidebarRail, { projects: PROJECTS, sessions: [FINISHED], unseen, gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w3', collapsedRoots, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore }));
  const views = [
    (unseen: ReadonlySet<string>) => tabs(unseen),
    (unseen: ReadonlySet<string>) => sidebar([], unseen),
    (unseen: ReadonlySet<string>) => sidebar(['/repos/web-app'], unseen),
    (unseen: ReadonlySet<string>) => rail([], unseen),
    (unseen: ReadonlySet<string>) => rail(['/repos/web-app'], unseen),
  ];
  for (const view of views) {
    const seen = view(new Set());
    assert.deepEqual(layoutOf(seen), layoutOf(view(new Set(['s1']))));
    assert.match(seen, /<span class="row-marks"><span class="[^"]*"[^>]*>[^<]*<\/span><span class="unseen-mark" aria-hidden="true"><\/span><\/span>/);
    assert.doesNotMatch(seen, /◆|, unseen|unseen session/);
  }
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.row-marks \{\n  flex-shrink: 0;\n  display: inline-flex;\n  flex-wrap: nowrap;\n  align-items: center;\n  gap: 2px;\n  height: 1lh;\n  font-size: 11px;\n  line-height: 1;\n\}/, 'the marks share one line of fixed height that never wraps');
  assert.match(css, /\n\.unseen-mark \{\n  width: 12px;\n  flex-shrink: 0;/, 'the empty slot is as wide as the diamond');
  assert.match(css, /\n\.wt-name \{[^}]*flex: 1 1 0;[^}]*min-width: 0;[^}]*overflow: hidden;[^}]*-webkit-line-clamp: 2;[^}]*overflow-wrap: anywhere;/, 'a long branch can take two lines while the marks keep their own space');
});

test('the unseen mark is a sky diamond drawn only by its own class', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.unseen-mark \{[^}]*color: var\(--sky\);[^}]*\}/);
  const viewModel = readFileSync(new URL('../src/renderer/state/viewModel.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(viewModel, /◆/);
});

test('the window feeds session states, window focus and the selected tab into the unseen state, and runs the shortcut and the palette from the same list', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const onScreenSessionId = sessionOnScreen\(activeSessionId, windowFocused\);/);
  assert.match(app, /api\.onSessionState\(\(sessionId, state\) => \{\n[^\n]*\n {6}notePhase\(sessionId, state\);/);
  assert.match(app, /if \(onScreenSessionId !== null\) noteUnseen\(\{ kind: 'viewed', sessionId: onScreenSessionId \}\);/);
  assert.match(app, /if \(onScreenSessionId !== null\) setNoticeBanners\(\(current\) => withoutViewedNotices\(current, onScreenSessionId\)\);/);
  assert.match(app, /const showBanner = useEffectEvent\(\(notice: Notice\) => setNoticeBanners\(\(shown\) => bannersWith\(shown, notice, onScreenSessionId\)\)\);/);
  assert.match(app, /const stopBanner = api\.onNoticeBanner\(showBanner\);/);
  assert.match(app, /editor=\{preferences\.editor\}\n\s+onOpenWorktree=/);
  assert.match(readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8'), /editor=\{props\.editor\}\n\s+onOpenWorktree=\{props\.onOpenWorktree\}/);
  assert.match(app, /className="global-banner notice-banner" key=\{noticeKey\(notice\)\}/);
  assert.doesNotMatch(app, /MAX_NOTICE_BANNERS|key=\{notice\.text\}/);
  assert.match(app, /window\.addEventListener\('focus', onFocus\);\n {4}window\.addEventListener\('blur', onBlur\);/);
  assert.match(app, /command === 'next-session-needing-you'\) \{\n {6}const next = nextSessionNeedingYou\(needingYou, activeSessionId\);\n {6}if \(next === null\) setNothingNeedsYouShown\(true\);\n {6}else showSessionForUse\(next\.session\.worktreeId, next\.session\.id\);/);
  assert.match(app, /needingYou=\{needingYouEntries\(projects, needingYou, \{ \.\.\.openOverlays, modalDialog: false \}\)\}/);
  assert.match(app, /\{nothingNeedsYouShown && \(\n {10}<div className="global-banner notice-banner">\n {12}<span>\{NO_SESSION_NEEDS_YOU_TEXT\}<\/span>/);
  assert.equal(app.match(/unseen=\{unseen\.ids\}/g)?.length, 3);
  assert.match(app, /setSessions\(latest\.sessions\);\n {8}noteUnseen\(\{ kind: 'listed', sessions: latest\.sessions \}\);/);
  assert.match(app, /useEffect\(\(\) => setNothingNeedsYouShown\(false\), \[selectedWorktreeId, activeSessionId\]\);/);
});

test('main tells the waiting notice whether the session waits for a decision: an agent terminal by its state, a chat by the items the window shows', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(main, /const awaitsDecision = asksInTerminal\(state\) \|\| sessions\.chatItems\(sessionId\)\.some\(isAwaitingOwner\);\n {8}const notice = waitingNotices\.onState\(\{[^}]*awaitsDecision,/);
});

test('main sends a waiting notice for a session that is not the selected tab of the focused window, to the window while it is focused, and sounds only when the chime rule says so', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(main, /const windowFocused = currentWindow\(\)\?\.isFocused\(\) \?\? false;\n {8}const onScreen = sessionIsOnScreen\(sessionId, appState\.state\(\)\.selection\?\.sessionId \?\? null, windowFocused\);/);
  assert.match(main, /waitingNotices\.onState\(\{[^}]*onScreen, windowFocused, ownerTyped: sessions\.ownerTypedInto\(sessionId\), now: [^}]*\}\);\n {8}if \(notice === null\) return;\n {8}void noticeCenter\.sendWhereTheOwnerLooks\(notice, windowFocused\);\n {8}if \(chimesInApp\(\{ windowFocused, state, noticeSound: appState\.state\(\)\.preferences\.noticeSound \}\)\) shell\.beep\(\);/);
});

test('the rail marks Add project, each project toggle and each worktree row with the key a focus request names', () => {
  const rail = renderToStaticMarkup(createElement(SidebarRail, { projects: PROJECTS, sessions: [], gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w3', collapsedRoots: [], focusRequest: null, onFocused: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore }));
  assert.match(rail, /<button type="button" class="icon-btn" data-focus-key="add-project"/);
  assert.match(rail, /class="rail-row selected" data-focus-key="worktree:w3"/);
  for (const project of PROJECTS) assert.ok(rail.includes(`data-focus-key="project-toggle:${project.id}"`));
});

test('the sidebar exposes the command palette and its keyboard shortcut', () => {
  assert.match(sidebar([], new Set()), /class="palette-launch" aria-haspopup="dialog" aria-keyshortcuts="Meta[+]Shift[+]P".*Search &amp; commands.*<kbd>/);
});

test('a long branch name fills its first line beside the branch mark instead of starting on the second', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.wt-name \{[^}]*-webkit-line-clamp: 2;[^}]*word-break: break-all;/);
});
