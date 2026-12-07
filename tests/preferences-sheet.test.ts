import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BinaryView } from '../src/shared/ipc.ts';
import { DEFAULT_PREFERENCES, isPreferences, terminalFontStack, type Preferences } from '../src/shared/preferences.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { PreferencesSheet, scrollbackChoices } = await importTsx<{
  PreferencesSheet: FunctionComponent<Record<string, unknown>>;
  scrollbackChoices: (current: number) => number[];
}>('src/renderer/components/PreferencesSheet.tsx');

const BINARIES: BinaryView[] = [
  { name: 'claude', path: '/Users/owner/.local/bin/claude', searched: [] },
  { name: 'keel', path: null, searched: ['/Users/owner/.claude/bin/keel'] },
];

function renderSheet(preferences: Preferences): string {
  const noop = () => {};
  return renderToStaticMarkup(createElement(PreferencesSheet, { preferences, binaries: BINARIES, onChange: noop, onDismiss: noop }));
}

function selectedOptions(html: string): string[] {
  return [...html.matchAll(/<option value="([^"]+)" selected="">/g)].map((match) => match[1]!);
}

test('the sheet shows the stored theme, font, size and scrollback as the current choices', () => {
  const html = renderSheet({ theme: 'dark', terminalFontFamily: 'JetBrains Mono', terminalFontSize: 16, terminalScrollback: 10_000 });
  assert.deepEqual(selectedOptions(html), ['dark', '16', '10000']);
  assert.match(html, /<input[^>]* value="JetBrains Mono"/);
  assert.match(html, /<h1[^>]*>Settings<\/h1>/);
});

test('the fixed values are shown as text with no control: binary paths and the chat permission mode', () => {
  const html = renderSheet(DEFAULT_PREFERENCES);
  assert.match(html, /claude<\/span><span class="kv-v">\/Users\/owner\/\.local\/bin\/claude</);
  assert.match(html, /keel<\/span><span class="kv-v">not found</);
  assert.match(html, /chat permission mode<\/span><span class="kv-v">default</);
  assert.equal([...html.matchAll(/<input/g)].length, 1);
  assert.equal([...html.matchAll(/<select/g)].length, 3);
});

test('Reset to defaults is disabled only while every preference is the default', () => {
  assert.match(renderSheet(DEFAULT_PREFERENCES), /<button[^>]* disabled=""[^>]*>Reset to defaults</);
  assert.doesNotMatch(renderSheet({ ...DEFAULT_PREFERENCES, terminalFontSize: 14 }), /<button[^>]* disabled=""[^>]*>Reset to defaults</);
});

test('a stored scrollback that is not a preset still appears as a choice, in order', () => {
  assert.deepEqual(scrollbackChoices(5000), [1000, 2000, 5000, 10_000, 20_000]);
  assert.deepEqual(scrollbackChoices(8000), [1000, 2000, 5000, 8000, 10_000, 20_000]);
});

test('every offered font size and scrollback choice is one main accepts', () => {
  const html = renderSheet(DEFAULT_PREFERENCES);
  const sizes = [...html.matchAll(/<option value="(\d+)"[^>]*>\d+ px</g)].map((match) => Number(match[1]));
  assert.deepEqual(sizes, [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
  for (const terminalFontSize of sizes) assert.equal(isPreferences({ ...DEFAULT_PREFERENCES, terminalFontSize }), true, String(terminalFontSize));
  for (const terminalScrollback of scrollbackChoices(5000)) assert.equal(isPreferences({ ...DEFAULT_PREFERENCES, terminalScrollback }), true, String(terminalScrollback));
});

test('a font name is quoted into the stack with fixed fallbacks, and a name that could leave the quotes is refused', () => {
  assert.equal(terminalFontStack('JetBrains Mono'), '"JetBrains Mono", ui-monospace, Menlo, monospace');
  for (const terminalFontFamily of ['Menlo"', 'a\\b', 'Menlo, serif', ' Menlo', 'Menlo ', '', 'x'.repeat(65)]) {
    assert.equal(isPreferences({ ...DEFAULT_PREFERENCES, terminalFontFamily }), false, JSON.stringify(terminalFontFamily));
  }
  for (const terminalFontFamily of ['SF Mono', 'Menlo', 'JetBrainsMono Nerd Font', 'Fira_Code-Retina', 'M. 1m']) {
    assert.equal(isPreferences({ ...DEFAULT_PREFERENCES, terminalFontFamily }), true, terminalFontFamily);
  }
});
