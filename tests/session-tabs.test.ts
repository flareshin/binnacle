import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SessionView } from '../src/shared/ipc.ts';
import { scrollEdges } from '../src/renderer/state/layout.ts';
import { rovingTarget } from '../src/renderer/state/rovingFocus.ts';
import { clickCameFromPointer } from '../src/renderer/state/tabFocus.ts';
import { ariaKeyShortcuts } from '../src/renderer/state/shortcuts.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { SessionTabBar } = await importTsx<{ SessionTabBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/SessionTabBar.tsx');
const { PanelTabs } = await importTsx<{ PanelTabs: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/PanelTabs.tsx');

const SESSIONS: SessionView[] = [
  { id: 's1', worktreeId: 'w1', kind: 'terminal', label: 'Agent terminal 1', state: { phase: 'working' } },
  { id: 's2', worktreeId: 'w1', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } },
  { id: 's3', worktreeId: 'w2', kind: 'chat', label: 'Chat 2', state: { phase: 'ended', exitCode: 0 } },
];

function tabBar(props: Record<string, unknown> = {}): string {
  const ignore = () => {};
  return renderToStaticMarkup(
    createElement(SessionTabBar, {
      tabs: SESSIONS.filter((session) => session.worktreeId === 'w1'),
      activeSessionId: 's2',
      worktreeSelected: true,
      refusedReason: null,
      createError: null,
      menuCloseSignal: 0,
      onCreate: ignore,
      onSelectSession: ignore,
      onCloseSession: ignore,
      onOpenWorktree: ignore,
      onDismissError: ignore,
      ...props,
    }),
  );
}

test('arrow keys move along the tabs and wrap, Home and End jump to the ends, and other keys do nothing', () => {
  assert.equal(rovingTarget('ArrowRight', 0, 3, 'horizontal'), 1);
  assert.equal(rovingTarget('ArrowRight', 2, 3, 'horizontal'), 0);
  assert.equal(rovingTarget('ArrowLeft', 0, 3, 'horizontal'), 2);
  assert.equal(rovingTarget('Home', 2, 3, 'horizontal'), 0);
  assert.equal(rovingTarget('End', 0, 3, 'horizontal'), 2);
  assert.equal(rovingTarget('ArrowDown', 0, 3, 'horizontal'), null);
  assert.equal(rovingTarget('Enter', 0, 3, 'horizontal'), null);
  assert.equal(rovingTarget('ArrowRight', 0, 0, 'horizontal'), null);
});

test('in a menu the up and down arrows move and wrap, and the left and right arrows do nothing', () => {
  assert.equal(rovingTarget('ArrowDown', 0, 2, 'vertical'), 1);
  assert.equal(rovingTarget('ArrowDown', 1, 2, 'vertical'), 0);
  assert.equal(rovingTarget('ArrowUp', 0, 2, 'vertical'), 1);
  assert.equal(rovingTarget('ArrowRight', 0, 2, 'vertical'), null);
});

test('a menu accelerator reads as the aria-keyshortcuts names', () => {
  assert.equal(ariaKeyShortcuts('CmdOrCtrl+T'), 'Meta+T');
  assert.equal(ariaKeyShortcuts('CmdOrCtrl+Shift+T'), 'Meta+Shift+T');
  assert.equal(ariaKeyShortcuts('CmdOrCtrl+Alt+Up'), 'Meta+Alt+ArrowUp');
  assert.equal(ariaKeyShortcuts(null), undefined);
});

test('the tab strip says which of its edges hides tabs, so the cut edge can fade', () => {
  assert.equal(scrollEdges(0, 300, 300), 'none');
  assert.equal(scrollEdges(0, 600, 300), 'end');
  assert.equal(scrollEdges(300, 600, 300), 'start');
  assert.equal(scrollEdges(150, 600, 300), 'both');
  assert.equal(scrollEdges(0.5, 300.5, 300), 'none');
});

