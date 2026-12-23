import { useEffect, useEffectEvent, useRef } from 'react';
import type { ChatItem } from '../../shared/chat.ts';
import { isTranscriptKind, type BinnacleApi, type SessionKind, type SessionView, type WorktreeOpener } from '../../shared/ipc.ts';
import type { DraftNote } from '../state/diffNote.ts';
import type { EditorChoice, Preferences } from '../../shared/preferences.ts';
import { ChatView } from '../chat/ChatView.tsx';
import { sessionPanelId, sessionTabId, spawnSize, type TerminalSize } from '../state/sessionList.ts';
import { isLiveSession, newSessionRefusal, pendingConfirmationNote, refusalNextStep, resumeOffered, terminalResumeLabel, shortcutRefusalNote, type GoneFolder, type PendingConfirmations } from '../state/viewModel.ts';
import type { TerminalOutputRouter } from '../terminal/outputRouter.ts';
import { terminalAppearance } from '../terminal/appearance.ts';
import { measureTerminalSize } from '../terminal/openTerminal.ts';
import { TerminalView } from '../terminal/TerminalView.tsx';
import { RefusalPanel } from './RefusalPanel.tsx';
import { FolderGoneStatement, SessionEmptyState } from './SessionEmptyState.tsx';
import { SessionTabBar } from './SessionTabBar.tsx';


interface SessionAreaProps {
  tasks?: React.ReactNode;
  onCaptureTests?: (text: string) => void;
  api: BinnacleApi;
  router: TerminalOutputRouter;
  hasProjects: boolean;
  selectedWorktreeId: string | null;
  sessions: SessionView[];
  unseen?: ReadonlySet<string>;
  chatItems: Record<string, ChatItem[]>;
  activeSessionId: string | null;
  sessionCap: number;
  preferences: Preferences;
  createError: string | null;
  worktreeNote: string | null;
  goneFolder: GoneFolder | null;
  pendingConfirmations: PendingConfirmations;
  newSessionSignal: number;
  newChatSignal: number;
  newShellSignal: number;
  newCodexSignal: number;
  draftNote: DraftNote | null;
  focusSignal: number;
  findSignal: number;
  onSelectSession: (sessionId: string) => void;
  onUseSession: (sessionId: string) => void;
  onCreateSession: (kind: SessionKind, size: TerminalSize) => void;
  onCloseSession: (sessionId: string) => void;
  onResumeSession: (sessionId: string, size: TerminalSize) => void;
  editor?: EditorChoice;
  onOpenWorktree: (opener: WorktreeOpener) => void;
  onShowPastChats: () => void;
  onAddProject: () => void;
  onOpenOverview: () => void;
  onRemoveWorktree: () => void;
  onOpenConfirmation: () => void;
  onStartAgain: (sessionId: string, kind: SessionKind, size: TerminalSize) => void;
  onDismissError: () => void;
  onStartRefused: (note: string) => void;
}

