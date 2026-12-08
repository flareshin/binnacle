import type { MenuItemConstructorOptions } from 'electron';
import { MENU_ITEMS, TAB_SHORTCUT_COUNT, THEME_LABELS, type MenuCommand, type NamedMenuCommand, type ThemeChoice } from '../shared/menu.ts';

export interface AppMenuActions {
  send(command: MenuCommand): void;
  setTheme(choice: ThemeChoice): void;
  showInFinder(place: FinderPlace): void;
  checkForUpdates(): void;
}

export const FINDER_PLACES = ['logs', 'data', 'notices'] as const;
export type FinderPlace = (typeof FINDER_PLACES)[number];

const CHECK_FOR_UPDATES_LABEL = 'Check for Updates…';

const FINDER_PLACE_LABELS: Record<FinderPlace, string> = {
  logs: 'Show Logs in Finder',
  data: 'Show Data Folder in Finder',
  notices: 'Show Third-Party Notices in Finder',
};

export function appMenuTemplate(actions: AppMenuActions, theme: ThemeChoice): MenuItemConstructorOptions[] {
  const command = (name: NamedMenuCommand): MenuItemConstructorOptions => {
    const { label, accelerator } = MENU_ITEMS[name];
    return { label, ...(accelerator === null ? {} : { accelerator }), click: () => actions.send(name) };
  };
  const themeItem = (choice: ThemeChoice): MenuItemConstructorOptions => ({
    label: THEME_LABELS[choice],
    type: 'radio',
    checked: theme === choice,
    click: () => actions.setTheme(choice),
  });

  return [
    {
      label: 'binnacle',
      submenu: [
        { role: 'about' },
        {
          label: CHECK_FOR_UPDATES_LABEL,
          click: () => {
            actions.checkForUpdates();
            actions.send('open-preferences');
          },
        },
        { type: 'separator' },
        command('open-preferences'),
        command('open-keel-setup'),
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' }, command('find-in-chat')],
    },
    {
      label: 'View',
      submenu: [
        command('command-palette'),
        { type: 'separator' },
        command('toggle-diff'),
        command('toggle-gate-panel'),
        { type: 'separator' },
        { label: 'Theme', submenu: [themeItem('system'), themeItem('light'), themeItem('dark')] },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        command('new-session'),
        command('new-chat'),
        command('focus-terminal'),
        { type: 'separator' },
        command('previous-worktree'),
        command('next-worktree'),
        {
          label: 'Select Tab',
          submenu: Array.from({ length: TAB_SHORTCUT_COUNT }, (_, index): MenuItemConstructorOptions => ({
            label: `Tab ${index + 1}`,
            accelerator: `CmdOrCtrl+${index + 1}`,
            click: () => actions.send(`select-tab-${index + 1}` as MenuCommand),
          })),
        },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
    {
      role: 'help',
      submenu: FINDER_PLACES.map((place): MenuItemConstructorOptions => ({ label: FINDER_PLACE_LABELS[place], click: () => actions.showInFinder(place) })),
    },
  ];
}
