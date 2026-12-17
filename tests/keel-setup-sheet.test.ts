import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { worktreeBadge, type GateView } from '../src/shared/gate.ts';
import type { BinaryView } from '../src/shared/ipc.ts';
import { KEEL_DRIFT_BADGE, KEEL_LESS_BADGE, KEEL_LINK_DRIFT_CHIP, KEEL_NOT_INSTALLED_CHIP, KEEL_UPDATE_CHIP, keelLessBadge, keelSheetOpensUnasked, type KeelCheckView, type KeelSetupView } from '../src/shared/keelSetup.ts';
import { badgeParts } from '../src/renderer/state/gateText.ts';
import { GATE_BADGE_CODES } from '../src/renderer/state/viewModel.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { KeelSetupSheet } = await importTsx<{ KeelSetupSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/KeelSetupSheet.tsx');
const { TitleBar } = await importTsx<{ TitleBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/TitleBar.tsx');
const { missingRequiredBinaries } = await importTsx<{ missingRequiredBinaries: (binaries: BinaryView[]) => BinaryView[] }>('src/renderer/components/SetupScreen.tsx');

const CHECKS: KeelCheckView[] = [
  { id: 'checkout', label: 'keel checkout at ~/git/keel', ok: true, detail: '/Users/owner/git/keel' },
  { id: 'cli', label: 'keel CLI', ok: true, detail: '/Users/owner/.claude/bin/keel' },
  { id: 'plugin', label: 'plugin keel@keel enabled', ok: false, detail: 'not enabled in /Users/owner/.claude/settings.json' },
  { id: 'link', label: 'bin/link --check', ok: false, detail: 'exit 1 (drift)' },
  { id: 'node', label: 'node 24 or newer', ok: true, detail: 'v26.12.1' },
  { id: 'jq', label: 'jq', ok: true, detail: '/usr/bin/jq' },
];

process.env.TZ = 'Asia/Kolkata';
const CHECKED_AT = '2026-12-07T05:13:00.000Z';

function readView(overrides: Partial<Extract<KeelSetupView, { state: 'read' }>> = {}): Extract<KeelSetupView, { state: 'read' }> {
  return { state: 'read', checks: CHECKS, checkedAt: CHECKED_AT, missing: true, status: 'not_installed', registry: { kind: 'none' }, update: { kind: 'not_checked' }, firstRun: true, dismissed: false, installAvailable: true, updateScriptAvailable: true, ...overrides };
}

function renderSheet(view: Extract<KeelSetupView, { state: 'read' }>): string {
  const noop = () => {};
  return renderToStaticMarkup(createElement(KeelSetupSheet, { view, onInstall: noop, onUpdate: noop, onCopy: noop, onCheckAgain: noop, onDismiss: noop }));
}

const INSTALLED = { missing: false, status: 'installed', checks: CHECKS.map((check) => ({ ...check, ok: true })) } as const;
const HEAD = '1111111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const LATEST = '2222222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('an available update shows both commits, the Update keel button first and the update chip', () => {
  const view = readView({ ...INSTALLED, update: { kind: 'available', head: HEAD, latest: LATEST } });
  const html = renderSheet(view);
  const buttons = [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, text]) => text);
  assert.deepEqual(buttons, ['Update keel', 'Check again', 'Close']);
  assert.match(html, /data-keel-update="available"[^>]*>A newer keel is on origin \(1111111111 here, 2222222222 there\)\./);
  assert.match(html, /~\/git\/keel\/bin\/keel update/);
  assert.match(html, /start new ones afterwards/);
  const titleBar = renderToStaticMarkup(
    createElement(TitleBar, { isDevBuild: false, loginShell: null, dataDirs: [], dataDirChanges: [], metrics: null, auth: null, keelSetup: view, onOpenKeelSetup: () => {}, overview: null }),
  );
  assert.ok(titleBar.includes(`>${KEEL_UPDATE_CHIP}</button>`), titleBar);
});

test('a dev build shows the update command to run by hand and disables Update keel', () => {
  const html = renderSheet(readView({ ...INSTALLED, update: { kind: 'available', head: HEAD, latest: LATEST }, updateScriptAvailable: false }));
  assert.match(html, /<button[^>]*disabled=""[^>]*>Update keel</);
  assert.match(html, /Run ~\/git\/keel\/bin\/keel update in Terminal\.app/);
});

