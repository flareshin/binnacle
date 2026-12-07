import type { ITheme } from '@xterm/xterm';

export const DARK_TERMINAL_THEME: ITheme = {
  background: '#0D1119',
  foreground: '#E6EDF3',
  cursor: '#E6EDF3',
  selectionBackground: '#2B3546',
};

export const LIGHT_TERMINAL_THEME: ITheme = {
  background: '#FFFFFF',
  foreground: '#1F2328',
  cursor: '#1F2328',
  selectionBackground: '#D0D7DE',
};

export const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

export function terminalTheme(prefersDark: boolean): ITheme {
  return prefersDark ? DARK_TERMINAL_THEME : LIGHT_TERMINAL_THEME;
}
