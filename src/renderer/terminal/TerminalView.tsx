import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import type { BinnacleApi, SessionState } from '../../shared/ipc.ts';
import { chunkInput, ResizeSync } from '../state/sessionList.ts';
import { isLiveSession, NO_RETRY_TEXT, settingsFindingText } from '../state/viewModel.ts';
import type { TerminalOutputRouter } from './outputRouter.ts';
import { DARK_SCHEME_QUERY, terminalTheme } from './theme.ts';

const SCROLLBACK_LINES = 5000;

interface TerminalViewProps {
  api: BinnacleApi;
  router: TerminalOutputRouter;
  sessionId: string;
  state: SessionState;
  visible: boolean;
}

export function TerminalView({ api, router, sessionId, state, visible }: TerminalViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const ended = !isLiveSession(state);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const darkScheme = window.matchMedia(DARK_SCHEME_QUERY);
    const terminal = new Terminal({
      scrollback: SCROLLBACK_LINES,
      fontFamily: '"SF Mono", ui-monospace, Menlo, monospace',
      fontSize: 13,
      theme: terminalTheme(darkScheme.matches),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);
    try {
      terminal.loadAddon(new WebglAddon());
    } catch (error) {
      console.warn(`webgl renderer unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
    const resizeSync = new ResizeSync();
    const fitAndSync = () => {
      fit.fit();
      const size = resizeSync.afterFit(terminal.cols, terminal.rows);
      if (size) api.resize(sessionId, ...size);
    };
    terminalRef.current = terminal;
    fitRef.current = fitAndSync;

    const onScheme = (event: MediaQueryListEvent) => {
      terminal.options.theme = terminalTheme(event.matches);
    };
    darkScheme.addEventListener('change', onScheme);
    const input = terminal.onData((data) => {
      for (const chunk of chunkInput(data)) api.sendInput(sessionId, chunk);
    });
    const detach = router.attach(sessionId, (data) => terminal.write(data));
    const observer = new ResizeObserver(() => {
      if (host.offsetWidth > 0 && host.offsetHeight > 0) fitAndSync();
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      detach();
      input.dispose();
      darkScheme.removeEventListener('change', onScheme);
      terminal.dispose();
      terminalRef.current = null;
      fitRef.current = null;
    };
  }, [api, router, sessionId]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.disableStdin = ended;
    if (visible && !ended) terminal.focus();
    if (visible && hostRef.current && hostRef.current.offsetWidth > 0) fitRef.current?.();
  }, [ended, visible]);

  return (
    <div className="terminal-pane" hidden={!visible}>
      {state.phase === 'stopped' && (
        <div className="stopped-banner" role="alert">
          ▲ Session stopped by settings watcher · {settingsFindingText(state.finding)}. {NO_RETRY_TEXT}
        </div>
      )}
      <div className="terminal-host" ref={hostRef} />
      {state.phase === 'ended' && <div className="terminal-footer">Session ended (exit {state.exitCode})</div>}
      {state.phase === 'error' && <div className="terminal-footer error">Session failed to start: {state.message}</div>}
    </div>
  );
}
