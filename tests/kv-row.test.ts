import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTsx } from './helpers/renderTsx.ts';

const { KvRow } = await importTsx<{ KvRow: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/KvRow.tsx');
const { DataDirsSheet } = await importTsx<{ DataDirsSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');

test('a key and value row draws the key then the value, and the neutral mark only when asked', () => {
  assert.equal(renderToStaticMarkup(createElement(KvRow, { label: 'in use' }, '/opt/homebrew/bin/claude')), '<div class="kv-row"><span class="kv-k">in use</span><span class="kv-v">/opt/homebrew/bin/claude</span></div>');
  assert.equal(
    renderToStaticMarkup(createElement(KvRow, { label: 'node', marked: true }, '/opt/homebrew/bin/node')),
    '<div class="kv-row"><span class="kv-k"><span class="neutral-mark" aria-hidden="true">◇</span> node</span><span class="kv-v">/opt/homebrew/bin/node</span></div>',
  );
});

test('the data directories sheet shows the login shell read failure as a row only when the read failed', () => {
  const sheet = (loginShell: Record<string, unknown>) => renderToStaticMarkup(createElement(DataDirsSheet, { loginShell, dataDirs: [], onUse: () => {}, onQuit: () => {} }));
  assert.ok(sheet({ status: 'failed', shell: '/bin/zsh', error: 'timed out after 5s' }).includes('<div class="kv-row"><span class="kv-k">login shell read failed</span><span class="kv-v">timed out after 5s</span></div>'));
  assert.doesNotMatch(sheet({ status: 'read', shell: '/bin/zsh' }), /login shell read failed/);
});

const { TitleBar } = await importTsx<{ TitleBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/TitleBar.tsx');

test('the title bar uses the shared rows for directories, changes, app and agent memory', () => {
  const html = renderToStaticMarkup(createElement(TitleBar, {
    isDevBuild: false,
    overview: null,
    auth: null,
    loginShell: { status: 'read', shell: '/bin/zsh', values: {} },
    dataDirs: [{ name: 'KEEL_DATA_DIR', used: '/data', dropped: null }, { name: 'CLAUDE_CONFIG_DIR', used: null, dropped: 'relative' }],
    dataDirChanges: [{ name: 'KEEL_DATA_DIR', previous: null, current: '/data' }],
    metrics: { totalMb: 87, level: 'normal', budgetMb: 1024, app: [{ label: 'main', pid: 23, mb: 87 }], agents: { kind: 'read', mb: 42, processes: [{ label: 'shell', pid: 45, mb: 42 }] } },
  }));
  const rows = html.match(/<div class="kv-row">.*?<\/div>/g);
  assert.deepEqual(rows, [
    '<div class="kv-row"><span class="kv-k"><span class="neutral-mark" aria-hidden="true">◇</span> KEEL_DATA_DIR</span><span class="kv-v">/data</span></div>',
    '<div class="kv-row"><span class="kv-k"><span class="neutral-mark" aria-hidden="true">◇</span> CLAUDE_CONFIG_DIR</span><span class="kv-v">not used: Claude Code uses ~/.claude<span class="kv-dropped"> (dropped relative: not an absolute path)</span></span></div>',
    '<div class="kv-row"><span class="kv-k">KEEL_DATA_DIR</span><span class="kv-v">keel default → /data</span></div>',
    '<div class="kv-row"><span class="kv-k">main (23)</span><span class="kv-v">87 MB</span></div>',
    '<div class="kv-row"><span class="kv-k">shell (45)</span><span class="kv-v">42 MB</span></div>',
  ]);
  const source = readFileSync(new URL('../src/renderer/components/TitleBar.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /className="kv-(row|k|v)"/);
});
