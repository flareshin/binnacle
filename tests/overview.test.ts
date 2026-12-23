import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatItem } from '../src/shared/chat.ts';
import { approvalQueue, type GateView } from '../src/shared/gate.ts';
import type { ProjectView, SessionView } from '../src/shared/ipc.ts';
import { sessionsNeedingYou } from '../src/renderer/state/attention.ts';
import { APPROVE_TEXT, gateSteps, overviewCounts, overviewResults, overviewRows, type OverviewInput } from '../src/renderer/state/overview.ts';
import { paletteEntries } from '../src/renderer/state/palette.ts';
import { NO_OVERLAYS } from '../src/renderer/state/tabCommands.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { OverviewSheet } = await importTsx<{ OverviewSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/OverviewSheet.tsx');

const PROJECT: ProjectView = {
  id: 'p1',
  name: 'web-app',
  root: '/web',
  problem: null,
  worktrees: ['ready', 'sent-back', 'quiet', 'seen-late', 'approve', 'decide', 'gone'].map((name) => ({ id: name, path: `/web-${name}`, branch: name, head: null, ...(name === 'gone' ? { folderGone: true as const } : {}) })),
};
const DOCS: ProjectView = {
  id: 'p2',
  name: 'docs',
  root: '/docs',
  problem: null,
  worktrees: [
    { id: 'ungated', path: '/docs', branch: 'main', head: null },
    { id: 'unread', path: '/docs-unread', branch: 'unread', head: null },
    { id: 'checking', path: '/docs-checking', branch: 'checking', head: null },
  ],
};

interface GateFacts {
  ok?: boolean;
  gated?: boolean;
  verdict?: 'PASS' | 'NEEDS_FIXES' | null;
  approved?: boolean;
  reasons?: Array<{ ruleId: string; text: string }>;
}

function gate(worktreeId: string, { ok = false, gated = true, verdict = null, approved = false, reasons = [] }: GateFacts = {}): GateView {
  const id = `rv-chain-${worktreeId}`;
  return {
    worktreeId,
    git: null,
    checking: false,
    checkedAt: null,
    check: { kind: 'read', ok, gated, risk: null, rootRunId: verdict === null ? null : id, reasons },
    show: { kind: 'read', repo: 'o/web-app', chain: verdict === null ? null : { id, repo: 'o/web-app', verdict, headEvidenceId: 'e1', approved }, testsRecorded: false },
    score: null,
    denies: { kind: 'read', rows: [] },
    registryChanges: [],
  };
}

const GATES: GateView[] = [
  gate('ready', { ok: true, verdict: 'PASS', approved: true, reasons: [{ ruleId: 'score', text: 'advisory' }] }),
  gate('sent-back', { verdict: 'NEEDS_FIXES', reasons: [{ ruleId: 'review', text: 'NEEDS_FIXES' }, { ruleId: 'tests', text: 'missing' }] }),
  gate('quiet', { reasons: [{ ruleId: 'review', text: 'missing' }] }),
  gate('seen-late'),
  gate('approve', { verdict: 'PASS' }),
  gate('decide', { verdict: 'NEEDS_FIXES', reasons: [{ ruleId: 'review', text: 'NEEDS_FIXES' }] }),
  gate('gone', { reasons: [{ ruleId: 'review', text: 'missing' }] }),
  gate('ungated', { gated: false, reasons: [{ ruleId: 'review', text: 'missing' }] }),
  { ...gate('unread'), check: { kind: 'unknown', detail: 'exit 2' } },
];
const SESSIONS: SessionView[] = [
  { id: 's-late', worktreeId: 'seen-late', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } },
  { id: 's-decide', worktreeId: 'decide', kind: 'chat', label: 'Chat 2', state: { phase: 'waiting', estimated: false } },
];
const CARD: ChatItem = { kind: 'permission', id: 'c1', tool: 'Bash', target: 'rm -rf ● \u{202E}build', detail: null, input: '', allowSession: true, resolution: null };
const CHAT_ITEMS: Record<string, ChatItem[]> = { 's-decide': [{ ...CARD, id: 'c0', target: 'settled already', resolution: 'deny' }, CARD] };

