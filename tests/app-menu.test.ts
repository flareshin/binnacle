import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItemConstructorOptions } from 'electron';
import { appMenuTemplate, type FinderPlace } from '../src/main/appMenu.ts';
import { MENU_COMMANDS, tabIndexOf, type MenuCommand, type ThemeChoice } from '../src/shared/menu.ts';

function flatten(items: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((item) => [item, ...flatten(Array.isArray(item.submenu) ? item.submenu : [])]);
}

function menu(theme: ThemeChoice = 'system') {
  const sent: MenuCommand[] = [];
  const themes: ThemeChoice[] = [];
  const shown: FinderPlace[] = [];
  const order: string[] = [];
  const template = appMenuTemplate(
    {
      send: (command) => {
        sent.push(command);
        order.push(`send ${command}`);
      },
      setTheme: (choice) => themes.push(choice),
      showInFinder: (place) => shown.push(place),
      checkForUpdates: () => order.push('checkForUpdates'),
    },
    theme,
  );
  return { template, items: flatten(template), sent, themes, shown, order };
}

function click(item: MenuItemConstructorOptions): void {
  (item.click as () => void)();
}

test('the top-level menus are the app menu, Edit, View, Window and Help', () => {
  assert.deepEqual(menu().template.map((item) => item.label ?? item.role), ['binnacle', 'Edit', 'View', 'Window', 'help']);
});

test('the app menu opens the keel sheet in every keel state, so Check again and the update text stay reachable', () => {
  const { template, sent } = menu();
  const appItems = template[0]!.submenu as MenuItemConstructorOptions[];
  const keelItem = appItems.find((item) => item.label === 'keel Setup and Updates…');
  assert.ok(keelItem);
  click(keelItem);
  assert.deepEqual(sent, ['open-keel-setup']);
});

test('Check for Updates sits directly under About and runs one check, then opens Settings', () => {
  const { template, order } = menu();
  const appItems = template[0]!.submenu as MenuItemConstructorOptions[];
  assert.equal(appItems[0]!.role, 'about');
  const checkItem = appItems[1]!;
  assert.equal(checkItem.label, 'Check for Updates…');
  assert.equal(checkItem.accelerator, undefined);
  click(checkItem);
  assert.deepEqual(order, ['checkForUpdates', 'send open-preferences']);
});

test('roles are only standard ones: no reload, no developer tools, and Edit has copy and paste for the terminal', () => {
  const roles = menu().items.flatMap((item) => (item.role ? [item.role] : []));
  assert.deepEqual(roles, [
    'about', 'hide', 'hideOthers', 'unhide', 'quit',
    'undo', 'redo', 'cut', 'copy', 'paste', 'selectAll',
    'togglefullscreen',
    'minimize', 'zoom', 'front',
    'help',
  ]);
});

test('every clicked item only sends one known command, sets the theme, shows a place in Finder or checks for updates; nothing names approve, push or merge', () => {
  const { items, sent, themes, shown, order } = menu();
  for (const item of items) {
    assert.doesNotMatch(`${item.label ?? ''} ${String(item.role ?? '')} ${item.accelerator ?? ''}`, /approve|push|merge/i);
    if (item.click) click(item);
  }
  assert.deepEqual([...sent].sort(), [...MENU_COMMANDS, 'open-preferences'].sort());
  assert.equal(order.filter((entry) => entry === 'checkForUpdates').length, 1);
  assert.deepEqual(themes, ['system', 'light', 'dark']);
  assert.deepEqual(shown, ['logs', 'data', 'notices']);
});

test('Help shows the log, the data folder and the third-party notices in Finder and opens nothing itself', () => {
  const { template, shown } = menu();
  const help = template.at(-1)!;
  assert.equal(help.role, 'help');
  const entries = help.submenu as MenuItemConstructorOptions[];
  assert.deepEqual(entries.map((item) => item.label), ['Show Logs in Finder', 'Show Data Folder in Finder', 'Show Third-Party Notices in Finder']);
  click(entries[1]!);
  assert.deepEqual(shown, ['data']);
  assert.ok(entries.every((item) => item.accelerator === undefined && item.role === undefined));
});

test('the shortcuts follow UI-DESIGN §8', () => {
  const { items } = menu();
  const accelerators = Object.fromEntries(items.filter((item) => item.accelerator).map((item) => [item.label, item.accelerator]));
  assert.deepEqual(accelerators, {
    'Settings…': 'CmdOrCtrl+,',
    'Toggle Diff': 'CmdOrCtrl+Shift+D',
    'Toggle Gate Panel': 'CmdOrCtrl+Shift+G',
    'Command Palette…': 'CmdOrCtrl+Shift+P',
    'Find in Chat…': 'CmdOrCtrl+F',
    'New Agent Terminal': 'CmdOrCtrl+T',
    'New Chat': 'CmdOrCtrl+Shift+T',
    'Focus Terminal': 'CmdOrCtrl+L',
    'Previous Worktree': 'CmdOrCtrl+Alt+Up',
    'Next Worktree': 'CmdOrCtrl+Alt+Down',
    'Tab 1': 'CmdOrCtrl+1', 'Tab 2': 'CmdOrCtrl+2', 'Tab 3': 'CmdOrCtrl+3', 'Tab 4': 'CmdOrCtrl+4', 'Tab 5': 'CmdOrCtrl+5',
    'Tab 6': 'CmdOrCtrl+6', 'Tab 7': 'CmdOrCtrl+7', 'Tab 8': 'CmdOrCtrl+8', 'Tab 9': 'CmdOrCtrl+9',
  });
  assert.equal(tabIndexOf('select-tab-1'), 0);
  assert.equal(tabIndexOf('select-tab-9'), 8);
  assert.equal(tabIndexOf('toggle-diff'), null);
});

test('the theme radio marks the current choice', () => {
  const checked = menu('dark').items.filter((item) => item.type === 'radio' && item.checked).map((item) => item.label);
  assert.deepEqual(checked, ['Dark']);
});
