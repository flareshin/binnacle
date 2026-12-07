import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTsx } from './helpers/renderTsx.ts';

type Tip = (text: string) => Record<string, string>;
const { describedTip, tip, TooltipLayer } = await importTsx<{ describedTip: Tip; tip: Tip; TooltipLayer: FunctionComponent }>('src/renderer/components/Tooltip.tsx');

const RENDERER = path.resolve(import.meta.dirname, '../src/renderer');
const CSS = readFileSync(path.join(RENDERER, 'styles/app.css'), 'utf8');

function rule(selector: string): string {
  const start = CSS.indexOf(`\n${selector} {\n`);
  assert.notEqual(start, -1, `no rule for ${selector}`);
  return CSS.slice(start, CSS.indexOf('\n}', start));
}

test('no renderer element carries a title attribute, so the system tooltip never shows; only a Sheet takes a title prop', () => {
  const components = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx'));
  assert.ok(components.length > 10);
  for (const file of components) {
    const text = readFileSync(path.join(RENDERER, file), 'utf8').replaceAll('<Sheet title=', '');
    assert.doesNotMatch(text, /\btitle=/, file);
  }
});

test('a tip is carried as data-tip; a described tip is also the element accessible description', () => {
  assert.deepEqual(tip('Add project'), { 'data-tip': 'Add project' });
  assert.deepEqual(describedTip('/repos/web-app'), { 'data-tip': '/repos/web-app', 'aria-description': '/repos/web-app' });
});

test('the tooltip is one empty hint popover, hidden from the accessibility tree', () => {
  assert.equal(renderToStaticMarkup(createElement(TooltipLayer)), '<div class="tooltip" role="tooltip" aria-hidden="true" popover="hint"></div>');
});

test('the tooltip sits under its trigger, flips above when there is no room, wraps long text in the app theme and lets clicks through', () => {
  const tooltip = rule('.tooltip');
  assert.match(tooltip, /position-area: block-end;\n  position-try-fallbacks: flip-block;\n  inset: auto;/);
  assert.match(tooltip, /max-width: 320px;/);
  assert.match(tooltip, /pointer-events: none;/);
  assert.match(tooltip, /overflow-wrap: anywhere;/);
  assert.match(tooltip, /background: var\(--bg-elevated\);\n  color: var\(--text-primary\);/);
});

test('text selection, the caret and form accents use app colors instead of the system ones', () => {
  assert.match(CSS, /^:root \{\n  color-scheme: light dark;\n  accent-color: var\(--sky\);\n  caret-color: var\(--sky\);/);
  assert.match(rule('::selection'), /background: var\(--selection\);\n  color: var\(--text-primary\);/);
  assert.match(CSS, /--selection: light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\);/);
});

test('every scrolling region draws the themed thin scrollbar, except the tab bar which hides its own', () => {
  const themedList = /\n((?:[^\n{}]+,\n)+[^\n{}]+) \{\n  scrollbar-width: thin;\n  scrollbar-color: var\(--scroll-thumb\) transparent;\n\}/.exec(CSS)?.[1];
  assert.ok(themedList, 'no themed scrollbar rule');
  const themed = new Set(themedList.split(',\n'));
  const scrolling = [...CSS.matchAll(/\n([^\n{}]+) \{[^}]*overflow(?:-[xy])?: (?:auto|scroll);/g)].map((match) => match[1]!);
  assert.ok(scrolling.length >= 12);
  for (const selector of scrolling) {
    if (selector === '.tab-bar') assert.match(rule('.tab-bar'), /scrollbar-width: none;/);
    else assert.ok(themed.has(selector), `${selector} scrolls with the system scrollbar`);
  }
  for (const selector of ['.chat-input', 'dialog.sheet']) assert.ok(themed.has(selector), selector);
});

test('the message box grows with its text between three lines and 40% of the window, with no system resize grip', () => {
  assert.match(rule('.chat-input'), /min-height: calc\(3lh \+ 16px\);\n  max-height: 40vh;\n  field-sizing: content;\n  resize: none;/);
});

test('the owner window keeps its buttons in view while the detail scrolls, and its text cannot be selected or copied', () => {
  assert.match(rule('body.owner-window'), /display: flex;\n  flex-direction: column;/);
  assert.match(rule('body.owner-window'), /user-select: none;/);
  const detail = rule('.owner-window-detail');
  assert.match(detail, /flex: 1;\n  min-height: 0;\n  overflow-y: auto;/);
  assert.match(detail, /white-space: pre-wrap;\n  overflow-wrap: anywhere;/);
  assert.doesNotMatch(detail, /text-overflow|line-clamp|overflow: hidden/);
});

test('the owner window marks a warning with the amber text badge beside its title, not with a coloured edge', () => {
  assert.doesNotMatch(CSS, /owner-window-warning/);
  assert.doesNotMatch(rule('body.owner-window'), /border/);
  assert.match(rule('.owner-window-head'), /display: flex;\n  flex-wrap: wrap;\n  align-items: baseline;/);
  assert.match(rule('.gate-badge'), /border: 1px solid transparent;/);
  assert.match(rule('.gate-badge'), /font-size: 11px;/);
  assert.match(rule('.badge-amber'), /color: var\(--amber\);\n  border-color: var\(--amber\);/);
});

test('the terminal scrollbar thumb is the app scroll thumb color in both themes', async () => {
  const { DARK_TERMINAL_THEME, LIGHT_TERMINAL_THEME } = await import('../src/renderer/terminal/theme.ts');
  const [, light, dark] = /--scroll-thumb: light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\);/.exec(CSS)!;
  assert.equal(LIGHT_TERMINAL_THEME.scrollbarSliderActiveBackground?.toLowerCase(), light);
  assert.equal(DARK_TERMINAL_THEME.scrollbarSliderActiveBackground?.toLowerCase(), dark);
  assert.equal(LIGHT_TERMINAL_THEME.scrollbarSliderBackground?.toLowerCase(), `${light}80`);
  assert.equal(DARK_TERMINAL_THEME.scrollbarSliderBackground?.toLowerCase(), `${dark}80`);
});