test('the tablist holds only the tabs; the selected tab alone is in the tab order and each names the panel it controls', () => {
  const html = tabBar();
  const strip = /<div class="tab-strip" role="tablist" aria-label="Sessions" data-overflow="none">(.*?)<\/div><button[^>]*class="new-tab-btn"/.exec(html);
  assert.ok(strip, html);
  assert.deepEqual([...strip[1]!.matchAll(/role="tab" id="([^"]*)" aria-selected="(true|false)" aria-controls="([^"]*)" tabindex="(-?\d)"/g)].map((match) => match.slice(1)), [
    ['session-tab-s1', 'false', 'session-panel-s1', '-1'],
    ['session-tab-s2', 'true', 'session-panel-s2', '0'],
  ]);
  assert.deepEqual([...strip[1]!.matchAll(/class="tab-close" aria-label="[^"]*" tabindex="(-?\d)"/g)].map((match) => match[1]), ['-1', '0']);
  assert.doesNotMatch(strip[1]!, /link-btn|cap-tag|inline-error/);
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(area, /<ChatView [^\n]* panelId=\{panelId\} tabId=\{tabId\} \/>/);
  assert.match(area, /<TerminalView [^\n]* panelId=\{panelId\} tabId=\{tabId\} \/>/);
  const terminal = readFileSync(new URL('../src/renderer/terminal/TerminalView.tsx', import.meta.url), 'utf8');
  assert.match(terminal, /<div className="terminal-pane" hidden=\{!visible\} id=\{panelId\} role=\{panelId === undefined \? undefined : 'tabpanel'\} aria-labelledby=\{tabId\}>/);
});

test('with no tab selected in the worktree, the first tab takes the tab stop so the list stays reachable', () => {
  assert.match(tabBar({ activeSessionId: null }), /id="session-tab-s1" aria-selected="false" aria-controls="session-panel-s1" tabindex="0"/);
});

test('a session error is a dismissible alert line under the tab bar, not an item at the end of it', () => {
  const html = tabBar({ createError: 'Worktree folder is gone' });
  const bar = html.slice(html.indexOf('<div class="tab-bar">'), html.indexOf('<div class="session-error">'));
  assert.doesNotMatch(bar, /Worktree folder is gone/);
  assert.match(html, /<div class="session-error"><p class="inline-error" role="alert">Worktree folder is gone<\/p><button type="button" class="icon-btn" aria-label="Dismiss error" data-tip="Dismiss">×<\/button><\/div>$/);
  assert.doesNotMatch(tabBar(), /session-error/);
});

test('an error from one worktree is cleared when another is selected, and the dismiss button clears it', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /useEffect\(\(\) => \(\) => setStartError\(selectedWorktreeId, null\), \[selectedWorktreeId, setStartError\]\);/);
  assert.match(app, /onDismissError=\{\(\) => setStartError\(selectedWorktreeId, null\)\}/);
});

test('keyboard selection follows focus in both tab lists', () => {
  const source = readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.match(source, /const index = moveRovingFocus\(event, TAB_SELECTOR, 'horizontal'\);\n\s+const session = index === null \? undefined : tabs\[index\];\n\s+if \(session\) onSelectSession\(session\.id\);/);
  const panelTabs = readFileSync(new URL('../src/renderer/components/PanelTabs.tsx', import.meta.url), 'utf8');
  assert.match(panelTabs, /const index = moveRovingFocus\(event, '\[role="tab"\]', 'horizontal'\);\n\s+const tab = index === null \? undefined : PANEL_TABS\[index\];\n\s+if \(tab\) onSelect\(tab\);/);
});

