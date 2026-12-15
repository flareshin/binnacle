import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { MenuItemConstructorOptions } from 'electron';
import { appMenuTemplate, ShownFact, tabShortcutEnabled, type FinderPlace } from '../src/main/appMenu.ts';
import { findEnabled } from '../src/shared/menu.ts';
import type { ZoomStep } from '../src/main/windowZoom.ts';
import { MENU_COMMANDS, tabIndexOf, type MenuCommand, type ThemeChoice } from '../src/shared/menu.ts';

function flatten(items: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((item) => [item, ...flatten(Array.isArray(item.submenu) ? item.submenu : [])]);
}

function menu(theme: ThemeChoice = 'system') {
  const sent: MenuCommand[] = [];
  const themes: ThemeChoice[] = [];
  const shown: FinderPlace[] = [];
  const zooms: ZoomStep[] = [];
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
      reportProblem: () => order.push('reportProblem'),
      zoom: (step) => zooms.push(step),
    },
    theme,
  );
  return { template, items: flatten(template), sent, themes, shown, zooms, order };
}

function click(item: MenuItemConstructorOptions): void {
  (item.click as () => void)();
}

test('the top-level menus are the app menu, File, Edit, View, Window and Help', () => {
  assert.deepEqual(menu().template.map((item) => item.label ?? item.role), ['binnacle', 'File', 'Edit', 'View', 'Window', 'help']);
});

function submenuOf(label: string): MenuItemConstructorOptions[] {
  const top = menu().template.find((item) => (item.label ?? item.role) === label);
  assert.ok(top, label);
  return top.submenu as MenuItemConstructorOptions[];
}

function labelsOf(items: readonly MenuItemConstructorOptions[]): string[] {
  return items.map((item) => item.label ?? (item.role ? `role:${item.role}` : item.type ?? ''));
}

test('File holds Close Tab on Command-W, which sends close-tab to the window and closes no window itself, then Remove Worktree and Remove Project with no key', () => {
  const { template, sent } = menu();
  const file = template[1]!.submenu as MenuItemConstructorOptions[];
  assert.deepEqual(labelsOf(file), ['Close Tab', 'separator', 'Remove Worktree…', 'Remove Project…']);
  assert.deepEqual([file[2]!.accelerator, file[3]!.accelerator], [undefined, undefined]);
  assert.equal(file[0]!.accelerator, 'CmdOrCtrl+W');
  assert.equal(file[0]!.role, undefined);
  click(file[0]!);
  assert.deepEqual(sent, ['close-tab']);
  assert.ok(menu().items.every((item) => item.role !== 'close'));
});

test('Window has Show Previous Tab and Show Next Tab on Control-Tab, with Shift-Command-[ and ] as hidden second keys that send the same command', () => {
  const window = submenuOf('Window');
  assert.deepEqual(labelsOf(window), [
    'role:minimize', 'role:zoom', 'separator',
    'New Agent Terminal', 'New Chat', 'New Shell', 'New Codex Chat', 'Focus Input', 'separator',
    'Previous Worktree', 'Next Worktree', 'Next Session Needing You', 'separator',
    'Show Previous Tab', 'Show Next Tab', 'Show Previous Tab', 'Show Next Tab', 'Select Tab', 'separator',
    'role:front',
  ]);
  const tabItems = window.filter((item) => item.label === 'Show Previous Tab' || item.label === 'Show Next Tab');
  assert.deepEqual(tabItems.map((item) => [item.label, item.accelerator, item.visible ?? true]), [
    ['Show Previous Tab', 'Control+Shift+Tab', true],
    ['Show Next Tab', 'Control+Tab', true],
    ['Show Previous Tab', 'CmdOrCtrl+Shift+[', false],
    ['Show Next Tab', 'CmdOrCtrl+Shift+]', false],
  ]);
  assert.ok(tabItems.filter((item) => item.visible === false).every((item) => item.acceleratorWorksWhenHidden === true));
  const { items, sent } = menu();
  for (const item of items.filter((candidate) => candidate.label === 'Show Previous Tab' || candidate.label === 'Show Next Tab')) click(item);
  assert.deepEqual(sent, ['previous-tab', 'next-tab', 'previous-tab', 'next-tab']);
});

