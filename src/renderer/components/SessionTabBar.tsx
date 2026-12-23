import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { worktreeOpenerLinks, type SessionKind, type SessionView, type WorktreeOpener } from '../../shared/ipc.ts';
import type { EditorChoice } from '../../shared/preferences.ts';
import { scrollEdges, type ScrollEdges } from '../state/layout.ts';
import { moveRovingFocus } from '../state/rovingFocus.ts';
import { SESSION_KIND_GLYPHS, SHELL_UNCHECKED_TIP } from '../state/shortcuts.ts';
import { selectedTabAfter, sessionPanelId, sessionTabId } from '../state/sessionList.ts';
import { clickCameFromPointer, emptyStateFocusTarget, focusAfterTabsChanged, focusPlace, NO_TABS_SEEN, observeStripAndTabs, type TabsSeen } from '../state/tabFocus.ts';
import { sessionTabMark, tabPhaseClass } from '../state/viewModel.ts';
import { FOLDER_GONE_TEXT } from '../../shared/worktreeFolder.ts';
import { NO_UNSEEN_IDS, UNSEEN_TEXT } from '../state/attention.ts';
import { NewSessionMenu } from './NewSessionMenu.tsx';
import { PAST_CHATS_LABEL } from '../state/pastChats.ts';
import { UnseenMark } from './UnseenMark.tsx';
import { describedTip, tip } from './Tooltip.tsx';

const TAB_SELECTOR = '[role="tab"]';

interface SessionTabBarProps {
  tabs: SessionView[];
  unseen?: ReadonlySet<string>;
  activeSessionId: string | null;
  worktreeSelected: boolean;
  folderGone: boolean;
  editor?: EditorChoice;
  refusedReason: string | null;
  pendingNote: string | null;
  createError: string | null;
  menuCloseSignal: number;
  onCreate: (kind: SessionKind) => void;
  onSelectSession: (sessionId: string) => void;
  onUseSession?: (sessionId: string) => void;
  onCloseSession: (sessionId: string) => void;
  onOpenWorktree: (opener: WorktreeOpener) => void;
  onShowPastChats: () => void;
  onDismissError: () => void;
}

