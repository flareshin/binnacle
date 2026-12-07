import { useEffect, useId, useRef } from 'react';
import { describedTip, tip } from './Tooltip.tsx';
import type { ChatItem } from '../../shared/chat.ts';
import type { BinnacleApi, SessionKind, SessionView, StartRefusal } from '../../shared/ipc.ts';
import type { Preferences } from '../../shared/preferences.ts';
import { ChatView } from '../chat/ChatView.tsx';
import { spawnSize, type TerminalSize } from '../state/sessionList.ts';
import { canCreateSession, isLiveSession, NO_RETRY_TEXT, refusalText, sessionTabMark } from '../state/viewModel.ts';
import type { TerminalOutputRouter } from '../terminal/outputRouter.ts';
import { terminalAppearance } from '../terminal/appearance.ts';
import { measureTerminalSize } from '../terminal/openTerminal.ts';
import { TerminalView } from '../terminal/TerminalView.tsx';

interface SessionAreaProps {
  api: BinnacleApi;
  router: TerminalOutputRouter;
  selectedWorktreeId: string | null;
  sessions: SessionView[];
  chatItems: Record<string, ChatItem[]>;
  activeSessionId: string | null;
  sessionCap: number;
  preferences: Preferences;
  createError: string | null;
  newSessionSignal: number;
  focusSignal: number;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (kind: SessionKind, size: TerminalSize) => void;
  onCloseSession: (sessionId: string) => void;
}

export function SessionArea(props: SessionAreaProps) {
  const { api, router, sessions, activeSessionId, selectedWorktreeId } = props;
  const worktreeSelected = selectedWorktreeId !== null;
  const running = sessions.filter((session) => isLiveSession(session.state)).length;
  const gate = canCreateSession(running, props.sessionCap, false, false);
  const tabs = sessions.filter((session) => session.worktreeId === selectedWorktreeId);
  const measureRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const create = (kind: SessionKind) => {
    menuRef.current?.hidePopover?.();
    const measured = kind === 'terminal' && measureRef.current ? measureTerminalSize(measureRef.current, terminalAppearance(props.preferences)) : undefined;
    props.onCreateSession(kind, spawnSize(measured));
  };
  const createAtFittedSize = () => create('terminal');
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
          <>
            <button
              type="button"
              className="new-tab-btn"
              disabled={!gate.allowed}
              {...(gate.allowed ? tip('New session') : describedTip(gate.reason))}
              aria-label="New session"
              popoverTarget={menuId}
            >
              +
            </button>
            <div id={menuId} ref={menuRef} popover="auto" className="new-session-menu" role="menu">
              <button type="button" role="menuitem" aria-label="New Agent Terminal" disabled={!gate.allowed} onClick={createAtFittedSize}>
                <span className="tab-kind" aria-hidden="true">&gt;_</span> New Agent Terminal
              </button>
              <button type="button" role="menuitem" aria-label="New Chat" disabled={!gate.allowed} onClick={() => create('chat')}>
                <span className="tab-kind tab-kind-chat" aria-hidden="true">💬</span> New Chat
              </button>
            </div>
          </>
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
          if (session.state.phase === 'refused') return <RefusalPanel key={session.id} refusal={session.state.refusal} visible={visible} />;
          if (session.kind === 'chat') {
            return <ChatView key={session.id} api={api} sessionId={session.id} state={session.state} auth={session.auth} items={props.chatItems[session.id] ?? []} visible={visible} focusSignal={props.focusSignal} />;
          }
          return (
            <TerminalView key={session.id} api={api} router={router} sessionId={session.id} state={session.state} preferences={props.preferences} visible={visible} focusSignal={props.focusSignal} />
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
        <span className={`tab-kind tab-kind-${session.kind}`} aria-hidden="true">{session.kind === 'chat' ? '💬' : '>_'}</span>
        <span className="tab-mark" {...tip(mark.label)} aria-hidden="true">
          {mark.mark || mark.label}
        </span>
        {session.state.phase === 'waiting' && session.state.estimated && <span className="tab-estimated">(estimated)</span>}
        <span>{session.label}</span>
      </button>
      <button type="button" className="tab-close" aria-label={`Close ${session.label}`} {...tip('Close')} onClick={onClose}>
        ×
      </button>
    </span>
  );
}
