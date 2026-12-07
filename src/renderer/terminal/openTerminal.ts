import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import { terminalFontStack, type Preferences } from '../../shared/preferences.ts';
import type { TerminalSize } from '../state/sessionList.ts';

export interface TerminalAppearance {
  fontFamily: string;
  fontSize: number;
  scrollback: number;
}

export function terminalAppearance(preferences: Preferences): TerminalAppearance {
  return {
    fontFamily: terminalFontStack(preferences.terminalFontFamily),
    fontSize: preferences.terminalFontSize,
    scrollback: preferences.terminalScrollback,
  };
}

export function openTerminal(host: HTMLElement, appearance: TerminalAppearance, theme?: ITheme): { terminal: Terminal; fit: FitAddon } {
  const terminal = new Terminal({ ...appearance, theme });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(host);
  try {
    terminal.loadAddon(new WebglAddon());
  } catch (error) {
    console.warn(`webgl renderer unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { terminal, fit };
}

export function measureTerminalSize(host: HTMLElement, appearance: TerminalAppearance): TerminalSize | undefined {
  const { terminal, fit } = openTerminal(host, appearance);
  try {
    return fit.proposeDimensions();
  } finally {
    terminal.dispose();
  }
}
