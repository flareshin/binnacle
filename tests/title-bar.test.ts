import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AppMetrics, LoginShellState } from '../src/shared/ipc.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { TitleBar } = await importTsx<{ TitleBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/TitleBar.tsx');

const LOGIN_SHELL = { status: 'read', shell: '/bin/zsh', startupFiles: '.zshrc', values: { KEEL_DATA_DIR: '/Volumes/data/keel-with-a-long-name' } } as unknown as LoginShellState;
const METRICS: AppMetrics = { totalMb: 412, budgetMb: 1536, level: 'normal', app: [{ pid: 1, label: 'main', mb: 200 }], agents: { kind: 'read', mb: 0, processes: [] } } as unknown as AppMetrics;

function titleBar(overview: { needing: number; onOpen: () => void } | null = null): string {
  return renderToStaticMarkup(
    createElement(TitleBar, {
      isDevBuild: false,
      loginShell: LOGIN_SHELL,
      dataDirs: [{ name: 'KEEL_DATA_DIR', used: '/Volumes/data/keel-with-a-long-name', dropped: null }],
      dataDirChanges: [{ name: 'KEEL_DATA_DIR', previous: '/old', current: '/Volumes/data/keel-with-a-long-name' }],
      metrics: METRICS,
      auth: null,
      keelSetup: null,
      onOpenKeelSetup: () => {},
      overview,
    }),
  );
}

test('each title bar chip opens its own auto popover, so Escape and a click outside close it and opening one closes the others', () => {
  const html = titleBar();
  const chips = [...html.matchAll(/<button type="button" class="tb-chip[^"]*" aria-expanded="false"[^>]*popoverTarget="([^"]+)"/gi)].map((match) => match[1]);
  assert.equal(chips.length, 3, html);
  for (const id of chips) {
    assert.match(html, new RegExp(`<section id="${id}" popover="auto" class="popover" role="dialog" aria-label="[^"]+">`));
    assert.match(html, new RegExp(`<button type="button" class="link-btn" popoverTarget="${id}" popoverTargetAction="hide">Close</button>`, 'i'));
  }
  assert.doesNotMatch(html, /<div class="popover"/);
});

test('the data chip carries its full text as a tip, since the chip cuts it with an ellipsis', () => {
  assert.match(titleBar(), /class="tb-chip " aria-expanded="false" popoverTarget="[^"]+" data-tip="◇ data: \/Volumes\/data\/keel-with-a-long-name \(login shell\)">/i);
});

test('opening a popover moves focus to its first button and keeps the chip state in step', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/renderer/components/TitleBar.tsx', import.meta.url), 'utf8');
  assert.match(source, /onToggle=\{\(event\) => \{\n\s+const open = event\.newState === 'open';\n\s+onOpenChange\(open\);\n\s+if \(open\) event\.currentTarget\.querySelector<HTMLElement>\('button'\)\?\.focus\(\);/);
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.popover,\n\.auth-popover \{[^}]*\n  margin: 4px 0 0;\n  position-area: bottom span-left;\n\}/);
  assert.doesNotMatch(css, /\n\.popover \{/);
});

test('the memory reading keeps its number and unit together when space runs short', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(titleBar(), /class="tb-chip memory-chip"[^>]*>412 MB<\/button>/);
  assert.match(css, /\.overview-chip,\n\.memory-chip \{[^}]*flex-shrink: 0;/);
});

test('the overview chip says how many worktrees need the owner, and is left out while the setup screen covers the app', () => {
  const chip = (needing: number) => titleBar({ needing, onOpen: () => {} }).match(/<button type="button" class="tb-chip overview-chip[^>]*>([^<]*)</);
  assert.equal(chip(0)?.[1], 'Overview');
  assert.equal(chip(1)?.[1], 'Overview · 1 needs you');
  assert.equal(chip(2)?.[1], 'Overview · 2 need you');
  assert.match(titleBar({ needing: 1, onOpen: () => {} }), /class="tb-chip overview-chip waiting"/);
  assert.match(titleBar({ needing: 0, onOpen: () => {} }), /class="tb-chip overview-chip"/);
  assert.doesNotMatch(titleBar(null), /overview-chip/);
});
