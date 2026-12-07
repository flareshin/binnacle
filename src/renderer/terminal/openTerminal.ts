import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import type { TerminalSize } from '../state/sessionList.ts';

const SCROLLBACK_LINES = 5000;
const TERMINAL_FONT = { fontFamily: '"SF Mono", ui-monospace, Menlo, monospace', fontSize: 13 };

export function openTerminal(host: HTMLElement, theme?: ITheme): { terminal: Terminal; fit: FitAddon } {
  const terminal = new Terminal({ scrollback: SCROLLBACK_LINES, ...TERMINAL_FONT, theme });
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

export function measureTerminalSize(host: HTMLElement): TerminalSize | undefined {
  const { terminal, fit } = openTerminal(host);
  try {
    return fit.proposeDimensions();
  } finally {
    terminal.dispose();
  }
}
