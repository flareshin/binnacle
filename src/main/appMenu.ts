import type { MenuItemConstructorOptions } from 'electron';
import { findEnabled, MENU_ITEMS, removeProjectEnabled, removeWorktreeEnabled, SECOND_ACCELERATORS, TAB_SHORTCUT_COUNT, THEME_LABELS, type MenuCommand, type NamedMenuCommand, type ShownRemovals, type ThemeChoice } from '../shared/menu.ts';
import type { ZoomStep } from './windowZoom.ts';

export interface AppMenuActions {
  send(command: MenuCommand): void;
  setTheme(choice: ThemeChoice): void;
  showInFinder(place: FinderPlace): void;
  checkForUpdates(): void;
  reportProblem(): void;
  zoom(step: ZoomStep): void;
}

export const FINDER_PLACES = ['logs', 'data', 'notices'] as const;
export type FinderPlace = (typeof FINDER_PLACES)[number];

const CHECK_FOR_UPDATES_LABEL = 'Check for Updates…';
const REPORT_PROBLEM_LABEL = 'Report a Problem…';

const FINDER_PLACE_LABELS: Record<FinderPlace, string> = {
  logs: 'Show Logs in Finder',
  data: 'Show Data Folder in Finder',
  notices: 'Show Third-Party Notices in Finder',
};

const ZOOM_ITEMS: ReadonlyArray<{ step: ZoomStep; label: string; accelerator: string }> = [
  { step: 'reset', label: 'Actual Size', accelerator: 'CmdOrCtrl+0' },
  { step: 'in', label: 'Zoom In', accelerator: 'CmdOrCtrl+=' },
  { step: 'out', label: 'Zoom Out', accelerator: 'CmdOrCtrl+-' },
];

export function tabShortcutEnabled(tabNumber: number, shownTabCount: number | null): boolean {
  return shownTabCount === null || tabNumber <= shownTabCount;
}

export class ShownFact<Fact extends number | string> {
  #fact: Fact | null = null;
  readonly #changed: () => void;

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  get fact(): Fact | null {
    return this.#fact;
  }

  show(fact: Fact | null): void {
    if (fact === this.#fact) return;
    this.#fact = fact;
    this.#changed();
  }
}

export function appMenuTemplate(actions: AppMenuActions, theme: ThemeChoice, shownTabCount: number | null = null, shownRemovals: ShownRemovals | null = null): MenuItemConstructorOptions[] {
  const command = (name: NamedMenuCommand): MenuItemConstructorOptions => {
    const { label, accelerator } = MENU_ITEMS[name];
    return { label, ...(accelerator === null ? {} : { accelerator }), click: () => actions.send(name) };
  };
  const secondKey = (name: NamedMenuCommand): MenuItemConstructorOptions => ({
    label: MENU_ITEMS[name].label,
    accelerator: SECOND_ACCELERATORS[name],
    visible: false,
    acceleratorWorksWhenHidden: true,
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
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [command('close-tab'), { type: 'separator' }, { ...command('remove-worktree'), enabled: removeWorktreeEnabled(shownRemovals) }, { ...command('remove-project'), enabled: removeProjectEnabled(shownRemovals) }],
    },
    {
      label: 'Edit',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' }, { ...command('find-in-chat'), enabled: findEnabled(shownTabCount) }],
    },
    {
      label: 'View',
      submenu: [
        command('command-palette'),
        command('show-overview'),
        { type: 'separator' },
        command('toggle-diff'),
        command('toggle-gate-panel'),
        command('show-gate'),
        command('show-delivery'),
        command('show-artifacts'),
        { type: 'separator' },
        ...ZOOM_ITEMS.map(({ step, label, accelerator }): MenuItemConstructorOptions => ({ label, accelerator, click: () => actions.zoom(step) })),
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
        command('new-shell'),
        command('new-codex-chat'),
        command('focus-terminal'),
        { type: 'separator' },
        command('previous-worktree'),
        command('next-worktree'),
        command('next-session-needing-you'),
        { type: 'separator' },
        command('previous-tab'),
        command('next-tab'),
        secondKey('previous-tab'),
        secondKey('next-tab'),
        {
          label: 'Select Tab',
          submenu: Array.from({ length: TAB_SHORTCUT_COUNT }, (_, index): MenuItemConstructorOptions => ({
            label: `Tab ${index + 1}`,
            accelerator: `CmdOrCtrl+${index + 1}`,
            enabled: tabShortcutEnabled(index + 1, shownTabCount),
            click: () => actions.send(`select-tab-${index + 1}` as MenuCommand),
          })),
        },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
    {
      role: 'help',
      submenu: [
        { label: REPORT_PROBLEM_LABEL, click: () => actions.reportProblem() },
        { type: 'separator' },
        ...FINDER_PLACES.map((place): MenuItemConstructorOptions => ({ label: FINDER_PLACE_LABELS[place], click: () => actions.showInFinder(place) })),
      ],
    },
  ];
}
