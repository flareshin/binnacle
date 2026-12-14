import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const CSS = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');

function rule(selector: string): string {
  const start = CSS.indexOf(`\n${selector} {\n`);
  assert.notEqual(start, -1, `no rule for ${selector}`);
  return CSS.slice(start, CSS.indexOf('\n}', start));
}

test('the app chrome and every button cannot be selected, so Select All does not paint the whole window', () => {
  assert.match(rule('.app-window'), /user-select: none;/);
  assert.match(rule('button'), /user-select: none;/);
});

test('chat messages, diff lines, the terminal, panel values, error text and inputs stay selectable', () => {
  const scoped = /\n\.app-window\n  :is\(\n((?:    [^\n{}]+,?\n)+)  \) \{\n  user-select: text;\n\}/.exec(CSS);
  assert.ok(scoped, 'no selectable list scoped to the main window');
  const selectable = scoped[1]!.split('\n').map((line) => line.trim().replace(/,$/, ''));
  for (const selector of ['.chat-scroll', '.diff-lines', '.terminal-host', '.gp-value', '.gp-list', '.kv-v', '.inline-error', '.sheet-text', 'input', 'textarea']) {
    assert.ok(selectable.includes(selector), `${selector} is selectable`);
  }
});

test('buttons show a pressed state built from the theme tokens, and the working ring turns unless motion is reduced', () => {
  const pressed = /\n((?:[^\n{}]+,\n)+[^\n{}]+) \{\n  background: color-mix\(in srgb, var\(--text-primary\) 10%, var\(--bg-elevated\)\);\n  transition-duration: 0s;\n\}/.exec(CSS);
  assert.ok(pressed, 'no pressed rule');
  const selectors = pressed[1]!.split(',\n');
  for (const selector of ['.btn-ui:active:not(:disabled)', '.icon-btn:active', '.new-tab-btn:active:not(:disabled)', '.tab-close:active', 'button.tb-chip:active', '.panel-tab:active']) assert.ok(selectors.includes(selector), selector);
  for (const selector of selectors) {
    const hover = CSS.indexOf(`\n${selector.replace(':active', ':hover')}`);
    assert.notEqual(hover, -1, `${selector} has a hover rule`);
    assert.ok(hover < pressed.index, `${selector}: the pressed rule comes after the hover rule, so a pressed button that is also hovered shows it`);
  }
  const motion = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion: no-preference) {'), CSS.indexOf('@keyframes waiting-pulse'));
  assert.match(motion, /\n  \.act-working,\n  \.phase-working \.tab-mark \{\n    animation: working-spin 2\.4s linear infinite;\n  \}/);
  assert.match(CSS, /@keyframes working-spin \{\n  to \{\n    rotate: 1turn;\n  \}\n\}/);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{\n  \*,\n  \*::before,\n  \*::after \{\n    animation: none !important;/);
});

test('the jump button reserves its own row outside the scrolling messages and their actions', () => {
  assert.match(rule('.chat-dock'), /flex-shrink: 0;/);
  const jump = rule('.jump-latest');
  assert.match(jump, /display: block;/);
  assert.match(jump, /max-width: calc\(100% - 32px\);/);
  assert.doesNotMatch(jump, /position: (absolute|fixed)|bottom:/);
});

test('the working row is quiet muted text in the mono note style', () => {
  assert.match(rule('.chat-working'), /font-size: 11px;\n  color: var\(--text-muted\);/);
});

test('a session error is its own line under the tab bar, no longer squeezed into the nowrap bar', () => {
  assert.doesNotMatch(CSS, /\.tab-bar \.inline-error/);
  assert.match(rule('.session-error'), /border-bottom: 1px solid var\(--border\);/);
  assert.doesNotMatch(rule('.tab-bar'), /overflow/);
});

test('the diff summary and controls can move onto separate rows and each button keeps its label together', () => {
  assert.match(rule('.diff-header'), /flex-wrap: wrap;/);
  assert.doesNotMatch(rule('.diff-header'), /\n  height:/);
  assert.match(rule('.diff-toggle'), /flex: 1 1 auto;/);
  assert.match(rule('.diff-controls'), /flex-wrap: wrap;/);
  assert.match(rule('.diff-control'), /white-space: nowrap;/);
  assert.match(rule('.diff-control:disabled'), /color: var\(--text-muted\);/);
  assert.doesNotMatch(CSS, /\n\.diff-control:hover \{/);
});

test('disabled chat resume and new session share the muted dashed border treatment', () => {
  assert.match(CSS, /\.new-tab-btn:disabled,\n\.chat-dock \.terminal-footer \.btn-ui:disabled \{\s*color: var\(--text-muted\);\s*border-style: dashed;/);
});
