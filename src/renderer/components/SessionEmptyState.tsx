import type { SessionKind } from '../../shared/ipc.ts';
import { MENU_ITEMS, shortcutText } from '../../shared/menu.ts';
import { FOLDER_GONE_WORKTREE_TEXT } from '../../shared/worktreeFolder.ts';
import { ariaKeyShortcuts, NEW_SESSION_COMMANDS, NEW_SESSION_KINDS } from '../state/shortcuts.ts';
import type { GoneFolder } from '../state/viewModel.ts';
import { describedTip } from './Tooltip.tsx';

export const OPEN_CONFIRMATION_LABEL = 'Open the confirmation sheet';
export const REMOVE_WORKTREE_LABEL = 'Remove worktree…';

export const SESSION_KIND_NOTES: Record<SessionKind, { name: string; note: string }> = {
  chat: { name: 'Chat', note: "binnacle's own view of a claude session. Permission requests and blocked calls show as cards, and the Delivery tab reads its plan and agents." },
  terminal: { name: 'Agent Terminal', note: "claude's own terminal interface in a tab, as it runs in Terminal.app. The Delivery tab cannot read its plan or agents." },
  codex: { name: 'Codex Chat', note: "The Codex CLI answering in a chat view, run in Codex's read-only sandbox with no approval prompts, web search set off and without your Codex user config and its MCP servers. binnacle sets these limits and does not verify them; keel does not check it." },
  shell: { name: 'Shell', note: 'Your login shell in the worktree folder, for your own commands. keel does not check what is typed here.' },
};

interface SessionEmptyStateProps {
  hasProjects: boolean;
  worktreeSelected: boolean;
  canCreate: boolean;
  refusedReason: string;
  pendingNote?: string | null;
  goneFolder?: GoneFolder | null;
  onOpenConfirmation?: () => void;
  onCreate: (kind: SessionKind) => void;
  onAddProject: () => void;
  onRemoveWorktree?: () => void;
}

export function SessionEmptyState({ hasProjects, worktreeSelected, canCreate, refusedReason, pendingNote = null, goneFolder = null, onOpenConfirmation, onCreate, onAddProject, onRemoveWorktree }: SessionEmptyStateProps) {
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
        <p className="session-start-text" tabIndex={-1}>
          Open Agent Terminal, Chat, Shell or Codex Chat
        </p>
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
            return (
              <button key={kind} type="button" className="btn-ui" disabled={!canCreate} {...(canCreate ? {} : describedTip(refusedReason))} aria-keyshortcuts={ariaKeyShortcuts(item.accelerator)} onClick={() => onCreate(kind)}>
                {item.label}
                <kbd className="shortcut-hint" aria-hidden="true">
                  {shortcutText(item.accelerator)}
                </kbd>
              </button>
            );
          })}
        </div>
        {!canCreate && <p className="placeholder-note">{refusedReason}</p>}
        <div className="session-start-notes">
          <dl className="session-kind-notes">
            {NEW_SESSION_KINDS.map((kind) => (
              <div key={kind}>
                <dt>{SESSION_KIND_NOTES[kind].name}: </dt>
                <dd>{SESSION_KIND_NOTES[kind].note}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    );
  }
  if (hasProjects) return <div className="empty-state">Select a worktree</div>;
  return (
    <div className="empty-state welcome">
      <h2 className="welcome-title">Add a project</h2>
      <p className="welcome-text">Pick a git repository on this Mac. binnacle lists its worktrees and starts claude sessions in the one you select.</p>
      <button type="button" className="btn-ui primary" onClick={onAddProject}>
        Add project…
      </button>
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
