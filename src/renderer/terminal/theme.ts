import type { ITerminalOptions, ITheme } from '@xterm/xterm';
import type { TerminalAppearance } from './appearance.ts';

export const DARK_TERMINAL_THEME: ITheme = {
  background: '#0D1119',
  foreground: '#E6EDF3',
  cursor: '#E6EDF3',
  selectionBackground: '#1D4468',
  scrollbarSliderBackground: '#5B647080',
  scrollbarSliderHoverBackground: '#5B6470B3',
  scrollbarSliderActiveBackground: '#5B6470',
  black: '#6E7681',
  red: '#FF7B72',
  green: '#3FB950',
  yellow: '#D29922',
  blue: '#58A6FF',
  magenta: '#BC8CFF',
  cyan: '#39C5CF',
  white: '#B1BAC4',
  brightBlack: '#8B949E',
  brightRed: '#FFA198',
  brightGreen: '#56D364',
  brightYellow: '#E3B341',
  brightBlue: '#79C0FF',
  brightMagenta: '#D2A8FF',
  brightCyan: '#56D4DD',
  brightWhite: '#F0F6FC',
};

export const LIGHT_TERMINAL_THEME: ITheme = {
  background: '#FFFFFF',
  foreground: '#1F2328',
  cursor: '#1F2328',
  selectionBackground: '#B3D4FC',
  scrollbarSliderBackground: '#8C959F80',
  scrollbarSliderHoverBackground: '#8C959FB3',
  scrollbarSliderActiveBackground: '#8C959F',
  black: '#24292F',
  red: '#CF222E',
  green: '#116329',
  yellow: '#7D4E00',
  blue: '#0969DA',
  magenta: '#8250DF',
  cyan: '#1B7C83',
  white: '#6E7781',
  brightBlack: '#57606A',
  brightRed: '#A40E26',
  brightGreen: '#1A7F37',
  brightYellow: '#633C01',
  brightBlue: '#0550AE',
  brightMagenta: '#6639BA',
  brightCyan: '#1F6F8B',
  brightWhite: '#7D8590',
};

export const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

export function terminalTheme(prefersDark: boolean): ITheme {
  return prefersDark ? DARK_TERMINAL_THEME : LIGHT_TERMINAL_THEME;
}

export const TERMINAL_MINIMUM_CONTRAST_RATIO = 4.5;
const SEARCH_HIGHLIGHTS_NEED_DECORATIONS = true;

export function terminalOptions(appearance: TerminalAppearance, theme?: ITheme): ITerminalOptions {
  return { ...appearance, theme, minimumContrastRatio: TERMINAL_MINIMUM_CONTRAST_RATIO, allowProposedApi: SEARCH_HIGHLIGHTS_NEED_DECORATIONS };
}
