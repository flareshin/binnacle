import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import type { TerminalAppearance } from './appearance.ts';
import type { TerminalSize } from '../state/sessionList.ts';
import { TERMINAL_FIND_LIMIT } from './terminalFind.ts';
import { terminalOptions } from './theme.ts';

export function openTerminal(host: HTMLElement, appearance: TerminalAppearance, theme?: ITheme): { terminal: Terminal; fit: FitAddon; search: SearchAddon } {
  const opened = openFittedTerminal(host, appearance, theme);
  const search = new SearchAddon({ highlightLimit: TERMINAL_FIND_LIMIT });
  opened.terminal.loadAddon(search);
  loadWebglRenderer(opened.terminal);
  return { ...opened, search };
}

export function measureTerminalSize(host: HTMLElement, appearance: TerminalAppearance): TerminalSize | undefined {
  const { terminal, fit } = openFittedTerminal(host, { ...appearance, screenReaderMode: false });
  try {
    return fit.proposeDimensions();
  } finally {
    terminal.dispose();
  }
}

function openFittedTerminal(host: HTMLElement, appearance: TerminalAppearance, theme?: ITheme): { terminal: Terminal; fit: FitAddon } {
  const terminal = new Terminal(terminalOptions(appearance, theme));
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(host);
  return { terminal, fit };
}

function loadWebglRenderer(terminal: Terminal): void {
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    terminal.loadAddon(webgl);
  } catch (error) {
    console.warn(`webgl renderer unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
}
