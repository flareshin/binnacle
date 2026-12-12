import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MENU_COMMANDS } from '../src/shared/menu.ts';
import { fontFamilyCommit, preferencesSheetOpen, savedFontButtonLabel, selectPatch, sheetRequestedBy } from '../src/renderer/state/preferencesSheet.ts';
import { applyTerminalAppearance, terminalAppearance } from '../src/renderer/terminal/appearance.ts';

test('only the two sheet commands ask for a sheet, each for its own', () => {
  assert.equal(sheetRequestedBy('open-preferences'), 'preferences');
  assert.equal(sheetRequestedBy('open-keel-setup'), 'keel-setup');
  const others = MENU_COMMANDS.filter((command) => command !== 'open-preferences' && command !== 'open-keel-setup');
  assert.equal(others.length, 28);
  for (const command of others) assert.equal(sheetRequestedBy(command), null, command);
});

test('the Settings sheet opens only when asked for, after the data directories are confirmed and with no other sheet up', () => {
  assert.equal(preferencesSheetOpen({ requested: true, dataDirsConfirmed: true, anotherSheetOpen: false }), true);
  assert.equal(preferencesSheetOpen({ requested: false, dataDirsConfirmed: true, anotherSheetOpen: false }), false);
  assert.equal(preferencesSheetOpen({ requested: true, dataDirsConfirmed: false, anotherSheetOpen: false }), false);
  assert.equal(preferencesSheetOpen({ requested: true, dataDirsConfirmed: true, anotherSheetOpen: true }), false);
});

test('a select change becomes a one-field change with the typed value; an unknown theme changes nothing', () => {
  assert.deepEqual(selectPatch('theme', 'dark'), { theme: 'dark' });
  assert.equal(selectPatch('theme', 'sepia'), null);
  assert.deepEqual(selectPatch('terminalFontSize', '16'), { terminalFontSize: 16 });
  assert.deepEqual(selectPatch('terminalScrollback', '10000'), { terminalScrollback: 10000 });
});

test('a typed font name is trimmed and saved only when it is a valid name that differs from the stored one', () => {
  assert.deepEqual(fontFamilyCommit('  JetBrains Mono ', 'SF Mono'), { kind: 'save', family: 'JetBrains Mono' });
  assert.deepEqual(fontFamilyCommit(' SF Mono', 'SF Mono'), { kind: 'unchanged' });
  assert.deepEqual(fontFamilyCommit('Menlo", serif', 'SF Mono'), { kind: 'rejected' });
  assert.deepEqual(fontFamilyCommit('   ', 'SF Mono'), { kind: 'rejected' });
});

test('preferences map to the terminal font stack, size, scrollback and screen reader mode', () => {
  assert.deepEqual(terminalAppearance({ theme: 'dark', terminalFontFamily: 'Menlo', terminalFontSize: 15, terminalScrollback: 2000, terminalScreenReader: true, checkForUpdates: true, noticeSound: true, editor: 'none' }), {
    fontFamily: '"Menlo", ui-monospace, Menlo, "Symbols Nerd Font Mono", "MesloLGS NF", "MesloLGS Nerd Font Mono", monospace',
    fontSize: 15,
    scrollback: 2000,
    screenReaderMode: true,
  });
});

test('an open terminal takes the new font, size, scrollback and screen reader mode, and is refitted only while its host has a width', () => {
  const appearance = { fontFamily: '"Menlo", ui-monospace, Menlo, "Symbols Nerd Font Mono", "MesloLGS NF", "MesloLGS Nerd Font Mono", monospace', fontSize: 18, scrollback: 10_000, screenReaderMode: true };
  const shown = { options: { fontFamily: '"SF Mono", ui-monospace, Menlo, "Symbols Nerd Font Mono", "MesloLGS NF", "MesloLGS Nerd Font Mono", monospace', fontSize: 13, scrollback: 5000, screenReaderMode: false } };
  let refits = 0;
  applyTerminalAppearance(shown, appearance, 640, () => void refits++);
  assert.deepEqual(shown.options, appearance);
  assert.equal(refits, 1);

  const hidden = { options: { fontFamily: '"SF Mono", ui-monospace, Menlo, "Symbols Nerd Font Mono", "MesloLGS NF", "MesloLGS Nerd Font Mono", monospace', fontSize: 13, scrollback: 5000, screenReaderMode: false } };
  applyTerminalAppearance(hidden, appearance, 0, () => void refits++);
  assert.deepEqual(hidden.options, appearance);
  assert.equal(refits, 1);
});

function rendererSource(file: string): string {
  return readFileSync(new URL(`../src/renderer/${file}`, import.meta.url), 'utf8');
}

test('an open terminal view re-applies its appearance whenever the stored font, size, scrollback or screen reader mode changes', () => {
  const view = rendererSource('terminal/TerminalView.tsx');
  assert.ok(view.includes('  const { fontFamily, fontSize, scrollback, screenReaderMode } = terminalAppearance(preferences);'));
  assert.ok(
    view.includes(
      [
        '  useEffect(() => {',
        '    const terminal = terminalRef.current;',
        '    if (!terminal) return;',
        '    applyTerminalAppearance(terminal, { fontFamily, fontSize, scrollback, screenReaderMode }, hostRef.current?.offsetWidth ?? 0, () => fitRef.current?.());',
        '  }, [fontFamily, fontSize, scrollback, screenReaderMode]);',
      ].join('\n'),
    ),
  );
});

test('the stored preferences reach every terminal view and the size measured for a new terminal', () => {
  assert.ok(rendererSource('App.tsx').includes('  const preferences = snapshot?.preferences ?? DEFAULT_PREFERENCES;'));
  assert.match(rendererSource('App.tsx'), /<SessionArea\n(?: {12}[^\n]*\n)*? {12}preferences=\{preferences\}\n/);
  const area = rendererSource('components/SessionArea.tsx');
  assert.match(area, /<TerminalView [^\n]* preferences=\{props\.preferences\} /);
  assert.ok(area.includes('measureTerminalSize(measureRef.current, terminalAppearance(props.preferences))'));
});

test('the button under a rejected font name names the saved font it puts back', () => {
  assert.equal(savedFontButtonLabel('SF Mono'), 'Use SF Mono');
});
