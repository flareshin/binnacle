import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SessionDelivery } from '../src/shared/delivery.ts';
import type { GateView } from '../src/shared/gate.ts';
import type { SessionView } from '../src/shared/ipc.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const { DeliveryPanel } = await importTsx<{ DeliveryPanel: Component }>('src/renderer/components/DeliveryPanel.tsx');
const { GatePanel } = await importTsx<{ GatePanel: Component }>('src/renderer/components/GatePanel.tsx');
const { PanelTabs } = await importTsx<{ PanelTabs: Component }>('src/renderer/components/PanelTabs.tsx');

const GATE: GateView = {
  worktreeId: 'w1',
  checking: false,
  checkedAt: '2026-12-07T10:00:00.000Z',
  check: { kind: 'read', ok: false, gated: true, risk: 'standard', rootRunId: 'rv-20261207T101712Z-f58ac8', reasons: [] },
  show: { kind: 'read', repo: 'owner/web-app', chain: { id: 'rv-20261207T101712Z-f58ac8', repo: 'owner/web-app', verdict: 'PASS', headEvidenceId: 'review-1', approved: false }, testsRecorded: true },
  git: null,
  score: null,
  denies: { kind: 'read', rows: [] },
  registryChanges: [],
};
const CHAT: SessionView = { id: 'c1', worktreeId: 'w1', kind: 'chat', label: 'Chat 1', state: { phase: 'working' } };
const TERMINAL: SessionView = { id: 't1', worktreeId: 'w1', kind: 'terminal', label: 'Agent terminal 1', state: { phase: 'waiting', estimated: true } };
const DELIVERY: SessionDelivery = {
  plan: [
    { id: 's1', text: 'Read the code', status: 'completed' },
    { id: 's2', text: 'Write <b>tests</b>', status: 'in_progress' },
  ],
  agents: [{ taskId: 'a1', description: 'Find the callers', agentType: 'Explore', model: 'claude-sonnet-5-5', status: 'failed', tokens: 1200, toolUses: 4, durationMs: 9000, lastTool: 'Grep' }],
};

const PROPS = {
  worktreeId: 'w1',
  worktreeName: 'feat-login',
  view: GATE,
  sessions: [CHAT, TERMINAL],
  needing: [],
  activeSessionId: 'c1',
  deliveries: { c1: DELIVERY },
  queue: [{ chainId: 'rv-20261207T101712Z-f58ac8', repo: 'owner/web-app', worktreeIds: ['w1'] }],
  onJumpToSession: () => {},
  onOpenApproval: () => {},
};

function render(props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(DeliveryPanel, { ...PROPS, ...props }));
}

test('the delivery panel draws the stages, what waits for the owner, the sessions and the active chat\'s plan and agents', () => {
  const html = render();
  assert.match(html, /DELIVERY · feat-login/);
  assert.match(html, /aria-current="step"[^>]*><span class="dv-status">next<\/span><span class="dv-name">Approval<\/span><span class="dv-detail">waits for you</);
  assert.match(html, /<li class="dv-session phase-waiting"><button type="button" class="text-row"><span class="tab-mark" aria-hidden="true">●<\/span><span>Agent terminal 1 · waiting for input \(estimated\)<\/span><\/button>/);
  assert.match(html, /<button type="button" class="text-row" aria-label="owner\/web-app · approve in Terminal\.app rv-20261207T101712Z-f58ac8">/);
  assert.match(html, /SESSIONS \(2\)/);
  assert.match(html, /plan 1\/2 · Write &lt;b&gt;tests&lt;\/b&gt;/);
  assert.match(html, /agents 0 running of 1/);
  assert.match(html, /<span class="dv-status">now<\/span><span class="dv-text">Write &lt;b&gt;tests&lt;\/b&gt;</);
  assert.match(html, /Find the callers<\/div><div class="gp-detail dv-failed">Explore · sonnet 5.5 · failed · 4 tool uses · 1k tokens · 0:09</);
});

