import type { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import type { BinnacleApi, SessionState } from '../../shared/ipc.ts';
import type { Preferences } from '../../shared/preferences.ts';
import { chunkInput, FitThenAttach } from '../state/sessionList.ts';
import { isLiveSession, NO_RETRY_TEXT, settingsFindingText } from '../state/viewModel.ts';
import { useFocusOnSignal } from '../useFocusOnSignal.ts';
import type { TerminalOutputRouter } from './outputRouter.ts';
import { openTerminal, terminalAppearance } from './openTerminal.ts';
import { DARK_SCHEME_QUERY, terminalTheme } from './theme.ts';

interface TerminalViewProps {
  api: BinnacleApi;
  router: TerminalOutputRouter;
  sessionId: string;
  state: SessionState;
  preferences: Preferences;
  visible: boolean;
  focusSignal: number;
}

export function TerminalView({ api, router, sessionId, state, preferences, visible, focusSignal }: TerminalViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const ended = !isLiveSession(state);
  const { fontFamily, fontSize, scrollback } = terminalAppearance(preferences);
  const appearanceAtOpen = useRef({ fontFamily, fontSize, scrollback });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const darkScheme = window.matchMedia(DARK_SCHEME_QUERY);
    const { terminal, fit } = openTerminal(host, appearanceAtOpen.current, terminalTheme(darkScheme.matches));
    const wiring = new FitThenAttach({
      resize: (cols, rows) => api.resize(sessionId, cols, rows),
      attach: () => router.attach(sessionId, (data) => terminal.write(data)),
    });
    const fitAndSync = () => {
      fit.fit();
      wiring.afterFit(terminal.cols, terminal.rows);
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
    const hasSize = () => host.offsetWidth > 0 && host.offsetHeight > 0;
    const observer = new ResizeObserver(() => {
      if (hasSize()) fitAndSync();
    });
    observer.observe(host);
    if (hasSize()) fitAndSync();

    return () => {
      observer.disconnect();
      wiring.dispose();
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
    if (visible && hostRef.current && hostRef.current.offsetWidth > 0) fitRef.current?.();
  }, [ended, visible]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.fontFamily = fontFamily;
    terminal.options.fontSize = fontSize;
    terminal.options.scrollback = scrollback;
    if (hostRef.current && hostRef.current.offsetWidth > 0) fitRef.current?.();
  }, [fontFamily, fontSize, scrollback]);

  useFocusOnSignal(focusSignal, visible, () => terminalRef.current?.focus());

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
