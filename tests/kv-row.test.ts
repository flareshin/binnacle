import assert from 'node:assert/strict';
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
