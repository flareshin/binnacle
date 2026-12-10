import { isThemeChoice, type ThemeChoice } from './menu.ts';

export interface Preferences {
  theme: ThemeChoice;
  terminalFontFamily: string;
  terminalFontSize: number;
  terminalScrollback: number;
  terminalScreenReader: boolean;
  checkForUpdates: boolean;
  noticeSound: boolean;
  editor: EditorChoice;
}

export const EDITOR_APP_NAMES = { vscode: 'Visual Studio Code', cursor: 'Cursor', xcode: 'Xcode' } as const;
export type Editor = keyof typeof EDITOR_APP_NAMES;
export type EditorChoice = Editor | 'none';
export const EDITOR_CHOICES: readonly EditorChoice[] = ['none', ...(Object.keys(EDITOR_APP_NAMES) as Editor[])];
export const NO_EDITOR_LABEL = 'None';

export function isEditorChoice(value: unknown): value is EditorChoice {
  return (EDITOR_CHOICES as readonly unknown[]).includes(value);
}

export function editorLabel(choice: EditorChoice): string {
  return choice === 'none' ? NO_EDITOR_LABEL : EDITOR_APP_NAMES[choice];
}

export interface IntegerRange {
  min: number;
  max: number;
}

export const TERMINAL_FONT_SIZE_RANGE: IntegerRange = { min: 11, max: 24 };
export const TERMINAL_SCROLLBACK_RANGE: IntegerRange = { min: 1000, max: 20_000 };
export const TERMINAL_FONT_FAMILY_MAX_CHARS = 64;
const TERMINAL_FONT_FAMILY = /^[A-Za-z0-9](?:[A-Za-z0-9 ._-]*[A-Za-z0-9])?$/;
const PROMPT_ICON_FONTS = ['Symbols Nerd Font Mono', 'MesloLGS NF', 'MesloLGS Nerd Font Mono'];
const FALLBACK_FONT_STACK = ['ui-monospace', 'Menlo', ...PROMPT_ICON_FONTS.map((family) => `"${family}"`), 'monospace'].join(', ');

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  terminalFontFamily: 'SF Mono',
  terminalFontSize: 13,
  terminalScrollback: 5000,
  terminalScreenReader: false,
  checkForUpdates: true,
  noticeSound: true,
  editor: 'none',
};

export function isTerminalFontFamily(value: unknown): value is string {
  return typeof value === 'string' && value.length <= TERMINAL_FONT_FAMILY_MAX_CHARS && TERMINAL_FONT_FAMILY.test(value);
}

export function isTerminalFontSize(value: unknown): value is number {
  return isIntegerIn(TERMINAL_FONT_SIZE_RANGE, value);
}

export function isTerminalScrollback(value: unknown): value is number {
  return isIntegerIn(TERMINAL_SCROLLBACK_RANGE, value);
}

export function isTerminalScreenReader(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

export function isCheckForUpdates(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

export function isNoticeSound(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

export type PreferencesPatch = Partial<Preferences>;

const FIELD_VALIDATORS: { [Field in keyof Preferences]: (value: unknown) => value is Preferences[Field] } = {
  theme: isThemeChoice,
  terminalFontFamily: isTerminalFontFamily,
  terminalFontSize: isTerminalFontSize,
  terminalScrollback: isTerminalScrollback,
  terminalScreenReader: isTerminalScreenReader,
  checkForUpdates: isCheckForUpdates,
  noticeSound: isNoticeSound,
  editor: isEditorChoice,
};
const FIELDS = Object.keys(FIELD_VALIDATORS) as Array<keyof Preferences>;

export function isPreferencesPatch(value: unknown): value is PreferencesPatch {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([field, entry]) => isField(field) && FIELD_VALIDATORS[field](entry));
}

export function preferencesFromStored(stored: unknown): Preferences {
  const candidate: Record<string, unknown> = typeof stored === 'object' && stored !== null ? { ...stored } : {};
  const valid = Object.fromEntries(FIELDS.filter((field) => FIELD_VALIDATORS[field](candidate[field])).map((field) => [field, candidate[field]]));
  return { ...DEFAULT_PREFERENCES, ...valid };
}

function isField(name: string): name is keyof Preferences {
  return (FIELDS as string[]).includes(name);
}

export function terminalFontStack(family: string): string {
  return `"${family}", ${FALLBACK_FONT_STACK}`;
}

function isIntegerIn(range: IntegerRange, value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= range.min && (value as number) <= range.max;
}