test('the app menu has About, Services and Hide, Hide Others and Show All in the standard order', () => {
  assert.deepEqual(labelsOf(submenuOf('binnacle')), [
    'role:about', 'Check for Updates…', 'separator',
    'Settings…', 'keel Setup and Updates…', 'separator',
    'role:services', 'separator',
    'role:hide', 'role:hideOthers', 'role:unhide', 'separator',
    'role:quit',
  ]);
});

test('View has Actual Size, Zoom In and Zoom Out on Command-0, = and -, which zoom through main and use no zoom role', () => {
  const view = submenuOf('View');
  assert.deepEqual(labelsOf(view), [
    'Command Palette…', 'Show Overview', 'separator',
    'Toggle Diff', 'Toggle Side Panel', 'Show Gate', 'Show Delivery', 'Show Artifacts', 'separator',
    'Actual Size', 'Zoom In', 'Zoom Out', 'separator',
    'Theme', 'separator',
    'role:togglefullscreen',
  ]);
  const { items, zooms, sent } = menu();
  const zoomItems = items.filter((item) => item.label === 'Actual Size' || item.label === 'Zoom In' || item.label === 'Zoom Out');
  assert.deepEqual(zoomItems.map((item) => [item.label, item.accelerator, item.role]), [
    ['Actual Size', 'CmdOrCtrl+0', undefined],
    ['Zoom In', 'CmdOrCtrl+=', undefined],
    ['Zoom Out', 'CmdOrCtrl+-', undefined],
  ]);
  for (const item of zoomItems) click(item);
  assert.deepEqual(zooms, ['reset', 'in', 'out']);
  assert.deepEqual(sent, []);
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
    'about', 'services', 'hide', 'hideOthers', 'unhide', 'quit',
    'undo', 'redo', 'cut', 'copy', 'paste', 'selectAll',
    'togglefullscreen',
    'minimize', 'zoom', 'front',
    'help',
  ]);
});

test('every clicked item only sends one known command, sets the theme, zooms, shows a place in Finder, reports a problem or checks for updates; nothing names approve, push or merge', () => {
  const { items, sent, themes, shown, zooms, order } = menu();
  for (const item of items) {
    assert.doesNotMatch(`${item.label ?? ''} ${String(item.role ?? '')} ${item.accelerator ?? ''}`, /approve|push|merge/i);
    if (item.click) click(item);
  }
  assert.deepEqual([...sent].sort(), [...MENU_COMMANDS, 'open-preferences', 'next-tab', 'previous-tab'].sort());
  assert.equal(order.filter((entry) => entry === 'checkForUpdates').length, 1);
  assert.equal(order.filter((entry) => entry === 'reportProblem').length, 1);
  assert.deepEqual(zooms, ['reset', 'in', 'out']);
  assert.deepEqual(themes, ['system', 'light', 'dark']);
  assert.deepEqual(shown, ['logs', 'data', 'notices']);
});

test('Help has Report a Problem, then shows the log, the data folder and the third-party notices in Finder', () => {
  const { template, shown, order, sent } = menu();
  const help = template.at(-1)!;
  assert.equal(help.role, 'help');
  const entries = help.submenu as MenuItemConstructorOptions[];
  assert.deepEqual(labelsOf(entries), ['Report a Problem…', 'separator', 'Show Logs in Finder', 'Show Data Folder in Finder', 'Show Third-Party Notices in Finder']);
  click(entries[3]!);
  assert.deepEqual(shown, ['data']);
  click(entries[0]!);
  assert.deepEqual(order, ['reportProblem']);
  assert.deepEqual(sent, []);
  assert.ok(entries.every((item) => item.accelerator === undefined && item.role === undefined));
});

