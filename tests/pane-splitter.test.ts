import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTsx } from './helpers/renderTsx.ts';

const { PaneSplitter } = await importTsx<{ PaneSplitter: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/PaneSplitter.tsx');

function render(side: 'sidebar' | 'gate', width: number, max: number): string {
  return renderToStaticMarkup(createElement(PaneSplitter, { side, width, max, onResize: (px: number) => px, onCommit: () => {}, onReset: () => {} }));
}

test('a pane splitter is a focusable vertical separator that reports its width, minimum and maximum', () => {
  const sidebar = render('sidebar', 260, 300);
  assert.match(sidebar, /role="separator"/);
  assert.match(sidebar, /aria-orientation="vertical"/);
  assert.match(sidebar, /aria-label="Resize sidebar"/);
  assert.match(sidebar, /aria-valuemin="210"/);
  assert.match(sidebar, /aria-valuemax="300"/);
  assert.match(sidebar, /aria-valuenow="260"/);
  assert.match(sidebar, /tabindex="0"/);
  assert.match(render('gate', 288, 360), /aria-label="Resize gate panel"[^>]*aria-valuemin="248"/);
});

test('the splitters sit on the pane edges like the diff drawer handle and share its hover and focus colour', async () => {
  const css = await readFile(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.pane-resize \{[^}]*position: absolute;[^}]*cursor: col-resize;[^}]*touch-action: none;/);
  assert.match(css, /\.pane-resize-sidebar \{[^}]*left: calc\(var\(--sidebar-width\) - 4px\)/);
  assert.match(css, /\.pane-resize-gate \{[^}]*right: calc\(var\(--gate-width\) - 4px\)/);
  assert.match(css, /\.pane-resize:hover,\s*\.pane-resize:focus-visible \{[^}]*var\(--border-strong\)/);
});