test('a failed update check says so and never reads as up to date; a current or unchecked keel offers no Update button', () => {
  const unknown = renderSheet(readView({ ...INSTALLED, update: { kind: 'unknown', detail: 'origin not reached: timeout' } }));
  assert.match(unknown, /Could not check for a newer keel \(origin not reached: timeout\)\. This is not a sign that keel is up to date\./);
  assert.doesNotMatch(unknown, /Update keel</);
  const current = renderSheet(readView({ ...INSTALLED, update: { kind: 'current', head: HEAD } }));
  assert.match(current, /keel is at origin&#x27;s latest commit \(1111111111\)\./);
  assert.doesNotMatch(current, /Update keel</);
  assert.doesNotMatch(renderSheet(readView(INSTALLED)), /data-keel-update|Update keel</);
  const checking = renderSheet(readView({ ...INSTALLED, update: { kind: 'checking' } }));
  assert.match(checking, /data-keel-update="checking"[^>]*>Checking origin for a newer keel…/);
  assert.doesNotMatch(checking, /Update keel</);
});

test('the sheet lists every check with a worded pass or missing state, in order, as a labelled modal', () => {
  const html = renderSheet(readView());
  assert.match(html, /<dialog[^>]*aria-labelledby="([^"]+)"[\s\S]*<h1 id="\1"/);
  const states = [...html.matchAll(/data-check="(\w+)"[^>]*data-state="(pass|missing)"/g)].map(([, id, state]) => `${id}:${state}`);
  assert.deepEqual(states, ['checkout:pass', 'cli:pass', 'plugin:missing', 'link:missing', 'node:pass', 'jq:pass']);
  assert.match(html, /exit 1 \(drift\)/);
  assert.doesNotMatch(html, /✓|✔|☑/);
});

test('the buttons come in the brief order with Install first', () => {
  const html = renderSheet(readView());
  const buttons = [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, text]) => text);
  assert.deepEqual(buttons, ['Install keel', 'Copy commands', 'Check again', 'Continue without keel']);
  assert.match(html, /role="status"/);
});

test('while keel is missing only Continue without keel is highlighted, also with an update waiting; with keel running only Update keel can be', () => {
  const highlighted = (html: string) => [...html.matchAll(/<button[^>]*class="btn-ui primary"[^>]*>([^<]+)</g)].map(([, text]) => text);
  const update = { kind: 'available', head: HEAD, latest: LATEST } as const;
  assert.deepEqual(highlighted(renderSheet(readView())), ['Continue without keel']);
  assert.deepEqual(highlighted(renderSheet(readView({ status: 'link_drift', update }))), ['Continue without keel']);
  assert.deepEqual(highlighted(renderSheet(readView({ ...INSTALLED, update }))), ['Update keel']);
  assert.deepEqual(highlighted(renderSheet(readView(INSTALLED))), []);
});

test('the sheet shows the UTC time main sent as the local clock time of the checks', () => {
  assert.match(renderSheet(readView()), /<p class="keel-checked">checked 10:43<\/p>/);
  assert.match(renderSheet(readView({ checkedAt: '2026-12-07T17:35:00.000Z' })), />checked 23:05</);
});

test('with every check passing the sheet shows no install text, commands or buttons, only Check again and Close; while keel is missing a dev build offers no Install', () => {
  const installed = renderSheet(readView(INSTALLED));
  assert.deepEqual([...installed.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, text]) => text), ['Check again', 'Close']);
  assert.match(installed, /<button[^>]*data-initial-focus=""[^>]*>Close</);
  assert.doesNotMatch(installed, /keel-commands|git clone|Install keel|Copy commands|packaged app|Continue without keel/);
  assert.match(renderSheet(readView()), /class="keel-commands"[^>]*>git clone/);
  const dev = renderSheet(readView({ installAvailable: false }));
  assert.match(dev, /<button[^>]*disabled=""[^>]*>Install keel</);
  assert.match(dev, /packaged app/);
});

