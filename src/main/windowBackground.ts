const LIGHT_APP_BACKGROUND = '#ffffff';
const DARK_APP_BACKGROUND = '#0d1119';

export interface ThemeSource {
  readonly shouldUseDarkColors: boolean;
  on(event: 'updated', listener: () => void): unknown;
  off(event: 'updated', listener: () => void): unknown;
}

export interface PaintedWindow {
  setBackgroundColor(color: string): void;
  once(event: 'closed', listener: () => void): unknown;
}

export function windowBackground(darkColors: boolean): string {
  return darkColors ? DARK_APP_BACKGROUND : LIGHT_APP_BACKGROUND;
}

export function keepWindowBackgroundInTheme(window: PaintedWindow, theme: ThemeSource): void {
  const followTheme = () => window.setBackgroundColor(windowBackground(theme.shouldUseDarkColors));
  theme.on('updated', followTheme);
  window.once('closed', () => theme.off('updated', followTheme));
}
