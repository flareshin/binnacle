import assert from 'node:assert/strict';
import test from 'node:test';
import { MENU_COMMANDS } from '../src/shared/menu.ts';
import { modalDialogOpen, tabCommandRuns, type OpenOverlays } from '../src/renderer/state/tabCommands.ts';

const NOTHING_OPEN: OpenOverlays = { appSheet: false, palette: false, preferences: false, keelSetup: false, dataDirs: false, pluginDirs: false, credentialHelper: false, overview: false, modalDialog: false };
const GUARDED = ['close-tab', 'remove-worktree', 'remove-project', 'next-tab', 'previous-tab', 'new-session', 'new-chat', 'new-shell', 'new-codex-chat', 'next-worktree', 'previous-worktree', 'next-session-needing-you', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-overview', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal'] as const;

test('the commands that act on the tabs, the selection or the view behind a sheet run when nothing covers the window', () => {
  for (const command of GUARDED) assert.equal(tabCommandRuns(command, NOTHING_OPEN), true, command);
});

test('the commands that act on the tabs, the selection or the view behind a sheet do nothing while any sheet, the command palette or Preferences is open, so nothing moves behind a sheet', () => {
  for (const overlay of Object.keys(NOTHING_OPEN) as Array<keyof OpenOverlays>) {
    for (const command of GUARDED) assert.equal(tabCommandRuns(command, { ...NOTHING_OPEN, [overlay]: true }), false, `${command} under ${overlay}`);
  }
});

test('Select Tab 1 to 9 do nothing while a sheet, the command palette or Preferences is open, and run from the palette or with nothing open', () => {
  const selectTab = Array.from({ length: 9 }, (_, index) => `select-tab-${index + 1}` as const);
  for (const command of selectTab) {
    assert.equal(tabCommandRuns(command, NOTHING_OPEN), true, command);
    assert.equal(tabCommandRuns(command, { ...NOTHING_OPEN, palette: true }, true), true, `${command} from the palette`);
    for (const overlay of Object.keys(NOTHING_OPEN) as Array<keyof OpenOverlays>) assert.equal(tabCommandRuns(command, { ...NOTHING_OPEN, [overlay]: true }), false, `${command} under ${overlay}`);
  }
});

test('a new session or a worktree step started from the command palette runs although the palette is still counted as open, but not under any other overlay', () => {
  for (const command of ['new-session', 'new-chat', 'new-shell', 'new-codex-chat', 'next-worktree', 'previous-worktree'] as const) {
    assert.equal(tabCommandRuns(command, { ...NOTHING_OPEN, palette: true }, true), true, command);
    assert.equal(tabCommandRuns(command, { ...NOTHING_OPEN, palette: true }), false, command);
    for (const overlay of Object.keys(NOTHING_OPEN).filter((key) => key !== 'palette') as Array<keyof OpenOverlays>) {
      assert.equal(tabCommandRuns(command, { ...NOTHING_OPEN, palette: true, [overlay]: true }, true), false, `${command} from the palette under ${overlay}`);
    }
  }
});

test('the window tells the guard when a command comes from the palette', async () => {
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /if \(action\.kind === 'menu'\) runMenuCommand\.current\(action\.command, true\);/);
  assert.match(app, /runMenuCommand\.current = \(command, fromPalette = false\) => \{\n\s+if \(!tabCommandRuns\(command, \{ \.\.\.openOverlays, modalDialog: modalDialogOpen\(document\) \}, fromPalette\)\) return;/);
});

test('every other menu command is left to its own handling while a sheet is open', () => {
  const everyOverlay: OpenOverlays = { appSheet: true, palette: true, preferences: true, keelSetup: true, dataDirs: true, pluginDirs: true, credentialHelper: true, overview: true, modalDialog: true };
  const others = MENU_COMMANDS.filter((command) => !(GUARDED as readonly string[]).includes(command) && !command.startsWith('select-tab-'));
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
  assert.match(app, /runMenuCommand\.current = \(command, fromPalette = false\) => \{\n\s+if \(!tabCommandRuns\(command, \{ \.\.\.openOverlays, modalDialog: modalDialogOpen\(document\) \}, fromPalette\)\) return;/);
  assert.match(app, /const openOverlays: Omit<OpenOverlays, 'modalDialog'> = \{\n\s+appSheet: sheet !== null \|\| taskSheetOpen,\n\s+palette: paletteOpen,\n\s+preferences: showPreferencesSheet,\n\s+keelSetup: Boolean\(keelSheetView\),\n\s+dataDirs: dataDirsSheetOpen,\n\s+pluginDirs: pluginDirsSheetOpen,\n\s+credentialHelper: credentialHelperSheetOpen,\n\s+overview: overviewOpen,\n\s+\};/);
  assert.match(app, /const dataDirsShell = snapshot && snapshot\.loginShell\.status !== 'reading' && !snapshot\.firstLaunch\.dataDirsConfirmed \? snapshot\.loginShell : null;\n\s+const dataDirsSheetOpen = dataDirsShell !== null;/);
  assert.match(app, /\{snapshot && dataDirsShell && \(\n\s+<DataDirsSheet loginShell=\{dataDirsShell\} /);
});

test('Close Tab closes the panel drawn over the session area before any tab, and does nothing with neither', async () => {
  const { closeTabTarget } = await import('../src/renderer/state/tabCommands.ts');
  assert.equal(closeTabTarget(true, 's1'), 'overlay-panel');
  assert.equal(closeTabTarget(true, null), 'overlay-panel');
  assert.equal(closeTabTarget(false, 's1'), 'tab');
  assert.equal(closeTabTarget(false, null), null);
});
