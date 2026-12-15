export const TAB_SHORTCUT_COUNT = 9;

export const MENU_ITEMS = {
  'toggle-diff': { label: 'Toggle Diff', accelerator: 'CmdOrCtrl+Shift+D' },
  'toggle-gate-panel': { label: 'Toggle Side Panel', accelerator: 'CmdOrCtrl+Shift+G' },
  'show-overview': { label: 'Show Overview', accelerator: 'CmdOrCtrl+Shift+O' },
  'show-gate': { label: 'Show Gate', accelerator: 'CmdOrCtrl+Alt+1' },
  'show-delivery': { label: 'Show Delivery', accelerator: 'CmdOrCtrl+Alt+2' },
  'show-artifacts': { label: 'Show Artifacts', accelerator: 'CmdOrCtrl+Alt+3' },
  'command-palette': { label: 'Command Palette…', accelerator: 'CmdOrCtrl+Shift+P' },
  'find-in-chat': { label: 'Find…', accelerator: 'CmdOrCtrl+F' },
  'new-session': { label: 'New Agent Terminal', accelerator: 'CmdOrCtrl+T' },
  'new-chat': { label: 'New Chat', accelerator: 'CmdOrCtrl+Shift+T' },
  'new-shell': { label: 'New Shell', accelerator: 'CmdOrCtrl+Alt+T' },
  'new-codex-chat': { label: 'New Codex Chat', accelerator: 'CmdOrCtrl+Alt+Shift+T' },
  'focus-terminal': { label: 'Focus Input', accelerator: 'CmdOrCtrl+L' },
  'previous-worktree': { label: 'Previous Worktree', accelerator: 'CmdOrCtrl+Alt+Up' },
  'next-worktree': { label: 'Next Worktree', accelerator: 'CmdOrCtrl+Alt+Down' },
  'next-session-needing-you': { label: 'Next Session Needing You', accelerator: 'CmdOrCtrl+J' },
  'previous-tab': { label: 'Show Previous Tab', accelerator: 'Control+Shift+Tab' },
  'next-tab': { label: 'Show Next Tab', accelerator: 'Control+Tab' },
  'close-tab': { label: 'Close Tab', accelerator: 'CmdOrCtrl+W' },
  'remove-worktree': { label: 'Remove Worktree…', accelerator: null },
  'remove-project': { label: 'Remove Project…', accelerator: null },
  'open-preferences': { label: 'Settings…', accelerator: 'CmdOrCtrl+,' },
  'open-keel-setup': { label: 'keel Setup and Updates…', accelerator: null },
} as const satisfies Record<string, { label: string; accelerator: string | null }>;

export type NamedMenuCommand = keyof typeof MENU_ITEMS;

export const SECOND_ACCELERATORS: Partial<Record<NamedMenuCommand, string>> = {
  'previous-tab': 'CmdOrCtrl+Shift+[',
  'next-tab': 'CmdOrCtrl+Shift+]',
};

export const MENU_COMMANDS = [
  ...(Object.keys(MENU_ITEMS) as NamedMenuCommand[]),
  ...Array.from({ length: TAB_SHORTCUT_COUNT }, (_, index) => `select-tab-${index + 1}` as const),
] as const;

export type MenuCommand = (typeof MENU_COMMANDS)[number];

const KEY_SYMBOLS: Record<string, string> = { CmdOrCtrl: '⌘', Control: '⌃', Shift: '⇧', Alt: '⌥', Up: '↑', Down: '↓', Tab: '⇥' };
const SYMBOL_ORDER = ['⌃', '⌥', '⇧', '⌘'];

export function shortcutText(accelerator: string | null): string {
  if (accelerator === null) return '';
  const keys = accelerator.split('+').map((key) => KEY_SYMBOLS[key] ?? key);
  const modifiers = SYMBOL_ORDER.filter((symbol) => keys.includes(symbol));
  return [...modifiers, ...keys.filter((key) => !SYMBOL_ORDER.includes(key))].join('');
}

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

export type ShownRemovals = 'worktree-and-project' | 'project' | 'none';

export function removeWorktreeEnabled(shown: ShownRemovals | null): boolean {
  return shown === null || shown === 'worktree-and-project';
}

export function removeProjectEnabled(shown: ShownRemovals | null): boolean {
  return shown !== 'none';
}

export function findEnabled(shownTabCount: number | null): boolean {
  return shownTabCount !== 0;
}
