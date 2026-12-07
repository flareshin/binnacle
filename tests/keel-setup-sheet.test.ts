import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { worktreeBadge, type GateView } from '../src/shared/gate.ts';
import type { BinaryView } from '../src/shared/ipc.ts';
import { KEEL_DRIFT_BADGE, KEEL_LESS_BADGE, KEEL_LINK_DRIFT_CHIP, KEEL_NOT_INSTALLED_CHIP, keelLessBadge, type KeelCheckView, type KeelSetupView } from '../src/shared/keelSetup.ts';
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

function readView(overrides: Partial<Extract<KeelSetupView, { state: 'read' }>> = {}): Extract<KeelSetupView, { state: 'read' }> {
  return { state: 'read', checks: CHECKS, missing: true, status: 'not_installed', registry: { kind: 'none' }, firstRun: true, dismissed: false, installAvailable: true, ...overrides };
}

function renderSheet(view: Extract<KeelSetupView, { state: 'read' }>): string {
  const noop = () => {};
  return renderToStaticMarkup(createElement(KeelSetupSheet, { view, onInstall: noop, onCopy: noop, onCheckAgain: noop, onDismiss: noop }));
}

test('the sheet lists every check with a worded pass or missing state, in order, as a labelled modal', () => {
  const html = renderSheet(readView());
  assert.match(html, /<dialog[^>]*aria-labelledby="([^"]+)"[\s\S]*<h1 id="\1"/);
  const states = [...html.matchAll(/data-check="(\w+)"[^>]*data-state="(pass|missing)"/g)].map(([, id, state]) => `${id}:${state}`);
  assert.deepEqual(states, ['checkout:pass', 'cli:pass', 'plugin:missing', 'link:missing', 'node:pass', 'jq:pass']);
  assert.match(html, /exit 1 \(drift\)/);
  assert.doesNotMatch(html, /✓|✔|☑/);
});

test('the buttons come in the brief order with Install first, focused while keel is missing', () => {
  const html = renderSheet(readView());
  const buttons = [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, text]) => text);
  assert.deepEqual(buttons, ['Install keel', 'Copy commands', 'Check again', 'Continue without keel']);
  assert.match(html, /<button[^>]*autofocus=""[^>]*>Install keel</);
  assert.match(html, /role="status"/);
});

test('with keel installed the sheet closes with Close, and a dev build offers no Install', () => {
  const installed = renderSheet(readView({ missing: false, status: 'installed', checks: CHECKS.map((check) => ({ ...check, ok: true })) }));
  assert.match(installed, />Close</);
  assert.doesNotMatch(installed, /Continue without keel/);
  const dev = renderSheet(readView({ installAvailable: false }));
  assert.match(dev, /<button[^>]*disabled=""[^>]*>Install keel</);
  assert.match(dev, /packaged app/);
});

test('the title bar shows the keel: not installed chip only while keel is missing', () => {
  const titleBar = (keelSetup: KeelSetupView) =>
    renderToStaticMarkup(
      createElement(TitleBar, { isDevBuild: false, loginShell: null, dataDirs: [], dataDirChanges: [], metrics: null, auth: null, keelSetup, onOpenKeelSetup: () => {} }),
    );
  assert.match(titleBar(readView()), new RegExp(`<button[^>]*>${KEEL_NOT_INSTALLED_CHIP}</button>`));
  assert.doesNotMatch(titleBar(readView({ missing: false, status: 'installed' })), /keel:/);
  assert.doesNotMatch(titleBar({ state: 'checking' }), /keel:/);
  const drift = titleBar(readView({ status: 'link_drift' }));
  assert.ok(drift.includes(`>${KEEL_LINK_DRIFT_CHIP}</button>`), drift);
  assert.doesNotMatch(drift, /not installed/);
});

test('link drift gets its own sheet title and wording, still refusing like missing', () => {
  const html = renderSheet(readView({ status: 'link_drift' }));
  assert.match(html, /<h1[^>]*>keel&#x27;s links have drifted<\/h1>/);
  assert.match(html, /~\/git\/keel\/bin\/link --check/);
  assert.ok(html.includes(KEEL_DRIFT_BADGE));
  assert.doesNotMatch(html, /keel is not installed/);
});

test('every worktree reads ungated (keel not installed) only when keel is missing and there is no registry', () => {
  const view = { worktreeId: 'w1', checking: false, checkedAt: null, check: { kind: 'unknown', detail: 'keel not found' }, show: { kind: 'not_read' }, score: null, denies: { kind: 'read', rows: [] } } as GateView;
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

test('the copy feedback and the keel chip use neutral and amber styles, never green', () => {
  const css = readFileSync(path.join(import.meta.dirname, '../src/renderer/styles/app.css'), 'utf8');
  assert.match(css, /\.keel-check\[data-state='missing'\][^{]*\{[^}]*var\(--amber/);
  assert.match(css, /\.keel-check\[data-state='pass'\][^{]*\{[^}]*var\(--text-secondary/);
});