function input(change: Partial<OverviewInput> = {}): OverviewInput {
  const projects = [PROJECT, DOCS];
  return {
    projects,
    sessions: SESSIONS,
    chatItems: CHAT_ITEMS,
    needing: sessionsNeedingYou(projects, SESSIONS, CHAT_ITEMS, new Set(['s-late'])),
    gates: new Map(GATES.map((view) => [view.worktreeId, view])),
    queue: approvalQueue(GATES),
    archivedPaths: [],
    keelLessBadge: null,
    ...change,
  };
}

function rowOf(worktreeId: string, change: Partial<OverviewInput> = {}) {
  return overviewRows(input(change)).find((row) => row.worktreeId === worktreeId)!;
}

test('overview search narrows the counts by project or branch and preserves the owner priority within a filter', () => {
  const rows = overviewRows(input());
  const web = overviewResults(rows, ' WEB-App ', 'needs-you');
  assert.equal(web.matches.length, 7);
  assert.deepEqual(web.visible.map((row) => row.name), ['decide', 'approve', 'seen-late']);
  assert.deepEqual(overviewResults(rows, 'AIN', 'all').visible.map((row) => row.name), ['main']);
  assert.equal(overviewResults(rows, 'main', 'needs-you').visible.length, 0);
  assert.deepEqual(overviewResults(rows, '  ', 'all').visible, rows);
  assert.deepEqual(overviewResults(rows, 'no such branch', 'unchecked').matches, []);
});

test('worktrees are grouped by what comes next, and those that need the owner are ordered open cards, approvals, then unseen sessions', () => {
  assert.deepEqual(overviewRows(input()).map((row) => [row.worktreeId, row.group]), [
    ['decide', 'needs-you'],
    ['approve', 'needs-you'],
    ['seen-late', 'needs-you'],
    ['sent-back', 'sent-back'],
    ['quiet', 'not-through'],
    ['checking', 'not-through'],
    ['ready', 'push-ready'],
    ['gone', 'unchecked'],
    ['ungated', 'unchecked'],
    ['unread', 'unchecked'],
  ]);
  assert.deepEqual(overviewCounts(overviewRows(input())).map(({ count }) => count), [3, 1, 2, 1, 3]);
});

test('a worktree with a session that needs the owner and a chain to approve keeps both, an open card before the approval and an unseen session after it', () => {
  const queue = [{ chainId: 'rv-chain-x', repo: 'o/web-app', worktreeIds: ['decide', 'seen-late'] }];
  assert.deepEqual(rowOf('decide', { queue }).needs.map((need) => need.kind), ['session', 'approval']);
  assert.deepEqual(rowOf('seen-late', { queue }).needs.map((need) => need.kind), ['approval', 'session']);
});

test('an open card shows what it asks about on one line, with marks and invisible characters written as code points', () => {
  assert.deepEqual(rowOf('decide').needs, [{ kind: 'session', sessionId: 's-decide', sessionKind: 'chat', reason: 'decision', text: 'Chat 2: needs your decision', asks: 'Bash rm -rf [U+25CF] [U+202E]build' }]);
  const question: ChatItem = { kind: 'question', id: 'q', questions: [{ header: 'h', question: 'x'.repeat(200), options: [] }], resolution: null };
  const [need] = rowOf('decide', { chatItems: { 's-decide': [question] } }).needs;
  assert.ok(need?.kind === 'session');
  assert.equal(need.asks, `${'x'.repeat(119)}…`);
});

test('a chat whose open card is not in the items yet still needs the owner, with nothing said about what it asks', () => {
  const [need] = rowOf('decide', { chatItems: {}, needing: input().needing }).needs;
  assert.deepEqual(need, { kind: 'session', sessionId: 's-decide', sessionKind: 'chat', reason: 'decision', text: 'Chat 2: needs your decision', asks: null });
});

test('an archived worktree is listed only while something in it needs the owner', () => {
  const archivedPaths = ['/web-approve', '/web-quiet'];
  assert.equal(rowOf('approve', { archivedPaths }).group, 'needs-you');
  assert.equal(rowOf('quiet', { archivedPaths }), undefined);
});

test('without keel every worktree that waits for nothing is unchecked, whatever keel recorded before', () => {
  const rows = overviewRows(input({ keelLessBadge: 'ungated (keel not installed)', queue: [], needing: [] }));
  assert.deepEqual([...new Set(rows.map((row) => row.group))], ['unchecked']);
});

