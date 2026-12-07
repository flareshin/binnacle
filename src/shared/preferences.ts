import { isThemeChoice, type ThemeChoice } from './menu.ts';

export interface Preferences {
  theme: ThemeChoice;
  terminalFontFamily: string;
  terminalFontSize: number;
  terminalScrollback: number;
}

export interface IntegerRange {
  min: number;
  max: number;
}

export const TERMINAL_FONT_SIZE_RANGE: IntegerRange = { min: 11, max: 24 };
export const TERMINAL_SCROLLBACK_RANGE: IntegerRange = { min: 1000, max: 20_000 };
export const TERMINAL_FONT_FAMILY_MAX_CHARS = 64;
const TERMINAL_FONT_FAMILY = /^[A-Za-z0-9](?:[A-Za-z0-9 ._-]*[A-Za-z0-9])?$/;
const FALLBACK_FONT_STACK = 'ui-monospace, Menlo, monospace';

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  terminalFontFamily: 'SF Mono',
  terminalFontSize: 13,
  terminalScrollback: 5000,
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

export function isPreferences(value: unknown): value is Preferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    Object.keys(candidate).length === Object.keys(DEFAULT_PREFERENCES).length &&
    isThemeChoice(candidate.theme) &&
    isTerminalFontFamily(candidate.terminalFontFamily) &&
    isTerminalFontSize(candidate.terminalFontSize) &&
    isTerminalScrollback(candidate.terminalScrollback)
  );
}

export function preferencesFromStored(stored: unknown): Preferences {
  if (typeof stored !== 'object' || stored === null) return { ...DEFAULT_PREFERENCES };
  const { theme, terminalFontFamily, terminalFontSize, terminalScrollback } = stored as Record<string, unknown>;
  return {
    theme: isThemeChoice(theme) ? theme : DEFAULT_PREFERENCES.theme,
    terminalFontFamily: isTerminalFontFamily(terminalFontFamily) ? terminalFontFamily : DEFAULT_PREFERENCES.terminalFontFamily,
    terminalFontSize: isTerminalFontSize(terminalFontSize) ? terminalFontSize : DEFAULT_PREFERENCES.terminalFontSize,
    terminalScrollback: isTerminalScrollback(terminalScrollback) ? terminalScrollback : DEFAULT_PREFERENCES.terminalScrollback,
  };
}

export function terminalFontStack(family: string): string {
  return `"${family}", ${FALLBACK_FONT_STACK}`;
}

function isIntegerIn(range: IntegerRange, value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= range.min && (value as number) <= range.max;
}