test('the shortcuts follow UI-DESIGN §8', () => {
  const { items } = menu();
  const accelerators = Object.fromEntries(items.filter((item) => item.accelerator && item.visible !== false).map((item) => [item.label, item.accelerator]));
  assert.deepEqual(accelerators, {
    'Settings…': 'CmdOrCtrl+,',
    'Toggle Diff': 'CmdOrCtrl+Shift+D',
    'Toggle Side Panel': 'CmdOrCtrl+Shift+G',
    'Show Gate': 'CmdOrCtrl+Alt+1',
    'Show Delivery': 'CmdOrCtrl+Alt+2',
    'Show Artifacts': 'CmdOrCtrl+Alt+3',
    'Command Palette…': 'CmdOrCtrl+Shift+P',
    'Show Overview': 'CmdOrCtrl+Shift+O',
    'Find…': 'CmdOrCtrl+F',
    'New Agent Terminal': 'CmdOrCtrl+T',
    'New Chat': 'CmdOrCtrl+Shift+T',
    'New Shell': 'CmdOrCtrl+Alt+T',
    'New Codex Chat': 'CmdOrCtrl+Alt+Shift+T',
    'Focus Input': 'CmdOrCtrl+L',
    'Previous Worktree': 'CmdOrCtrl+Alt+Up',
    'Next Worktree': 'CmdOrCtrl+Alt+Down',
    'Next Session Needing You': 'CmdOrCtrl+J',
    'Close Tab': 'CmdOrCtrl+W',
    'Actual Size': 'CmdOrCtrl+0',
    'Zoom In': 'CmdOrCtrl+=',
    'Zoom Out': 'CmdOrCtrl+-',
    'Tab 1': 'CmdOrCtrl+1', 'Tab 2': 'CmdOrCtrl+2', 'Tab 3': 'CmdOrCtrl+3', 'Tab 4': 'CmdOrCtrl+4', 'Tab 5': 'CmdOrCtrl+5',
    'Tab 6': 'CmdOrCtrl+6', 'Tab 7': 'CmdOrCtrl+7', 'Tab 8': 'CmdOrCtrl+8', 'Tab 9': 'CmdOrCtrl+9',
    'Show Previous Tab': 'Control+Shift+Tab',
    'Show Next Tab': 'Control+Tab',
  });
  const hidden = Object.fromEntries(items.filter((item) => item.visible === false).map((item) => [item.label, item.accelerator]));
  assert.deepEqual(hidden, { 'Show Previous Tab': 'CmdOrCtrl+Shift+[', 'Show Next Tab': 'CmdOrCtrl+Shift+]' });
  const shortcuts = new Map<string, string>();
  for (const item of items.filter((candidate) => candidate.accelerator)) {
    const key = String(item.accelerator);
    assert.equal(shortcuts.get(key), undefined, `${key} is used by ${shortcuts.get(key)} and ${item.label}`);
    shortcuts.set(key, String(item.label));
  }
  const MACOS_RESERVED = ['CmdOrCtrl+H', 'CmdOrCtrl+Alt+H', 'CmdOrCtrl+M', 'CmdOrCtrl+Q', 'CmdOrCtrl+Shift+Q', 'CmdOrCtrl+Space', 'CmdOrCtrl+Tab', 'CmdOrCtrl+`', 'CmdOrCtrl+Alt+D', 'CmdOrCtrl+Alt+Escape', 'Control+CmdOrCtrl+F', 'Control+CmdOrCtrl+Q', 'Control+CmdOrCtrl+Space', 'CmdOrCtrl+Shift+3', 'CmdOrCtrl+Shift+4', 'CmdOrCtrl+Shift+5', 'CmdOrCtrl+Shift+/'];
  assert.deepEqual(MACOS_RESERVED.filter((key) => shortcuts.has(key)), []);
  assert.equal(tabIndexOf('select-tab-1'), 0);
  assert.equal(tabIndexOf('select-tab-9'), 8);
  assert.equal(tabIndexOf('toggle-diff'), null);
});

