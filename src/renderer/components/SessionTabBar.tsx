import { useEffect, useRef, useState, type RefObject } from 'react';
import { WORKTREE_OPENER_LABELS, WORKTREE_OPENERS, type SessionKind, type SessionView, type WorktreeOpener } from '../../shared/ipc.ts';
import { scrollEdges, type ScrollEdges } from '../state/layout.ts';
import { moveRovingFocus } from '../state/rovingFocus.ts';
import { sessionPanelId, sessionTabId } from '../state/sessionList.ts';
import { focusAfterTabsChanged, observeStripAndTabs } from '../state/tabFocus.ts';
import { sessionTabMark } from '../state/viewModel.ts';
import { NewSessionMenu } from './NewSessionMenu.tsx';
import { tip } from './Tooltip.tsx';

const TAB_SELECTOR = '[role="tab"]';
const NEW_SESSION_BUTTON_SELECTOR = '.new-tab-btn:not(:disabled)';

interface SessionTabBarProps {
  tabs: SessionView[];
  activeSessionId: string | null;
  worktreeSelected: boolean;
  refusedReason: string | null;
  createError: string | null;
  menuCloseSignal: number;
  onCreate: (kind: SessionKind) => void;
  onSelectSession: (sessionId: string) => void;
  onCloseSession: (sessionId: string) => void;
  onOpenWorktree: (opener: WorktreeOpener) => void;
  onDismissError: () => void;
}

export function SessionTabBar({ tabs, activeSessionId, worktreeSelected, refusedReason, createError, menuCloseSignal, onCreate, onSelectSession, onCloseSession, onOpenWorktree, onDismissError }: SessionTabBarProps) {
  const focusableTabId = tabs.some((session) => session.id === activeSessionId) ? activeSessionId : (tabs[0]?.id ?? null);
  const [stripRef, stripEdges] = useScrollEdges<HTMLDivElement>(tabs.map((session) => session.id).join('\n'));
  const barRef = useRef<HTMLDivElement>(null);
  useFocusAfterTabClosed(tabs, focusableTabId, barRef);
  useEffect(() => {
    if (activeSessionId !== null) document.getElementById(sessionTabId(activeSessionId))?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeSessionId]);

  return (
    <>
      <div className="tab-bar" ref={barRef}>
        <div
          ref={stripRef}
          className="tab-strip"
          role="tablist"
          aria-label="Sessions"
          data-overflow={stripEdges}
          onKeyDown={(event) => {
            const index = moveRovingFocus(event, TAB_SELECTOR, 'horizontal');
            const session = index === null ? undefined : tabs[index];
            if (session) onSelectSession(session.id);
          }}
        >
          {tabs.map((session) => (
            <SessionTab
              key={session.id}
              session={session}
              active={session.id === activeSessionId}
              focusable={session.id === focusableTabId}
              onSelect={() => onSelectSession(session.id)}
              onClose={() => onCloseSession(session.id)}
            />
          ))}
        </div>
        {worktreeSelected && <NewSessionMenu allowed={refusedReason === null} refusedReason={refusedReason ?? ''} onCreate={onCreate} closeSignal={menuCloseSignal} />}
        {refusedReason !== null && <span className="cap-tag">{refusedReason}</span>}
        {worktreeSelected && (
          <span className="worktree-openers">
            {WORKTREE_OPENERS.map((opener) => (
              <button key={opener} type="button" className="link-btn" onClick={() => onOpenWorktree(opener)}>
                {WORKTREE_OPENER_LABELS[opener]}
              </button>
            ))}
          </span>
        )}
      </div>
      {createError && (
        <div className="session-error">
          <p className="inline-error" role="alert">
            {createError}
          </p>
          <button type="button" className="icon-btn" aria-label="Dismiss error" {...tip('Dismiss')} onClick={onDismissError}>
            ×
          </button>
        </div>
      )}
    </>
  );
}

function useScrollEdges<T extends HTMLElement>(contentKey: unknown): [RefObject<T | null>, ScrollEdges] {
  const ref = useRef<T>(null);
  const [edges, setEdges] = useState<ScrollEdges>('none');
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setEdges(scrollEdges(element.scrollLeft, element.scrollWidth, element.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observeStripAndTabs(element, observer);
    element.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', update);
    };
  }, [contentKey]);
  return [ref, edges];
}

function useFocusAfterTabClosed(tabs: readonly SessionView[], focusableTabId: string | null, barRef: RefObject<HTMLDivElement | null>): void {
  const previousIds = useRef<readonly string[]>([]);
  const ids = tabs.map((session) => session.id);
  const idsKey = ids.join('\n');
  useEffect(() => {
    const focusLost = document.activeElement === null || document.activeElement === document.body;
    const target = focusAfterTabsChanged(previousIds.current, ids, focusLost);
    previousIds.current = ids;
    if (target === 'selected-tab' && focusableTabId !== null) document.getElementById(sessionTabId(focusableTabId))?.focus();
    else if (target === 'new-session-button') barRef.current?.querySelector<HTMLElement>(NEW_SESSION_BUTTON_SELECTOR)?.focus();
  }, [idsKey]);
}

interface SessionTabProps {
  session: SessionView;
  active: boolean;
  focusable: boolean;
  onSelect: () => void;
  onClose: () => void;
}

function SessionTab({ session, active, focusable, onSelect, onClose }: SessionTabProps) {
  const mark = sessionTabMark(session.state);
  return (
    <span className={`session-tab ${active ? 'active' : ''} phase-${session.state.phase}`}>
      <button
        type="button"
        role="tab"
        id={sessionTabId(session.id)}
        aria-selected={active}
        aria-controls={sessionPanelId(session.id)}
        tabIndex={focusable ? 0 : -1}
        aria-label={`${session.label}, ${mark.label}`}
        onClick={onSelect}
      >
        <span className={`tab-kind tab-kind-${session.kind}`} aria-hidden="true">{session.kind === 'chat' ? '💬' : '>_'}</span>
        <span className="tab-mark" {...tip(mark.label)} aria-hidden="true">
          {mark.mark || mark.label}
        </span>
        {session.state.phase === 'waiting' && session.state.estimated && <span className="tab-estimated">(estimated)</span>}
        <span>{session.label}</span>
      </button>
      <button type="button" className="tab-close" aria-label={`Close ${session.label}`} tabIndex={focusable ? 0 : -1} {...tip('Close')} onClick={onClose}>
        ×
      </button>
    </span>
  );
}
