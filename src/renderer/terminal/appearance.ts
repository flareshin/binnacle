import { terminalFontStack, type Preferences } from '../../shared/preferences.ts';

export interface TerminalAppearance {
  fontFamily: string;
  fontSize: number;
  scrollback: number;
}

export interface AppearanceTarget {
  options: Partial<TerminalAppearance>;
}

export function terminalAppearance(preferences: Preferences): TerminalAppearance {
  return {
    fontFamily: terminalFontStack(preferences.terminalFontFamily),
    fontSize: preferences.terminalFontSize,
    scrollback: preferences.terminalScrollback,
  };
}

export function applyTerminalAppearance(terminal: AppearanceTarget, appearance: TerminalAppearance, hostWidthPx: number, refit: () => void): void {
  terminal.options.fontFamily = appearance.fontFamily;
  terminal.options.fontSize = appearance.fontSize;
  terminal.options.scrollback = appearance.scrollback;
  if (hostWidthPx > 0) refit();
}