test('a passing push check reads push-ready with the readiness star, and a failing one has no star', () => {
  const ready = render({ view: { ...GATE, check: { ...GATE.check, ok: true } } });
  assert.match(ready, /<span class="dv-name">Push check<\/span><span class="dv-detail">push-ready<sup class="star"[^>]*>\*<\/sup>/);
  assert.match(render(), /<span class="dv-name">Push check<\/span><span class="dv-detail">not ready<\/span>/);
});

test('each agent row draws a crab whose pose follows the task state: only an ended task dances with fireworks, and a failed one stands still', () => {
  const crabOf = (status: string, model: string | null = 'claude-sonnet-5-5') => {
    const html = render({ deliveries: { c1: { plan: [], agents: [{ ...DELIVERY.agents[0]!, agentType: 'worker', model, status }] } } });
    return html.slice(html.indexOf('<svg class="crab"'), html.indexOf('</svg>'));
  };
  assert.match(crabOf('completed'), /^<svg class="crab"[^>]*aria-hidden="true"/);
  assert.match(crabOf('completed'), /class="crab-c-medium crab-done"/);
  assert.equal((crabOf('completed').match(/class="crab-boom /g) ?? []).length, 3);
  for (const status of ['running', 'paused', 'failed', 'stopped']) assert.doesNotMatch(crabOf(status), /crab-done|crab-boom/);
  assert.match(crabOf('failed'), /class="crab-c-medium crab-still"/);
  assert.match(crabOf('running'), /class="crab-c-medium crab-run"/);
  assert.match(crabOf('paused'), /crab-rest.*crab-zz/);
  assert.match(crabOf('stopped'), /crab-sad.*crab-cloud/);
  assert.match(crabOf('running'), /fill="#E9A486"/);
  assert.match(crabOf('running', null), /class="crab-c-other crab-run".*fill="#9E8E86"/);
});

test('agent-written plan and agent sections carry the unverified mark, and the keel stages do not', () => {
  const html = render();
  assert.equal((html.match(/unverified-tag/g) ?? []).length, 2);
  assert.match(html, /PLAN · Chat 1 <span class="unverified-tag">unverified</);
  assert.match(html, /AGENTS \(1\) · Chat 1 <span class="unverified-tag">unverified</);
  assert.doesNotMatch(html.slice(html.indexOf('STAGES'), html.indexOf('NEEDS YOU')), /unverified/);
});

test('the delivery panel has no approve control: its only buttons jump to a session or open the read-only approval window', () => {
  const html = render();
  const buttons = [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1]);
  assert.deepEqual(buttons, [
    '<span class="dv-need">owner/web-app · approve in Terminal.app<span class="dv-chain">rv-20261207T101712Z-f58ac8</span></span>',
    '<span class="tab-mark" aria-hidden="true">◌</span><span>Chat 1 · working</span>',
    '<span class="tab-mark" aria-hidden="true">●</span><span>Agent terminal 1 · waiting for input (estimated)</span>',
  ]);
  assert.doesNotMatch(html, /keel approve/);
});

test('an agent terminal has no plan or agents, and says they are read from chat sessions only', () => {
  const html = render({ activeSessionId: 't1' });
  assert.match(html, /PLAN AND AGENTS · Agent terminal 1/);
  assert.match(html, /Plan and agents are read from chat sessions only\./);
  assert.doesNotMatch(html, /dv-step/);
});

test('with no worktree the panel asks for one, and a chat with nothing yet says so', () => {
  assert.match(render({ worktreeId: null, worktreeName: null }), /Select a worktree/);
  const empty = render({ deliveries: {}, queue: [], sessions: [{ ...CHAT, state: { phase: 'working' } }] });
  assert.match(empty, /nothing waits for you here/);
  assert.match(empty, /no task list yet/);
  assert.match(empty, /no subagents yet/);
});

test('both panels draw the same tabs above their title, with the shown one selected', async () => {
  const { SidePanel } = await importTsx<{ SidePanel: Component }>('src/renderer/components/PanelTabs.tsx');
  const tabsHtml = renderToStaticMarkup(createElement(PanelTabs, { active: 'delivery', onSelect: () => {} }));
  assert.match(tabsHtml, /role="tablist"/);
  assert.match(tabsHtml, /role="tab" aria-selected="false"[^>]*>Gate</);
  assert.match(tabsHtml, /role="tab" aria-selected="true"[^>]*>Delivery</);
  const delivery = renderToStaticMarkup(createElement(SidePanel, { active: 'delivery', onSelect: () => {}, busy: false }, createElement(DeliveryPanel, { ...PROPS })));
  assert.ok(delivery.includes(tabsHtml) && delivery.indexOf(tabsHtml) < delivery.indexOf('DELIVERY · feat-login'));
  const gateTabs = renderToStaticMarkup(createElement(PanelTabs, { active: 'gate', onSelect: () => {} }));
  const gate = renderToStaticMarkup(createElement(SidePanel, { active: 'gate', onSelect: () => {}, busy: false }, createElement(GatePanel, { worktreeName: 'feat-login', view: GATE, openSessions: [], onJumpToSession: () => {} })));
  assert.ok(gate.includes(gateTabs) && gate.indexOf(gateTabs) < gate.indexOf('GATE · feat-login'));
});

test('a notice that points at the gate shows the Gate tab, and a session or keel setup notice leaves the shown tab alone', async () => {
  const { panelTabAfterNotice } = await importTsx<{ panelTabAfterNotice: (shown: string, target: unknown) => string }>('src/renderer/components/PanelTabs.tsx');
  assert.equal(panelTabAfterNotice('delivery', { kind: 'gate', worktreeId: 'w1' }), 'gate');
  assert.equal(panelTabAfterNotice('delivery', { kind: 'session', worktreeId: 'w1', sessionId: 'c1' }), 'delivery');
  assert.equal(panelTabAfterNotice('delivery', { kind: 'keel_setup' }), 'delivery');
  assert.equal(panelTabAfterNotice('gate', { kind: 'gate', worktreeId: 'w1' }), 'gate');
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('    setPanelTab((shown) => panelTabAfterNotice(shown, target));'));
});

test('Show Gate, Show Delivery and Show Artifacts each name their tab, open the side panel and select that tab; no other menu command picks a tab', async () => {
  const { panelTabRequestedBy, PANEL_TABS } = await importTsx<{ panelTabRequestedBy: (command: string) => string | null; PANEL_TABS: readonly string[] }>('src/renderer/components/PanelTabs.tsx');
  const { MENU_COMMANDS } = await import('../src/shared/menu.ts');
  assert.equal(panelTabRequestedBy('show-gate'), 'gate');
  assert.equal(panelTabRequestedBy('show-delivery'), 'delivery');
  assert.equal(panelTabRequestedBy('show-artifacts'), 'artifacts');
  const picked = MENU_COMMANDS.filter((command) => panelTabRequestedBy(command) !== null);
  assert.deepEqual(picked, ['show-gate', 'show-delivery', 'show-artifacts']);
  assert.deepEqual([...PANEL_TABS], ['gate', 'delivery', 'artifacts', 'progress']);
  assert.deepEqual(picked.map((command) => panelTabRequestedBy(command)), ['gate', 'delivery', 'artifacts']);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('else if (requestedPanelTab !== null) showPanel(requestedPanelTab);'));
  assert.ok(app.includes('setPanelTab(requestedPanelTab);'));
});

test('the stages of an ungated repo are one line saying the repo is not in the registry, shown for no other repo', () => {
  const note = /<div class="gp-detail">ungated: this repo is not in keel&#x27;s registry<\/div>/;
  assert.match(render({ view: { ...GATE, check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] } } }), note);
  assert.doesNotMatch(render(), note);
});

test('a read waiting chat remains in Sessions without asking twice for attention', () => {
  const html = render({ sessions: [{ ...TERMINAL, kind: 'codex', label: 'Codex 1' }], needing: [], queue: [] });
  assert.equal(html.split('Codex 1').length - 1, 1);
});