export function SessionArea(props: SessionAreaProps) {
  const { api, router, sessions, activeSessionId, selectedWorktreeId } = props;
  const worktreeSelected = selectedWorktreeId !== null;
  const running = sessions.filter((session) => isLiveSession(session.state)).length;
  const refusal = newSessionRefusal(running, props.sessionCap, props.goneFolder !== null);
  const pendingNote = pendingConfirmationNote(props.pendingConfirmations);
  const tabs = sessions.filter((session) => session.worktreeId === selectedWorktreeId);
  const measureRef = useRef<HTMLDivElement>(null);
  const create = (kind: SessionKind) => {
    const measured = !isTranscriptKind(kind) && measureRef.current ? measureTerminalSize(measureRef.current, terminalAppearance(props.preferences)) : undefined;
    props.onCreateSession(kind, spawnSize(measured));
  };
  const resume = (session: SessionView) => {
    const measured = !isTranscriptKind(session.kind) && measureRef.current ? measureTerminalSize(measureRef.current, terminalAppearance(props.preferences)) : undefined;
    props.onResumeSession(session.id, spawnSize(measured));
  };
  const startAgain = (session: SessionView) => {
    const measured = session.kind === 'terminal' && measureRef.current ? measureTerminalSize(measureRef.current, terminalAppearance(props.preferences)) : undefined;
    props.onStartAgain(session.id, session.kind, spawnSize(measured));
  };
  const createFromShortcut = useEffectEvent((kind: SessionKind) => {
    if (!worktreeSelected) return;
    if (refusal === null) {
      create(kind);
      return;
    }
    const note = shortcutRefusalNote(running, props.sessionCap, props.goneFolder !== null);
    if (note !== null) props.onStartRefused(note);
  });
  useEffect(() => {
    if (props.newSessionSignal > 0) createFromShortcut('terminal');
  }, [props.newSessionSignal]);
  useEffect(() => {
    if (props.newChatSignal > 0) createFromShortcut('chat');
  }, [props.newChatSignal]);
  useEffect(() => {
    if (props.newShellSignal > 0) createFromShortcut('shell');
  }, [props.newShellSignal]);
  useEffect(() => {
    if (props.newCodexSignal > 0) createFromShortcut('codex');
  }, [props.newCodexSignal]);

  return (
    <div className="center-session">
      <SessionTabBar
        tabs={tabs}
        unseen={props.unseen}
        activeSessionId={activeSessionId}
        worktreeSelected={worktreeSelected}
        folderGone={props.goneFolder !== null}
        refusedReason={refusal}
        pendingNote={pendingNote}
        createError={props.createError}
        menuCloseSignal={props.newSessionSignal + props.newChatSignal + props.newShellSignal + props.newCodexSignal}
        onCreate={create}
        onSelectSession={props.onSelectSession}
        onUseSession={props.onUseSession}
        onCloseSession={props.onCloseSession}
        editor={props.editor}
        onOpenWorktree={props.onOpenWorktree}
        onShowPastChats={props.onShowPastChats}
        onDismissError={props.onDismissError}
      />
      {props.worktreeNote !== null && (
        <div className="placeholder-note session-worktree-note" role="status">
          {props.worktreeNote}
        </div>
      )}
      {props.goneFolder !== null && tabs.length > 0 && (
        <div className="placeholder-note session-worktree-note folder-gone-note" role="status">
          <FolderGoneStatement goneFolder={props.goneFolder} actionsClassName="folder-gone-actions" onRemoveWorktree={props.onRemoveWorktree} />
        </div>
      )}
      {tabs.length > 0 && props.tasks}
      <div className="session-canvas">
        <div className="terminal-frame terminal-measure" aria-hidden="true">
          <div className="terminal-host" ref={measureRef} />
        </div>
        {(!worktreeSelected || tabs.length === 0) && (
          <SessionEmptyState tasks={props.tasks} hasProjects={props.hasProjects} worktreeSelected={worktreeSelected} canCreate={refusal === null} refusedReason={refusal ?? ''} pendingNote={pendingNote} goneFolder={props.goneFolder} onOpenConfirmation={props.onOpenConfirmation} onCreate={create} onAddProject={props.onAddProject} onOpenOverview={props.onOpenOverview} onRemoveWorktree={props.onRemoveWorktree} />
        )}
        {sessions.map((session) => {
          const visible = session.worktreeId === selectedWorktreeId && session.id === activeSessionId;
          const panelId = sessionPanelId(session.id);
          const tabId = sessionTabId(session.id);
          if (session.state.phase === 'refused') {
            const nextStep = refusalNextStep(session.state.refusal, props.pendingConfirmations);
            return <RefusalPanel key={session.id} refusal={session.state.refusal} visible={visible} panelId={panelId} onOpenConfirmation={nextStep === 'confirm' ? props.onOpenConfirmation : undefined} onStartAgain={nextStep === 'start-again' && refusal === null ? () => startAgain(session) : undefined} onCloseTab={() => props.onCloseSession(session.id)} />;
          }
          if (isTranscriptKind(session.kind)) {
            return <ChatView key={session.id} api={api} sessionId={session.id} agent={session.kind === 'codex' ? 'codex' : 'claude'} worktreeId={session.worktreeId} state={session.state} auth={session.auth} controls={session.controls} usage={session.usage} resumable={resumeOffered(session.resumable, props.goneFolder !== null)} resumeRefusal={refusal} onResume={() => resume(session)} items={props.chatItems[session.id] ?? []} visible={visible} focusSignal={props.focusSignal} findSignal={props.findSignal} draftNote={props.draftNote?.sessionId === session.id ? props.draftNote : null} panelId={panelId} tabId={tabId} />;
          }
          return <TerminalView onCaptureTests={visible ? props.onCaptureTests : undefined} key={session.id} api={api} router={router} sessionId={session.id} state={session.state} resumeLabel={terminalResumeLabel(session, props.goneFolder !== null)} onResume={() => resume(session)} preferences={props.preferences} visible={visible} focusSignal={props.focusSignal} findSignal={props.findSignal} panelId={panelId} tabId={tabId} />;
        })}
      </div>
    </div>
  );
}