test('the side panel tabs keep one tab stop and point the selected tab at the shown panel body, which is labelled by that tab', async () => {
  const html = renderToStaticMarkup(createElement(PanelTabs, { active: 'delivery', onSelect: () => {} }));
  assert.match(html, /role="tab" aria-selected="false" id="panel-tab-gate" tabindex="-1"/);
  assert.match(html, /role="tab" aria-selected="true" id="panel-tab-delivery" aria-controls="side-panel" tabindex="0"/);
  const { SidePanel } = await importTsx<{ SidePanel: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/PanelTabs.tsx');
  const shell = (active: string, busy: boolean) => renderToStaticMarkup(createElement(SidePanel, { active, onSelect: () => {}, busy }, createElement('p', null, `${active} body`)));
  const gate = shell('gate', true);
  const delivery = shell('delivery', false);
  assert.match(gate, /^<aside class="gate-panel" aria-label="Gate"><div class="panel-tabs" role="tablist" aria-label="Right panel">.*<\/div><div class="side-panel-body" role="tabpanel" id="side-panel" aria-labelledby="panel-tab-gate" aria-busy="true"><p>gate body<\/p><\/div><\/aside>$/);
  assert.match(delivery, /<div class="side-panel-body" role="tabpanel" id="side-panel" aria-labelledby="panel-tab-delivery" aria-busy="false"><p>delivery body<\/p><\/div><\/aside>$/);
  assert.doesNotMatch(gate.slice(0, gate.indexOf('role="tablist"')), /id="side-panel"/);
  assert.match(gate, /id="panel-tab-gate" aria-controls="side-panel"/);
  const { GatePanel } = await importTsx<{ GatePanel: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/GatePanel.tsx');
  assert.match(renderToStaticMarkup(createElement(GatePanel, { worktreeName: null, view: null, openSessions: [], onJumpToSession: () => {} })), /^<div class="gp-title-row">/);
});

test('the tablist is drawn once outside the switched panel body, so the focused tab button survives an arrow press', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /<SidePanel active=\{panelTab\} onSelect=\{setPanelTab\} busy=\{panelTab === 'gate' && \(selectedGate\?\.checking \?\? false\)\} \{\.\.\.holdFocusIn\(gateInColumn \? 'column-panel' : 'overlay-panel'\)\}>\n\s+\{panelTab === 'gate' \? \(\n\s+<GatePanel/);
  assert.doesNotMatch(app, /tabs=\{panelTabs\}/);
});

test('the shortcut signals create a session through an effect event, not a ref written during render, and the session they create takes keyboard focus', () => {
  const source = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.match(source, /const createFromShortcut = useEffectEvent\(\(kind: SessionKind\) => \{\n\s+if \(!worktreeSelected\) return;\n\s+if \(refusal === null\) \{\n\s+create\(kind\);\n\s+return;\n\s+\}\n\s+const note = shortcutRefusalNote\(running, props\.sessionCap, props\.goneFolder !== null\);\n\s+if \(note !== null\) props\.onStartRefused\(note\);\n\s+\}\);/);
  assert.doesNotMatch(source, /\.current = /);
});

test('a pointer click on a tab puts focus in its session; a key press on the tab button only selects', () => {
  assert.equal(clickCameFromPointer(1), true);
  assert.equal(clickCameFromPointer(2), true, 'the second click of a double click');
  assert.equal(clickCameFromPointer(0), false, 'Enter or Space on the focused tab button');
  const source = readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('        onClick={(event) => (clickCameFromPointer(event.detail) ? onUse() : onSelect())}\n'));
  assert.ok(source.includes('              onSelect={() => onSelectSession(session.id)}\n              onUse={() => (onUseSession ?? onSelectSession)(session.id)}\n'));
  const area = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');
  assert.ok(area.includes('        onSelectSession={props.onSelectSession}\n        onUseSession={props.onUseSession}\n'));
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('            onSelectSession={setActiveSessionId}\n            onUseSession={selectTabForUse}\n'));
  assert.ok(app.includes('  const selectTabForUse = (sessionId: string) => {\n    setSessionToFocus(sessionId);\n    setActiveSessionId(sessionId);\n  };\n'), 'a tab click stays in its worktree and keeps the add-project error shown');
});

test('Next Session Needing You puts focus in the session it shows', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("      const next = nextSessionNeedingYou(needingYou, activeSessionId);\n      if (next === null) setNothingNeedsYouShown(true);\n      else showSessionForUse(next.session.worktreeId, next.session.id);\n"));
  assert.ok(app.includes('  const showSessionForUse = (worktreeId: string, sessionId: string) => {\n    setSessionToFocus(sessionId);\n    showSession(worktreeId, sessionId);\n  };\n  const selectTabForUse'));
});