test('Show Gate, Show Delivery and Show Artifacts sit under Toggle Side Panel and each sends its own command', () => {
  const { items, sent } = menu();
  for (const label of ['Show Gate', 'Show Delivery', 'Show Artifacts']) click(items.find((item) => item.label === label)!);
  assert.deepEqual(sent, ['show-gate', 'show-delivery', 'show-artifacts']);
});

test('the theme radio marks the current choice', () => {
  const checked = menu('dark').items.filter((item) => item.type === 'radio' && item.checked).map((item) => item.label);
  assert.deepEqual(checked, ['Dark']);
});

const MAIN_DIR = path.join(import.meta.dirname, '../src/main');
const MAIN_SOURCE = readFileSync(path.join(MAIN_DIR, 'index.ts'), 'utf8');

test('Report a Problem opens the link main builds from its own version facts, and it is the only external open in main', () => {
  assert.match(MAIN_SOURCE, /reportProblem: \(\) => openProblemReport\(log\)/);
  assert.match(MAIN_SOURCE, /problemReportUrl\(\{ appVersion: app\.getVersion\(\), macosVersion: process\.getSystemVersion\(\), arch: process\.arch \}\)/);
  const opens = readdirSync(MAIN_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) => (readFileSync(path.join(MAIN_DIR, file), 'utf8').match(/shell\.openExternal\(/g) ?? []).map(() => file));
  assert.deepEqual(opens, ['index.ts']);
  const opener = MAIN_SOURCE.slice(MAIN_SOURCE.indexOf('function openProblemReport('));
  assert.match(opener.slice(0, opener.indexOf('\n}\n')), /shell\.openExternal\(url\)\.catch\(/);
});

test('the window still refuses every page-opened window and every navigation', () => {
  assert.match(MAIN_SOURCE, /contents\.setWindowOpenHandler\(\(\{ url \}\) => \{\n\s+log\('window\.open_denied', \{ url \}\);\n\s+return \{ action: 'deny' \};\n\s+\}\);/);
  assert.match(MAIN_SOURCE, /contents\.on\('will-navigate', \(event\) => \{\n\s+log\('window\.navigation_denied', \{ url: event\.url \}\);\n\s+event\.preventDefault\(\);\n\s+\}\);/);
});

test('zoom acts on the main window only, never on the focused window, and the About panel takes the package facts', () => {
  assert.match(MAIN_SOURCE, /zoom: \(step\) => zoomMainWindow\(currentWindow\(\), step, log\)/);
  assert.doesNotMatch(MAIN_SOURCE, /getFocusedWindow|getFocusedWebContents/);
  assert.match(MAIN_SOURCE, /app\.setAboutPanelOptions\(aboutPanelOptions\(app\.getName\(\), app\.getVersion\(\), readPackageJson\(log\)\)\);/);
});

test('Select Tab enables only the numbers that have a tab, and every number while main does not know which worktree is shown', () => {
  const noop = () => undefined;
  const actions = { send: noop, setTheme: noop, showInFinder: noop, checkForUpdates: noop, reportProblem: noop, zoom: noop };
  const enabledTabs = (shownTabCount?: number | null) =>
    flatten(shownTabCount === undefined ? appMenuTemplate(actions, 'system') : appMenuTemplate(actions, 'system', shownTabCount))
      .filter((item) => /^Tab \d$/.test(String(item.label)) && item.enabled !== false)
      .map((item) => item.label);
  assert.deepEqual(enabledTabs(2), ['Tab 1', 'Tab 2']);
  assert.deepEqual(enabledTabs(0), []);
  assert.deepEqual(enabledTabs(12).length, 9);
  assert.deepEqual(enabledTabs(null).length, 9);
  assert.deepEqual(enabledTabs().length, 9);
  assert.equal(tabShortcutEnabled(3, 3), true);
  assert.equal(tabShortcutEnabled(4, 3), false);
  assert.equal(tabShortcutEnabled(9, null), true);
});

test('Find is disabled while the shown worktree has no tab to search, and enabled with a tab or while main does not know which worktree is shown', () => {
  const noop = () => undefined;
  const actions = { send: noop, setTheme: noop, showInFinder: noop, checkForUpdates: noop, reportProblem: noop, zoom: noop };
  const find = (shownTabCount: number | null) => flatten(appMenuTemplate(actions, 'system', shownTabCount)).find((item) => item.label === 'Find…');
  assert.equal(find(0)?.enabled, false);
  assert.equal(find(1)?.enabled, true);
  assert.equal(find(null)?.enabled, true);
  assert.equal(find(1)?.accelerator, 'CmdOrCtrl+F');
  assert.deepEqual([findEnabled(0), findEnabled(3), findEnabled(null)], [false, true, true]);
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.ok(css.includes(".session-tab > button[role='tab'] {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  padding: 0 5px 0 9px;"), 'the 2px inset focus ring needs room beside the last glyph');
});

test('the shown tab count asks for a new menu only when the count changes, and main feeds it from the controller on selection, session state and app changes', () => {
  let menus = 0;
  const shown = new ShownFact<number>(() => void menus++);
  assert.equal(shown.fact, null);
  shown.show(null);
  assert.equal(menus, 0);
  shown.show(2);
  assert.deepEqual([shown.fact, menus], [2, 1]);
  shown.show(2);
  assert.equal(menus, 1);
  shown.show(null);
  assert.deepEqual([shown.fact, menus], [null, 2]);
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes('  const shownTabs = new ShownFact<number>(install);\n  const shownRemovals = new ShownFact<ShownRemovals>(install);\n  install();\n  return { applyTheme, showTabCount: (count) => shownTabs.show(count), showRemovals: (removals) => shownRemovals.show(removals) };\n'));
  assert.ok(main.includes('      theme,\n      shownTabs.fact,\n      shownRemovals.fact,\n    );'));
  assert.ok(main.includes('  const showShownWorktree = () => {\n    showCurrentTabCount();\n    showRemovals(controller.shownRemovals());\n  };\n'));
  assert.ok(main.includes('    shownWorktreeChanged: showShownWorktree,\n'));
  assert.ok(main.includes('  const showCurrentTabCount = () => showTabCount(controller.shownTabCount());\n'));
  assert.ok(main.includes('        refreshDockBadge();\n        showShownWorktree();\n        if (state.phase ==='));
});