test('the title bar shows the keel: not installed chip only while keel is missing', () => {
  const titleBar = (keelSetup: KeelSetupView) =>
    renderToStaticMarkup(
      createElement(TitleBar, { isDevBuild: false, loginShell: null, dataDirs: [], dataDirChanges: [], metrics: null, auth: null, keelSetup, onOpenKeelSetup: () => {}, overview: null }),
    );
  assert.match(titleBar(readView()), new RegExp(`<button[^>]*>${KEEL_NOT_INSTALLED_CHIP}</button>`));
  assert.doesNotMatch(titleBar(readView({ missing: false, status: 'installed' })), /keel:/);
  assert.doesNotMatch(titleBar({ state: 'checking' }), /keel:/);
  const drift = titleBar(readView({ status: 'link_drift' }));
  assert.ok(drift.includes(`>${KEEL_LINK_DRIFT_CHIP}</button>`), drift);
  assert.doesNotMatch(drift, /not installed/);
});

const DRIFT_LINE = 'settings-drift: /Users/owner/.claude/settings.json: permissions.allow: live=3 merged=2';

function driftView(reported: string[] | undefined) {
  return readView({ status: 'link_drift', checks: CHECKS.map((check) => (check.id === 'link' ? { ...check, ok: false, reported } : { ...check, ok: true })) });
}

test('a drifted link row shows what bin/link reported as text under its exit code, named as bin/link output', () => {
  const html = renderSheet(driftView([DRIFT_LINE, '<b>pending</b> symlink: /x']));
  const row = /<li class="keel-check" data-check="link"[^>]*>(.*?)<\/li>/.exec(html)![1]!;
  assert.match(row, /<span class="keel-check-detail">exit 1 \(drift\)<\/span><span class="keel-check-detail">bin\/link reported:<\/span>/);
  assert.ok(row.includes(`<span class="keel-check-detail">${DRIFT_LINE}</span>`), row);
  assert.ok(row.includes('<span class="keel-check-detail">&lt;b&gt;pending&lt;/b&gt; symlink: /x</span>'), row);
  for (const none of [driftView(undefined), driftView([])]) assert.doesNotMatch(renderSheet(none), /bin\/link reported/);
  assert.equal(renderSheet(driftView([DRIFT_LINE])).match(/bin\/link reported:/g)?.length, 1);
});

test('only the drift sheet says Install keel never forces a write, since Install reruns the link write and bin/link may refuse it', () => {
  const sentence = /Install keel never passes --force or --adopt, so whatever bin\/link refuses to overwrite stays as it is\./;
  assert.match(renderSheet(driftView([DRIFT_LINE])), sentence);
  assert.match(renderSheet(driftView(undefined)), sentence);
  assert.doesNotMatch(renderSheet(readView()), sentence);
  assert.doesNotMatch(renderSheet(readView(INSTALLED)), sentence);
});

