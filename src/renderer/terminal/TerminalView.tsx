import type { ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search';
import type { IBufferRange } from '@xterm/xterm';
import type { Terminal } from '@xterm/xterm';
import { useEffect, useRef, useState } from 'react';
import type { BinnacleApi, SessionState } from '../../shared/ipc.ts';
import type { Preferences } from '../../shared/preferences.ts';
import { chunkInput, FitThenAttach } from '../state/sessionList.ts';
import { isLiveSession, settingsFindingText, settingsNextStepText } from '../state/viewModel.ts';
import { useFocusOnSignal } from '../useFocusOnSignal.ts';
import type { TerminalOutputRouter } from './outputRouter.ts';
import { applyTerminalAppearance, terminalAppearance } from './appearance.ts';
import { openTerminal } from './openTerminal.ts';
import { terminalTakesKey } from './terminalKeys.ts';
import { matchAfterResults, searchTerminal, stepFromLastMatch, terminalHitText, type FindStep } from './terminalFind.ts';
import { TerminalFindBar } from './TerminalFindBar.tsx';
import { DARK_SCHEME_QUERY, terminalTheme } from './theme.ts';

interface TerminalViewProps {
  onCaptureTests?: (text: string) => void;
  api: BinnacleApi;
  router: TerminalOutputRouter;
  sessionId: string;
  state: SessionState;
  resumeLabel: string | null;
  onResume: () => void;
  preferences: Preferences;
  visible: boolean;
  focusSignal: number;
  findSignal: number;
  panelId?: string;
  tabId?: string;
}


export function TerminalView({ onCaptureTests, api, router, sessionId, state, resumeLabel, onResume, preferences, visible, focusSignal, findSignal, panelId, tabId }: TerminalViewProps) {
  const [selected, setSelected] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const lastMatchRef = useRef<IBufferRange | undefined>(undefined);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findResults, setFindResults] = useState<ISearchResultChangeEvent | null>(null);
  const ended = !isLiveSession(state);
  const endedNow = useRef(ended);
  endedNow.current = ended;
  const { fontFamily, fontSize, scrollback, screenReaderMode } = terminalAppearance(preferences);
  const appearanceAtOpen = useRef({ fontFamily, fontSize, scrollback, screenReaderMode });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const darkScheme = window.matchMedia(DARK_SCHEME_QUERY);
    const { terminal, fit, search } = openTerminal(host, appearanceAtOpen.current, terminalTheme(darkScheme.matches));
    const results = search.onDidChangeResults((changed) => {
      setFindResults(changed);
      lastMatchRef.current = matchAfterResults(terminal, lastMatchRef.current);
    });
    const wiring = new FitThenAttach({
      resize: (cols, rows) => api.resize(sessionId, cols, rows),
      attach: () => router.attach(sessionId, (data) => terminal.write(data)),
    });
    const fitAndSync = () => {
      fit.fit();
      wiring.afterFit(terminal.cols, terminal.rows);
    };
    const selection = terminal.onSelectionChange(() => setSelected(terminal.hasSelection()));
    terminalRef.current = terminal;
    fitRef.current = fitAndSync;
    searchRef.current = search;

    const onScheme = (event: MediaQueryListEvent) => {
      terminal.options.theme = terminalTheme(event.matches);
    };
    darkScheme.addEventListener('change', onScheme);
    terminal.attachCustomKeyEventHandler((event) => terminalTakesKey(endedNow.current, event.key));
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
      selection.dispose();
      input.dispose();
      results.dispose();
      darkScheme.removeEventListener('change', onScheme);
      terminal.dispose();
      terminalRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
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
    applyTerminalAppearance(terminal, { fontFamily, fontSize, scrollback, screenReaderMode }, hostRef.current?.offsetWidth ?? 0, () => fitRef.current?.());
  }, [fontFamily, fontSize, scrollback, screenReaderMode]);

  useFocusOnSignal(focusSignal, visible, () => terminalRef.current?.focus());
  const prefersDark = () => window.matchMedia(DARK_SCHEME_QUERY).matches;
  const rememberMatch = () => {
    lastMatchRef.current = terminalRef.current?.getSelectionPosition();
  };
  const openFind = () => {
    setFindOpen(true);
    if (searchRef.current) searchTerminal(searchRef.current, findQuery, prefersDark());
    rememberMatch();
  };
  useFocusOnSignal(findSignal, visible, openFind);

  const changeFindQuery = (query: string) => {
    setFindQuery(query);
    if (query === '') setFindResults(null);
    if (searchRef.current) searchTerminal(searchRef.current, query, prefersDark());
    rememberMatch();
  };
  const stepFind = (step: FindStep) => {
    if (!searchRef.current || !terminalRef.current) return;
    lastMatchRef.current = stepFromLastMatch(searchRef.current, terminalRef.current, lastMatchRef.current, findQuery, step, prefersDark());
  };
  const closeFind = () => {
    setFindOpen(false);
    searchRef.current?.clearDecorations();
    lastMatchRef.current = undefined;
    setFindResults(null);
    terminalRef.current?.focus();
  };

  return (
    <div className="terminal-pane" hidden={!visible} id={panelId} role={panelId === undefined ? undefined : 'tabpanel'} aria-labelledby={tabId}>
      {state.phase === 'stopped' && (
        <div className="stopped-banner" role="alert">
          ▲ Session stopped by settings watcher · {settingsFindingText(state.finding)}. {settingsNextStepText(state.finding)}
        </div>
      )}
      {findOpen && (
        <TerminalFindBar
          query={findQuery}
          hitText={terminalHitText(findQuery, findResults)}
          canStep={findQuery !== '' && (findResults === null || findResults.resultCount > 0)}
          focusSignal={findSignal}
          onQuery={changeFindQuery}
          onStep={stepFind}
          onClose={closeFind}
        />
      )}
      <div className="terminal-frame">
        <div className="terminal-host" ref={hostRef} />
      </div>
      {selected && onCaptureTests && (
          <button type="button" className="btn-ui capture-tests" onMouseDown={(event) => event.preventDefault()} onClick={() => {
            const output = terminalRef.current?.getSelection();
            if (output) onCaptureTests(output);
          }}>Hand off selected results</button>
      )}
      {state.phase === 'ended' && (
        <div className="terminal-footer">
          <span>Session ended (exit {state.exitCode})</span>
          {resumeLabel !== null && (
            <button type="button" className="btn-ui" onClick={onResume}>
              {resumeLabel}
            </button>
          )}
        </div>
      )}
      {state.phase === 'error' && <div className="terminal-footer error">Session failed to start: {state.message}</div>}
    </div>
  );
}