test('the steps leave out Tests, which keel records per repo and not per worktree, and the current step is the first one not done', () => {
  const strip = gateSteps(GATES.find((view) => view.worktreeId === 'approve')!);
  assert.ok(strip.kind === 'stages');
  assert.deepEqual(strip.stages.map((stage) => [stage.name, stage.isCurrent]), [['Review', false], ['Approval', true], ['Push check', false]]);
  assert.equal(gateSteps(null).kind, 'checking');
});

test('a row says the first reason it is not ready and how many more', () => {
  assert.equal(rowOf('sent-back').whyNotReady, 'review NEEDS_FIXES, and 1 more');
  assert.equal(rowOf('quiet').whyNotReady, 'review missing');
  assert.equal(rowOf('ready').whyNotReady, null);
  assert.equal(rowOf('ungated').whyNotReady, null);
  assert.equal(rowOf('unread').whyNotReady, 'exit 2');
  assert.equal(rowOf('quiet', { gates: new Map([['quiet', gate('quiet')]]) }).whyNotReady, null);
});

test('a row that needs the owner, has no folder or stands without keel gives no reason from the gate', () => {
  assert.equal(rowOf('decide').whyNotReady, null);
  assert.equal(rowOf('gone').whyNotReady, null);
  assert.equal(rowOf('quiet', { keelLessBadge: 'ungated (keel not installed)' }).whyNotReady, null);
});

test('a row counts the recent denies and names the latest rule', () => {
  const denies = (ruleIds: string[]) => rowOf('quiet', { gates: new Map([['quiet', { ...gate('quiet'), denies: { kind: 'read', rows: ruleIds.map((ruleId) => ({ at: '', hook: 'git-guard', sessionId: 's', ruleId })) } }]]) }).denies;
  assert.equal(denies([]), null);
  const unread = new Map<string, GateView>([['quiet', { ...gate('quiet'), denies: { kind: 'unavailable', reason: 'no file' } }]]);
  assert.equal(rowOf('quiet', { gates: unread }).denies, 'recent denies could not be read');
  assert.equal(rowOf('quiet', { gates: unread, keelLessBadge: 'ungated (keel not installed)' }).denies, null);
  assert.equal(rowOf('checking').denies, null);
  assert.equal(denies(['F-force-push']), '1 recent deny · F-force-push');
  assert.equal(denies(['F-secrets', 'F-force-push']), '2 recent denies · latest F-secrets');
});

const ignore = () => {};
const PROPS = { rows: overviewRows(input()), initialFilter: 'all', keelLessBadge: null, approvalError: null, onOpenSession: ignore, onOpenWorktree: ignore, onOpenApproval: ignore, onOpenKeelSetup: ignore, onDismiss: ignore };

function render(props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(OverviewSheet, { ...PROPS, ...props }));
}

test('outside the local filters and overlap refresh, every button opens a worktree or an owner request, or closes the sheet', () => {
  const buttons = [...render().matchAll(/<button(?![^>]*class="ov-option")[^>]*>(.*?)<\/button>/g)].map((match) => match[1]!.replace(/<[^>]+>/g, '|'));
  assert.deepEqual(buttons, [
    'Refresh',
    'decide',
    '|Chat 2: needs your decision||Bash rm -rf [U+25CF] [U+202E]build|',
    'approve',
    `|${APPROVE_TEXT}|`,
    'seen-late',
    '|Chat 1: finished a turn, unseen|',
    'sent-back',
    'quiet',
    'checking',
    'ready',
    'gone',
    'main',
    'unread',
    'Close',
  ]);
});

test('the first row takes focus, each row and need takes arrow keys, and the current step is marked', () => {
  const html = render();
  assert.equal(html.match(/data-initial-focus=""/g)?.length, 1);
  assert.match(html, /<button[^>]*data-focus-key="worktree:decide"[^>]*data-initial-focus=""/);
  assert.match(html, /data-focus-key="session:s-decide"/);
  assert.match(html, /data-focus-key="approval:approve:rv-chain-approve"/);
  assert.match(html, /aria-current="step"><span class="ov-step-name">Approval<\/span><span class="ov-step-detail">waits for you/);
  assert.match(render({ rows: [] }), /No worktrees yet\..*<button[^>]*data-initial-focus=""[^>]*>Close</);
});

