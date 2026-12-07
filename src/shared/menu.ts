export const TAB_SHORTCUT_COUNT = 9;

export const MENU_COMMANDS = [
  'toggle-diff',
  'toggle-gate-panel',
  'new-session',
  'focus-terminal',
  'previous-worktree',
  'next-worktree',
  'open-keel-setup',
  'open-preferences',
  ...Array.from({ length: TAB_SHORTCUT_COUNT }, (_, index) => `select-tab-${index + 1}` as const),
] as const;

export type MenuCommand = (typeof MENU_COMMANDS)[number];

export function isMenuCommand(value: unknown): value is MenuCommand {
  return typeof value === 'string' && (MENU_COMMANDS as readonly string[]).includes(value);
}

export function tabIndexOf(command: MenuCommand): number | null {
  const match = /^select-tab-(\d)$/.exec(command);
  return match ? Number(match[1]) - 1 : null;
}

export const THEME_CHOICES = ['system', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export const THEME_LABELS: Record<ThemeChoice, string> = { system: 'Follow System', light: 'Light', dark: 'Dark' };

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return typeof value === 'string' && (THEME_CHOICES as readonly string[]).includes(value);
}