test('link drift gets its own sheet title and wording, still refusing like missing', () => {
  const html = renderSheet(readView({ status: 'link_drift' }));
  assert.match(html, /<h1[^>]*>keel&#x27;s links have drifted<\/h1>/);
  assert.match(html, /~\/git\/keel\/bin\/link --check/);
  assert.ok(html.includes(KEEL_DRIFT_BADGE));
  assert.doesNotMatch(html, /keel is not installed/);
});

test('every worktree reads ungated (keel not installed) only when keel is missing and there is no registry', () => {
  const view = { worktreeId: 'w1', git: null, checking: false, checkedAt: null, check: { kind: 'unknown', detail: 'keel not found' }, show: { kind: 'not_read' }, score: null, denies: { kind: 'read', rows: [] }, registryChanges: [] } as GateView;
  assert.equal(keelLessBadge(readView()), KEEL_LESS_BADGE);
  assert.equal(keelLessBadge(readView({ registry: { kind: 'rows', count: 2 } })), null);
  assert.equal(keelLessBadge(readView({ missing: false, status: 'installed' })), null);
  assert.equal(keelLessBadge({ state: 'checking' }), null);
  assert.equal(worktreeBadge(view, KEEL_LESS_BADGE), KEEL_LESS_BADGE);
  assert.equal(worktreeBadge(null, KEEL_DRIFT_BADGE), KEEL_DRIFT_BADGE);
  assert.equal(worktreeBadge(view, null), 'unknown');
  assert.equal(worktreeBadge(null, null), null);
  assert.deepEqual(badgeParts(KEEL_LESS_BADGE), { text: 'ungated (keel not installed)', starred: false, style: 'dim' });
  assert.deepEqual(badgeParts(KEEL_DRIFT_BADGE), { text: 'ungated (keel link drift)', starred: false, style: 'dim' });
  assert.equal(GATE_BADGE_CODES[KEEL_LESS_BADGE], 'NK');
  assert.equal(GATE_BADGE_CODES[KEEL_DRIFT_BADGE], 'KD');
});

test('a missing keel CLI no longer replaces the app with the setup screen; a missing claude still does', () => {
  const binaries: BinaryView[] = [
    { name: 'claude', path: '/bin/claude', searched: [] },
    { name: 'keel', path: null, searched: ['/Users/owner/.claude/bin/keel'] },
    { name: 'node', path: '/opt/homebrew/bin/node', searched: [] },
  ];
  assert.deepEqual(missingRequiredBinaries(binaries), []);
  assert.deepEqual(missingRequiredBinaries([{ ...binaries[0]!, path: null }]).map((binary) => binary.name), ['claude']);
});

test('a missing check is amber; a passing check keeps a neutral label and shows its mark and the word pass in green', () => {
  const css = readFileSync(path.join(import.meta.dirname, '../src/renderer/styles/app.css'), 'utf8');
  assert.match(css, /\.keel-check\[data-state='missing'\] \{[^}]*var\(--amber/);
  assert.match(css, /\.keel-check\[data-state='pass'\] \{[^}]*var\(--text-secondary/);
  assert.match(css, /\.keel-check\[data-state='pass'\] \.keel-check-mark,\s*\.keel-check\[data-state='pass'\] \.keel-check-state \{[^}]*color: var\(--green\)/);
  const html = renderSheet(readView());
  assert.match(html, /data-check="cli" data-state="pass"><span class="keel-check-mark"[^>]*>◇<\/span>(?:(?!<\/li>).)*?<span class="keel-check-state">pass<\/span>/);
  assert.match(html, /data-check="plugin" data-state="missing"><span class="keel-check-mark"[^>]*>!<\/span>(?:(?!<\/li>).)*?<span class="keel-check-state">missing<\/span>/);
});

test('keel that runs with one listed check failing does not read as all passed and keeps the install commands and buttons', () => {
  const withoutJq = INSTALLED.checks.map((check) => (check.id === 'jq' ? { ...check, ok: false, detail: 'not found' } : check));
  const html = renderSheet(readView({ ...INSTALLED, checks: withoutJq }));
  assert.doesNotMatch(html, /Every check below passed/);
  assert.match(html, /keel runs, but a check below did not pass\./);
  assert.match(html, /class="keel-commands"[^>]*>git clone/);
  assert.deepEqual([...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, text]) => text), ['Install keel', 'Copy commands', 'Check again', 'Close']);
});

test('the sheet opens unasked while keel is missing, and on a first run only when a check failed; a healthy keel and a dismissed sheet stay closed', () => {
  assert.equal(keelSheetOpensUnasked(readView({ firstRun: false })), true);
  assert.equal(keelSheetOpensUnasked(readView({ ...INSTALLED, firstRun: true })), false);
  assert.equal(keelSheetOpensUnasked(readView({ missing: false, status: 'installed', firstRun: true })), true);
  assert.equal(keelSheetOpensUnasked(readView({ missing: false, status: 'installed', firstRun: false })), false);
  assert.equal(keelSheetOpensUnasked(readView({ dismissed: true })), false);
  assert.equal(keelSheetOpensUnasked({ state: 'checking' }), false);
  assert.equal(keelSheetOpensUnasked(null), false);
});

test('the sheet always starts on the button that closes it, so Return never installs or updates keel', () => {
  const startsOn = (html: string) => [...html.matchAll(/<button[^>]*data-initial-focus=""[^>]*>([^<]+)</g)].map(([, text]) => text);
  const oneCheckFailed = INSTALLED.checks.map((check) => (check.id === 'jq' ? { ...check, ok: false } : check));

  assert.deepEqual(startsOn(renderSheet(readView())), ['Continue without keel']);
  assert.deepEqual(startsOn(renderSheet(readView({ status: 'link_drift' }))), ['Continue without keel']);
  assert.deepEqual(startsOn(renderSheet(readView({ installAvailable: false }))), ['Continue without keel']);
  assert.deepEqual(startsOn(renderSheet(readView({ ...INSTALLED, checks: oneCheckFailed }))), ['Close']);
  assert.deepEqual(startsOn(renderSheet(readView({ ...INSTALLED, update: { kind: 'available', head: HEAD, latest: LATEST } }))), ['Close']);
});
