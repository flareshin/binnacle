import assert from 'node:assert/strict';
import test from 'node:test';
import { MENU_COMMANDS } from '../src/shared/menu.ts';
import { modalDialogOpen, tabCommandRuns, type OpenOverlays } from '../src/renderer/state/tabCommands.ts';

const NOTHING_OPEN: OpenOverlays = { appSheet: false, palette: false, preferences: false, keelSetup: false, dataDirs: false, pluginDirs: false, credentialHelper: false, modalDialog: false };
const TAB_COMMANDS = ['close-tab', 'next-tab', 'previous-tab'] as const;

test('Close Tab and next and previous tab run when nothing covers the window', () => {
  for (const command of TAB_COMMANDS) assert.equal(tabCommandRuns(command, NOTHING_OPEN), true, command);
});

test('Close Tab and next and previous tab do nothing while any sheet, the command palette or Preferences is open', () => {
  for (const overlay of Object.keys(NOTHING_OPEN) as Array<keyof OpenOverlays>) {
    for (const command of TAB_COMMANDS) assert.equal(tabCommandRuns(command, { ...NOTHING_OPEN, [overlay]: true }), false, `${command} under ${overlay}`);
  }
});

test('every other menu command is left to its own handling while a sheet is open', () => {
  const everyOverlay: OpenOverlays = { appSheet: true, palette: true, preferences: true, keelSetup: true, dataDirs: true, pluginDirs: true, credentialHelper: true, modalDialog: true };
  const others = MENU_COMMANDS.filter((command) => !(TAB_COMMANDS as readonly string[]).includes(command));
  assert.ok(others.length > 0);
  for (const command of others) assert.equal(tabCommandRuns(command, everyOverlay), true, command);
});

test('any modal dialog in the page counts as open, such as the full tool output viewer a chat draws itself', () => {
  const asked: string[] = [];
  const page = (found: boolean) => ({ querySelector: (selector: string) => (asked.push(selector), found ? ({} as Element) : null) });
  assert.equal(modalDialogOpen(page(true)), true);
  assert.equal(modalDialogOpen(page(false)), false);
  assert.deepEqual(asked, ['dialog:modal', 'dialog:modal']);
});

test('the window checks the open sheets and any modal dialog before any menu command, and names every sheet it draws with the condition it is drawn under', async () => {
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /runMenuCommand\.current = \(command\) => \{\n\s+if \(!tabCommandRuns\(command, \{ \.\.\.openOverlays, modalDialog: modalDialogOpen\(document\) \}\)\) return;/);
  assert.match(app, /const openOverlays: Omit<OpenOverlays, 'modalDialog'> = \{\n\s+appSheet: sheet !== null,\n\s+palette: paletteOpen,\n\s+preferences: showPreferencesSheet,\n\s+keelSetup: Boolean\(keelSheetView\),\n\s+dataDirs: dataDirsSheetOpen,\n\s+pluginDirs: pluginDirsSheetOpen,\n\s+credentialHelper: credentialHelperSheetOpen,\n\s+\};/);
  assert.match(app, /const dataDirsShell = snapshot && snapshot\.loginShell\.status !== 'reading' && !snapshot\.firstLaunch\.dataDirsConfirmed \? snapshot\.loginShell : null;\n\s+const dataDirsSheetOpen = dataDirsShell !== null;/);
  assert.match(app, /\{snapshot && dataDirsShell && \(\n\s+<DataDirsSheet loginShell=\{dataDirsShell\} /);
});
