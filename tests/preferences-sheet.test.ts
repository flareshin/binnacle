import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BinaryView } from '../src/shared/ipc.ts';
import { readFileSync } from 'node:fs';
import { DEFAULT_PREFERENCES, isPreferencesPatch, terminalFontStack, type Preferences, type PreferencesPatch } from '../src/shared/preferences.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { PreferencesSheet, scrollbackChoices } = await importTsx<{
  PreferencesSheet: FunctionComponent<Record<string, unknown>> & ((props: Record<string, unknown>) => ReactElement);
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
  for (const terminalFontSize of sizes) assert.equal(isPreferencesPatch({ terminalFontSize }), true, String(terminalFontSize));
  for (const terminalScrollback of scrollbackChoices(5000)) assert.equal(isPreferencesPatch({ terminalScrollback }), true, String(terminalScrollback));
});

test('a font name is quoted into the stack with fixed fallbacks, and a name that could leave the quotes is refused', () => {
  assert.equal(terminalFontStack('JetBrains Mono'), '"JetBrains Mono", ui-monospace, Menlo, monospace');
  for (const terminalFontFamily of ['Menlo"', 'a\\b', 'Menlo, serif', ' Menlo', 'Menlo ', '', 'x'.repeat(65)]) {
    assert.equal(isPreferencesPatch({ terminalFontFamily }), false, JSON.stringify(terminalFontFamily));
  }
  for (const terminalFontFamily of ['SF Mono', 'Menlo', 'JetBrainsMono Nerd Font', 'Fira_Code-Retina', 'M. 1m']) {
    assert.equal(isPreferencesPatch({ terminalFontFamily }), true, terminalFontFamily);
  }
});

type ElementProps = Record<string, unknown> & { children?: unknown };

function elementsIn(node: unknown): Array<ReactElement<ElementProps>> {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (typeof node !== 'object' || node === null || !('props' in node)) return [];
  const element = node as ReactElement<ElementProps>;
  return [element, ...elementsIn(element.props.children)];
}

function sheetElements(preferences: Preferences, onChange: (patch: PreferencesPatch) => void): Array<ReactElement<ElementProps>> {
  return elementsIn(PreferencesSheet({ preferences, binaries: BINARIES, onChange, onDismiss: () => {} }));
}

test('picking a theme, a font size or a scrollback sends that one field, in the order of the selects', () => {
  const sent: PreferencesPatch[] = [];
  const selects = sheetElements(DEFAULT_PREFERENCES, (patch) => sent.push(patch)).filter((element) => element.type === 'select');
  assert.equal(selects.length, 3);
  const picks = ['dark', '18', '10000'];
  selects.forEach((select, index) => (select.props.onChange as (event: unknown) => void)({ target: { value: picks[index] } }));
  assert.deepEqual(sent, [{ theme: 'dark' }, { terminalFontSize: 18 }, { terminalScrollback: 10_000 }]);
});

test('a committed font name sends only the font, and Reset to defaults sends every default', () => {
  const sent: PreferencesPatch[] = [];
  const elements = sheetElements({ ...DEFAULT_PREFERENCES, terminalFontSize: 20 }, (patch) => sent.push(patch));
  const fontField = elements.find((element) => typeof element.props.onCommit === 'function');
  (fontField!.props.onCommit as (family: string) => void)('JetBrains Mono');
  const reset = elements.find((element) => element.type === 'button' && element.props.children === 'Reset to defaults');
  (reset!.props.onClick as () => void)();
  assert.deepEqual(sent, [
    { terminalFontFamily: 'JetBrains Mono' },
    { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 5000 },
  ]);
});

test('the font field commits on Enter and on leaving the field, and passes a saved name to the sheet', () => {
  const sheet = readFileSync(new URL('../src/renderer/components/PreferencesSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /<form className="field" onSubmit=\{commitOnEnter\}>/);
  assert.match(sheet, /\n        onBlur=\{commit\}\n/);
  assert.match(sheet, /const commitOnEnter = \(event: FormEvent\) => \{\n    event\.preventDefault\(\);\n    commit\(\);\n  \};/);
  assert.match(sheet, /if \(decision\.kind === 'save'\) onCommit\(decision\.family\);/);
});

test('the app opens the sheet on the open-preferences command and sends each change to main', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const requestedSheet = sheetRequestedBy\(command\);/);
  assert.match(app, /else if \(requestedSheet === 'preferences'\) setPreferencesRequested\(true\);/);
  assert.match(app, /const showPreferencesSheet = preferencesSheetOpen\(\{\n    requested: preferencesRequested,/);
  assert.match(
    app,
    /\{showPreferencesSheet && \(\n        <PreferencesSheet\n          preferences=\{preferences\}\n          binaries=\{snapshot\?\.binaries \?\? \[\]\}\n          onChange=\{\(patch\) => void api\.setPreferences\(patch\)\}\n          onDismiss=\{\(\) => setPreferencesRequested\(false\)\}\n        \/>/,
  );
});