test('unseen sessions identify the kind of tab each request opens', () => {
  const sessions: SessionView[] = (['chat', 'terminal', 'shell', 'codex'] as const).map((kind) => ({
    id: kind, kind, label: kind, worktreeId: 'quiet', state: { phase: 'ended', exitCode: 0 },
  }));
  const needing = sessionsNeedingYou([PROJECT], sessions, {}, new Set(sessions.map((session) => session.id)));
  const html = render({ rows: overviewRows(input({ sessions, needing })) });
  for (const kind of ['chat', 'terminal', 'shell', 'codex']) {
    assert.match(html, new RegExp(`data-session-kind="${kind}" data-focus-key="session:${kind}"`));
  }
});

test('a remounted search result leaves focus in the search field and only the sheet sets initial focus', () => {
  assert.doesNotMatch(render(), /<button[^>]*data-focus-key="worktree:[^"]+"[^>]*autofocus/);
});

function rowHtml(name: string, html = render()): string {
  return html.split('<li class="ov-row">').find((row) => row.includes(`>${name}</button>`))!;
}

test('the gate column draws done, failed and waiting steps apart, and one word where keel gives no steps', () => {
  const steps = (name: string) => [...rowHtml(name).matchAll(/class="(ov-step ov-step-[a-z ]+)"/g)].map((match) => match[1]);
  assert.deepEqual(steps('approve'), ['ov-step ov-step-done', 'ov-step ov-step-todo current', 'ov-step ov-step-todo']);
  assert.deepEqual(steps('sent-back'), ['ov-step ov-step-failed current', 'ov-step ov-step-todo', 'ov-step ov-step-todo']);
  assert.match(rowHtml('main'), /<div class="ov-gate"><span class="gp-detail">ungated<\/span><\/div>/);
  assert.match(rowHtml('checking'), /<div class="ov-gate"><span class="gp-detail">checking…<\/span><\/div>/);
  assert.match(rowHtml('unread'), /<div class="ov-gate"><span class="gp-detail">unknown<\/span><\/div><div class="ov-next"><span class="gp-detail">exit 2<\/span><\/div>/);
  assert.match(rowHtml('gone'), /<div class="ov-gate"><span class="gp-detail">folder not there<\/span><\/div><div class="ov-next"><\/div>/);
});

test('only push-ready carries the star that says it is not merge readiness', () => {
  assert.equal(rowHtml('ready').match(/<sup class="star"/g)?.length, 1);
  assert.doesNotMatch(rowHtml('approve'), /class="star"/);
  assert.equal(render().match(/Ready to push, says keel<sup class="star"[^>]*>\*<\/sup><\/span>/g)?.length, 2, 'the filter and the group heading');
  assert.equal(render().match(/<sup class="star"/g)?.length, 3);
});

test('one sheet at a time: the overview gives way to a confirmation or an app sheet, and holds Settings and keel Setup back', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const keelSheetView =\n[\s\S]{0,120}!overviewOpen &&/);
  assert.match(app, /anotherSheetOpen: pluginDirsSheetOpen \|\| credentialHelperSheetOpen \|\| Boolean\(keelSheetView\) \|\| overviewOpen \|\| taskSheetOpen \|\| sheet !== null,/);
  assert.deepEqual(paletteEntries([PROJECT], [], [], { ...NO_OVERLAYS, overview: true }), []);
});

test('the last column is empty for a row with no reason and no deny, and holds the denies after the reason', () => {
  assert.match(rowHtml('ready'), /<div class="ov-next"><\/div>/);
  const rows = PROPS.rows.map((row) => ({ ...row, denies: row.worktreeId === 'quiet' ? '1 recent deny · F-secrets' : null }));
  assert.match(rowHtml('quiet', render({ rows })), /<div class="ov-next"><span class="gp-detail">review missing<\/span><span class="gp-detail">1 recent deny · F-secrets<\/span><\/div>/);
});

