import { useEffect, useRef } from 'react';
import type { BinnacleApi, SessionView, StartRefusal } from '../../shared/ipc.ts';
import { spawnSize, type TerminalSize } from '../state/sessionList.ts';
import { canCreateSession, isLiveSession, NO_RETRY_TEXT, refusalText, sessionTabMark } from '../state/viewModel.ts';
import type { TerminalOutputRouter } from '../terminal/outputRouter.ts';
import { measureTerminalSize } from '../terminal/openTerminal.ts';
import { TerminalView } from '../terminal/TerminalView.tsx';

interface SessionAreaProps {
  api: BinnacleApi;
  router: TerminalOutputRouter;
  selectedWorktreeId: string | null;
  sessions: SessionView[];
  activeSessionId: string | null;
  sessionCap: number;
  createError: string | null;
  newSessionSignal: number;
  focusSignal: number;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (size: TerminalSize) => void;
  onCloseSession: (sessionId: string) => void;
}

export function SessionArea(props: SessionAreaProps) {
  const { api, router, sessions, activeSessionId, selectedWorktreeId } = props;
  const worktreeSelected = selectedWorktreeId !== null;
  const running = sessions.filter((session) => isLiveSession(session.state)).length;
  const gate = canCreateSession(running, props.sessionCap, false, false);
  const tabs = sessions.filter((session) => session.worktreeId === selectedWorktreeId);
  const measureRef = useRef<HTMLDivElement>(null);
  const createAtFittedSize = () => props.onCreateSession(spawnSize(measureRef.current ? measureTerminalSize(measureRef.current) : undefined));
  const createFromShortcut = useRef(createAtFittedSize);
  createFromShortcut.current = worktreeSelected && gate.allowed ? createAtFittedSize : () => undefined;
  useEffect(() => {
    if (props.newSessionSignal > 0) createFromShortcut.current();
  }, [props.newSessionSignal]);

  return (
    <div className="center-session">
      <div className="tab-bar" role="tablist" aria-label="Sessions">
        {tabs.map((session) => (
          <SessionTab
            key={session.id}
            session={session}
            active={session.id === activeSessionId}
            onSelect={() => props.onSelectSession(session.id)}
            onClose={() => props.onCloseSession(session.id)}
          />
        ))}
        {worktreeSelected && (
          <button
            type="button"
            className="new-tab-btn"
            disabled={!gate.allowed}
            title={gate.allowed ? 'New Agent Terminal' : gate.reason}
            aria-label="New Agent Terminal"
            onClick={createAtFittedSize}
          >
            +
          </button>
        )}
        {!gate.allowed && <span className="cap-tag">{gate.reason}</span>}
        {props.createError && (
          <span className="inline-error" role="alert">
            {props.createError}
          </span>
        )}
      </div>
      <div className="session-canvas">
        <div className="terminal-host terminal-measure" ref={measureRef} aria-hidden="true" />
        {!worktreeSelected && <div className="empty-state">Select a worktree</div>}
        {worktreeSelected && tabs.length === 0 && <div className="empty-state">Open Agent Terminal or Chat</div>}
        {sessions.map((session) => {
          const visible = session.worktreeId === selectedWorktreeId && session.id === activeSessionId;
          return session.state.phase === 'refused' ? (
            <RefusalPanel key={session.id} refusal={session.state.refusal} visible={visible} />
          ) : (
            <TerminalView key={session.id} api={api} router={router} sessionId={session.id} state={session.state} visible={visible} focusSignal={props.focusSignal} />
          );
        })}
      </div>
    </div>
  );
}

function RefusalPanel({ refusal, visible }: { refusal: StartRefusal; visible: boolean }) {
  const text = refusalText(refusal);
  return (
    <div className="refusal-panel" role="alert" hidden={!visible}>
      <h2>▲ Refused at start</h2>
      <p className="refusal-title">{text.title}</p>
      <p className="mono">{text.detail}</p>
      {refusal.kind === 'settings' && <p>{NO_RETRY_TEXT}</p>}
    </div>
  );
}

interface SessionTabProps {
  session: SessionView;
  active: boolean;
  onSelect: () => void;
  onClose: () => void;
}

function SessionTab({ session, active, onSelect, onClose }: SessionTabProps) {
  const mark = sessionTabMark(session.state);
  return (
    <span className={`session-tab ${active ? 'active' : ''} phase-${session.state.phase}`}>
      <button type="button" role="tab" aria-selected={active} aria-label={`${session.label}, ${mark.label}`} onClick={onSelect}>
        <span className="tab-kind" aria-hidden="true">&gt;_</span>
        <span className="tab-mark" title={mark.label} aria-hidden="true">
          {mark.mark || mark.label}
        </span>
        {session.state.phase === 'waiting' && <span className="tab-estimated">(estimated)</span>}
        <span>{session.label}</span>
      </button>
      <button type="button" className="tab-close" aria-label={`Close ${session.label}`} title="Close" onClick={onClose}>
        ×
      </button>
    </span>
  );
}
