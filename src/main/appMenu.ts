import type { MenuItemConstructorOptions } from 'electron';
import { TAB_SHORTCUT_COUNT, type MenuCommand, type ThemeChoice } from '../shared/menu.ts';

export interface AppMenuActions {
  send(command: MenuCommand): void;
  setTheme(choice: ThemeChoice): void;
}

const THEME_LABELS: Record<ThemeChoice, string> = { system: 'Follow System', light: 'Light', dark: 'Dark' };

export function appMenuTemplate(actions: AppMenuActions, theme: ThemeChoice): MenuItemConstructorOptions[] {
  const command = (label: string, accelerator: string, name: MenuCommand): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => actions.send(name),
  });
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
        { type: 'separator' },
        { label: 'keel Setup and Updates…', click: () => actions.send('open-keel-setup') },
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
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
    },
    {
      label: 'View',
      submenu: [
        command('Toggle Diff', 'CmdOrCtrl+Shift+D', 'toggle-diff'),
        command('Toggle Gate Panel', 'CmdOrCtrl+Shift+G', 'toggle-gate-panel'),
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
        command('New Agent Terminal', 'CmdOrCtrl+T', 'new-session'),
        command('Focus Terminal', 'CmdOrCtrl+L', 'focus-terminal'),
        { type: 'separator' },
        command('Previous Worktree', 'CmdOrCtrl+Alt+Up', 'previous-worktree'),
        command('Next Worktree', 'CmdOrCtrl+Alt+Down', 'next-worktree'),
        {
          label: 'Select Tab',
          submenu: Array.from({ length: TAB_SHORTCUT_COUNT }, (_, index) =>
            command(`Tab ${index + 1}`, `CmdOrCtrl+${index + 1}`, `select-tab-${index + 1}` as MenuCommand),
          ),
        },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ];
}
