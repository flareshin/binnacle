import type { SessionKind } from '../../shared/ipc.ts';
import { MENU_ITEMS, shortcutText } from '../../shared/menu.ts';
import { FOLDER_GONE_WORKTREE_TEXT } from '../../shared/worktreeFolder.ts';
import { ariaKeyShortcuts, NEW_SESSION_COMMANDS, NEW_SESSION_KINDS } from '../state/shortcuts.ts';
import type { GoneFolder } from '../state/viewModel.ts';
import { CODEX_MODE_NOTE } from '../chat/chatView.ts';
import { describedTip, tip } from './Tooltip.tsx';

export const OPEN_CONFIRMATION_LABEL = 'Open the confirmation sheet';
export const REMOVE_WORKTREE_LABEL = 'Remove worktree…';

const SESSION_KIND_NOTES: Record<SessionKind, string> = {
  terminal: 'Run Claude Code as in Terminal.app. Delivery cannot show its plan or agents.',
  chat: 'Review permission requests and blocked calls as cards. See plans and agents in Delivery.',
  codex: 'Ask Codex to review code. ' + CODEX_MODE_NOTE,
  shell: 'Run your own commands in this worktree. keel does not check what you type here.',
};

interface SessionEmptyStateProps {
  tasks?: React.ReactNode;
  hasProjects: boolean;
  worktreeSelected: boolean;
  canCreate: boolean;
  refusedReason: string;
  pendingNote?: string | null;
  goneFolder?: GoneFolder | null;
  onOpenConfirmation?: () => void;
  onCreate: (kind: SessionKind) => void;
  onAddProject: () => void;
  onOpenOverview: () => void;
  onRemoveWorktree?: () => void;
}

export function SessionEmptyState({ tasks, hasProjects, worktreeSelected, canCreate, refusedReason, pendingNote = null, goneFolder = null, onOpenConfirmation, onCreate, onAddProject, onOpenOverview, onRemoveWorktree }: SessionEmptyStateProps) {
  if (worktreeSelected && goneFolder !== null) {
    return (
      <div className="empty-state">
        <FolderGoneStatement goneFolder={goneFolder} actionsClassName="empty-actions" onRemoveWorktree={onRemoveWorktree} />
      </div>
    );
  }
  if (worktreeSelected) {
    return (
      <div className="empty-state session-start">
        <h2 className="session-start-text" tabIndex={-1}>
          Start a session
        </h2>
        {pendingNote !== null && (
          <p className="pending-note" role="status">
            <span>{pendingNote}</span>{' '}
            {onOpenConfirmation && (
              <button type="button" className="link-btn" onClick={onOpenConfirmation}>
                {OPEN_CONFIRMATION_LABEL}
              </button>
            )}
          </p>
        )}
        <div className="empty-actions">
          {NEW_SESSION_KINDS.map((kind) => {
            const item = MENU_ITEMS[NEW_SESSION_COMMANDS[kind]];
            const noteId = `session-note-${kind}`;
            return (
              <div className="session-choice" key={kind}>
                <button
                  type="button"
                  className="btn-ui"
                  disabled={!canCreate}
                  {...(canCreate ? { 'aria-describedby': noteId, ...tip(SESSION_KIND_NOTES[kind]) } : describedTip(refusedReason))}
                  data-kind={kind}
                  aria-keyshortcuts={ariaKeyShortcuts(item.accelerator)}
                  onClick={() => onCreate(kind)}
                >
                  {item.label}
                  <kbd className="shortcut-hint" aria-hidden="true">
                    {shortcutText(item.accelerator)}
                  </kbd>
                </button>
                <p id={noteId}>{SESSION_KIND_NOTES[kind]}</p>
              </div>
            );
          })}
        </div>
        {!canCreate && <p className="placeholder-note">{refusedReason}</p>}
        {tasks}
      </div>
    );
  }
  if (hasProjects) return <NoWorktreeSelected onOpenOverview={onOpenOverview} />;
  return (
    <div className="empty-state welcome">
      <h2 className="welcome-title">Add a project</h2>
      <p className="welcome-text">Pick a git repository on this Mac. binnacle lists its worktrees so you can open Claude, Codex or a shell in the one you select.</p>
      <button type="button" className="btn-ui primary" onClick={onAddProject}>
        Add project…
      </button>
    </div>
  );
}

function NoWorktreeSelected({ onOpenOverview }: { onOpenOverview: () => void }) {
  const overviewShortcut = MENU_ITEMS['show-overview'].accelerator;
  return (
    <div className="empty-state">
      <p className="session-start-text">Select a worktree</p>
      <p className="placeholder-note">Pick one in the sidebar, or press {shortcutText(MENU_ITEMS['command-palette'].accelerator)} to search.</p>
      <div className="empty-actions">
        <button type="button" className="btn-ui" aria-keyshortcuts={ariaKeyShortcuts(overviewShortcut)} onClick={onOpenOverview}>
          Open Overview
          <kbd className="shortcut-hint" aria-hidden="true">
            {shortcutText(overviewShortcut)}
          </kbd>
        </button>
      </div>
    </div>
  );
}

interface FolderGoneStatementProps {
  goneFolder: GoneFolder;
  actionsClassName: string;
  onRemoveWorktree?: () => void;
}

export function FolderGoneStatement({ goneFolder, actionsClassName, onRemoveWorktree }: FolderGoneStatementProps) {
  return (
    <>
      <p className="folder-gone-text" tabIndex={-1}>
        {FOLDER_GONE_WORKTREE_TEXT}
      </p>
      <p className="folder-gone-path">{goneFolder.path}</p>
      {goneFolder.removable && onRemoveWorktree && (
        <div className={actionsClassName}>
          <button type="button" className="btn-ui" onClick={onRemoveWorktree}>
            {REMOVE_WORKTREE_LABEL}
          </button>
        </div>
      )}
    </>
  );
}