export function SessionTabBar({ tabs, unseen = NO_UNSEEN_IDS, activeSessionId, worktreeSelected, folderGone, editor = 'none', refusedReason, pendingNote, createError, menuCloseSignal, onCreate, onSelectSession, onUseSession, onCloseSession, onOpenWorktree, onShowPastChats, onDismissError }: SessionTabBarProps) {
  const focusableTabId = tabs.some((session) => session.id === activeSessionId) ? activeSessionId : (tabs[0]?.id ?? null);
  const startsFromTabBar = worktreeSelected && tabs.length > 0;
  const revealSelectedTab = useEffectEvent(() => {
    if (activeSessionId !== null) document.getElementById(sessionTabId(activeSessionId))?.closest('.session-tab')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  const [stripRef, stripEdges] = useScrollEdges<HTMLDivElement>(tabs.map((session) => session.id).join('\n'), revealSelectedTab);
  const barRef = useRef<HTMLDivElement>(null);
  useFocusAfterTabsChanged(tabs, activeSessionId, barRef);
  useEffect(() => {
    revealSelectedTab();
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
              unseen={unseen.has(session.id)}
              active={session.id === activeSessionId}
              focusable={session.id === focusableTabId}
              onSelect={() => onSelectSession(session.id)}
              onUse={() => (onUseSession ?? onSelectSession)(session.id)}
              onClose={() => onCloseSession(session.id)}
            />
          ))}
        </div>
        {startsFromTabBar && <NewSessionMenu allowed={refusedReason === null} refusedReason={refusedReason ?? ''} pendingNote={pendingNote} onCreate={onCreate} closeSignal={menuCloseSignal} />}
        {startsFromTabBar && refusedReason !== null && <span className="cap-tag">{refusedReason}</span>}
        {worktreeSelected && (
          <span className="worktree-openers">
            <WorktreeAction icon="history" label={PAST_CHATS_LABEL} onClick={onShowPastChats} />
            {worktreeOpenerLinks(editor).map(({ opener, label }) => (
              <WorktreeAction key={opener} icon={opener} label={label} disabled={folderGone} onClick={() => onOpenWorktree(opener)} />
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

const ACTION_ICONS = {
  history: 'M2 3v4h4 M2.5 6.5a6 6 0 1 1 .5 4.3 M8 5v3l2 1.5',
  terminal: 'M2 2.5h12v11H2z M4.5 6l2 2-2 2 M8.5 10h3',
  finder: 'M1.5 13V3h5l1.5 2h6.5v8z',
  editor: 'M5 4 1.5 8 5 12 M11 4l3.5 4-3.5 4 M9.5 2l-3 12',
} satisfies Record<WorktreeOpener | 'history', string>;

interface WorktreeActionProps {
  icon: keyof typeof ACTION_ICONS;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}

function WorktreeAction({ icon, label, disabled = false, onClick }: WorktreeActionProps) {
  return (
    <button type="button" className="worktree-action" aria-label={label} disabled={disabled} {...(disabled ? describedTip(FOLDER_GONE_TEXT) : tip(label))} onClick={onClick}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <path d={ACTION_ICONS[icon]} />
      </svg>
      <span>{label}</span>
    </button>
  );
}

function useScrollEdges<T extends HTMLElement>(contentKey: unknown, onStripResized: () => void): [RefObject<T | null>, ScrollEdges] {
  const ref = useRef<T>(null);
  const [edges, setEdges] = useState<ScrollEdges>('none');
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setEdges(scrollEdges(element.scrollLeft, element.scrollWidth, element.clientWidth));
    update();
    const observer = new ResizeObserver((resized) => {
      update();
      if (resized.some((entry) => entry.target === element)) onStripResized();
    });
    observeStripAndTabs(element, observer);
    element.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', update);
    };
  }, [contentKey]);
  return [ref, edges];
}

function useFocusAfterTabsChanged(tabs: readonly SessionView[], activeSessionId: string | null, barRef: RefObject<HTMLDivElement | null>): void {
  const previous = useRef<TabsSeen>(NO_TABS_SEEN);
  const ids = tabs.map((session) => session.id);
  const idsKey = ids.join('\n');
  useEffect(() => {
    const current: TabsSeen = { ids, selectedId: activeSessionId };
    const target = focusAfterTabsChanged(previous.current, current, focusPlace(document.activeElement, document.body));
    const selectedId = selectedTabAfter(previous.current.ids, ids, activeSessionId);
    previous.current = current;
    if (target === 'selected-tab' && selectedId !== null) document.getElementById(sessionTabId(selectedId))?.focus();
    else if (target === 'empty-state') emptyStateFocusTarget(barRef.current?.parentElement)?.focus();
  }, [idsKey, activeSessionId]);
}

interface SessionTabProps {
  session: SessionView;
  unseen: boolean;
  active: boolean;
  focusable: boolean;
  onSelect: () => void;
  onUse: () => void;
  onClose: () => void;
}

function SessionTab({ session, unseen, active, focusable, onSelect, onUse, onClose }: SessionTabProps) {
  const mark = sessionTabMark(session.state);
  return (
    <span className={`session-tab ${active ? 'active' : ''} ${tabPhaseClass(session.state)}`}>
      <button
        type="button"
        role="tab"
        id={sessionTabId(session.id)}
        aria-selected={active}
        aria-controls={sessionPanelId(session.id)}
        tabIndex={focusable ? 0 : -1}
        aria-label={`${session.label}, ${mark.label}${unseen ? `, ${UNSEEN_TEXT}` : ''}`}
        onClick={(event) => (clickCameFromPointer(event.detail) ? onUse() : onSelect())}
      >
        <span className={`tab-kind tab-kind-${session.kind}`} {...(session.kind === 'shell' ? tip(SHELL_UNCHECKED_TIP) : {})} aria-hidden="true">{SESSION_KIND_GLYPHS[session.kind]}</span>
        <span className="row-marks">
          <span className="tab-mark" {...tip(mark.label)} aria-hidden="true">
            {mark.mark || mark.label}
          </span>
          <UnseenMark unseen={unseen} tipText={UNSEEN_TEXT} />
        </span>
        <span>{session.label}</span>
        {session.state.phase === 'waiting' && session.state.estimated && <span className="tab-estimated">(estimated)</span>}
      </button>
      <button type="button" className="tab-close" aria-label={`Close ${session.label}`} tabIndex={focusable ? 0 : -1} {...tip('Close')} onClick={onClose}>
        ×
      </button>
    </span>
  );
}