test('the first count stands out only while something needs the owner, and a group with no worktree is left out', () => {
  assert.equal(render().match(/ov-count-you/g)?.length, 1);
  const filters = [...render().matchAll(/class="ov-option"[^>]*aria-pressed="(true|false)"[^>]*>.*?<span>([^<]+).*?<span class="ov-total[^"]*">(\d+)<\/span><\/button>/g)];
  assert.deepEqual(filters.map((match) => match.slice(1)), [
    ['true', 'All worktrees', '10'],
    ['false', 'Needs you', '3'],
    ['false', 'Sent back by review', '1'],
    ['false', 'Not through the gate yet', '2'],
    ['false', 'Ready to push, says keel', '1'],
    ['false', 'Not checked by keel', '3'],
  ]);
  for (const [, , title] of filters.slice(1)) assert.ok(render().includes(`>${title}<`), title);
  assert.match(render({ initialFilter: 'needs-you' }), /aria-pressed="true"[^>]*>(?:<[^>]+>)*Needs you</);
  assert.deepEqual([...render({ initialFilter: 'needs-you' }).matchAll(/<section aria-labelledby="([^"]+)"/g)].map((match) => match[1]), ['ov-needs-you']);
  assert.match(render(), /type="search"[^>]*aria-label="Search projects or worktrees"/);
  const html = render({ rows: PROPS.rows.filter((row) => row.group === 'push-ready') });
  assert.doesNotMatch(html, /ov-count-you|No worktrees yet|role="alert"/);
  assert.deepEqual([...html.matchAll(/<section aria-labelledby="([^"]+)"/g)].map((match) => match[1]), ['ov-push-ready']);
});

test('without keel the overview says nothing is checked, draws no steps and offers keel Setup', () => {
  const html = render({ keelLessBadge: 'ungated (keel not installed)' });
  assert.match(html, /ungated \(keel not installed\): nothing checks pushes and merges on this Mac\./);
  assert.match(html, />Open keel Setup…</);
  assert.doesNotMatch(html, /ov-steps/);
  assert.doesNotMatch(render(), /Open keel Setup/);
});

test('a chain that could not be opened for approval is said in the overview, over the sidebar line it covers', () => {
  assert.match(render({ approvalError: 'chain not found' }), /role="alert">chain not found</);
});

test('the window builds the overview from the list behind Next Session Needing You, opens it from the menu command and the title bar, and closes it before it moves on', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /overviewRows\(\{ projects, sessions, chatItems, needing: needingYou, gates: gatesByWorktree, queue: gate\.queue, archivedPaths, keelLessBadge \}\)/);
  assert.match(app, /command === 'show-overview'\) setOverviewRequested\('all'\);/);
  assert.match(app, /overview=\{missing\.length > 0 \? null : \{ needing: overview\.filter\(\(row\) => row\.group === 'needs-you'\)\.length, onOpen: \(\) => setOverviewRequested\('all'\) \}\}/);
  assert.match(app, /const missing = snapshot \? missingRequiredBinaries\(snapshot\.binaries\) : \[\];/);
  assert.match(app, /\{overviewOpen && \(\n\s+<OverviewSheet/);
  assert.match(app, /<OverviewSheet[\s\S]*?onOpenKeelSetup=\{\(\) => \{\n\s+closeOverview\(\);\n\s+setKeelSheetRequested\(true\);/);
  assert.match(app, /const overviewOpen = overviewRequested !== null && missing\.length === 0 && sheet === null && !dataDirsSheetOpen && !pluginDirsSheetOpen && !credentialHelperSheetOpen;/);
  assert.match(app, /onOpenSession=\{\(worktreeId, sessionId\) => \{\n\s+closeOverview\(\);\n\s+showSessionForUse\(worktreeId, sessionId\);/);
  assert.match(app, /onOpenWorktree=\{\(worktreeId\) => \{\n\s+closeOverview\(\);\n\s+selectWorktree\(worktreeId\);/);
  assert.match(app, /<OverviewSheet[\s\S]*?onOpenApproval=\{\(chainId\) => void openApproval\(chainId\)\}[\s\S]*?onDismiss=\{closeOverview\}/);
});

test('a need opens its own place, and the arrow keys do not also scroll the list', () => {
  const sheet = readFileSync(new URL('../src/renderer/components/OverviewSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /need\.kind === 'approval' \? onOpenApproval\(need\.chainId\) : onOpenSession\(row\.worktreeId, need\.sessionId\)/);
  assert.match(sheet, /if \(moveRowFocus\(overviewListRef\.current, event\)\) event\.preventDefault\(\);/);
});