test('Remove Worktree is enabled for a worktree git can remove or while main does not know what is shown, Remove Project whenever a project is listed; each only sends its command', () => {
  const sent: string[] = [];
  const noop = () => undefined;
  const actions = { send: (command: string) => void sent.push(command), setTheme: noop, showInFinder: noop, checkForUpdates: noop, reportProblem: noop, zoom: noop };
  const removals = (shown?: 'worktree-and-project' | 'project' | 'none' | null) => {
    const items = flatten(shown === undefined ? appMenuTemplate(actions, 'system') : appMenuTemplate(actions, 'system', null, shown));
    return ['Remove Worktree…', 'Remove Project…'].map((label) => items.find((item) => item.label === label)!);
  };
  const enabled = (shown?: 'worktree-and-project' | 'project' | 'none' | null) => removals(shown).map((item) => item.enabled);
  assert.deepEqual(enabled('worktree-and-project'), [true, true]);
  assert.deepEqual(enabled('project'), [false, true]);
  assert.deepEqual(enabled('none'), [false, false]);
  assert.deepEqual(enabled(null), [true, true]);
  assert.deepEqual(enabled(), [true, true]);
  for (const item of removals('worktree-and-project')) click(item);
  assert.deepEqual(sent, ['remove-worktree', 'remove-project']);

  let menus = 0;
  const shown = new ShownFact<'worktree-and-project' | 'project' | 'none'>(() => void menus++);
  shown.show('project');
  shown.show('project');
  shown.show('none');
  assert.deepEqual([shown.fact, menus], ['none', 2]);
});
