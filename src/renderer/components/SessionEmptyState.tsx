import type { SessionKind } from '../../shared/ipc.ts';
import { MENU_ITEMS, shortcutText } from '../../shared/menu.ts';
import { ariaKeyShortcuts, NEW_SESSION_COMMANDS } from '../state/shortcuts.ts';
import { describedTip } from './Tooltip.tsx';

export const OPEN_CONFIRMATION_LABEL = 'Open the confirmation sheet';

const EMPTY_STATE_KINDS: readonly SessionKind[] = ['chat', 'terminal'];

export const SESSION_KIND_NOTES: Record<SessionKind, { name: string; note: string }> = {
  chat: { name: 'Chat', note: "binnacle's own view of a claude session. Permission requests and blocked calls show as cards, and the Delivery tab reads its plan and agents." },
  terminal: { name: 'Agent Terminal', note: "claude's own terminal interface in a tab, as it runs in Terminal.app. The Delivery tab cannot read its plan or agents." },
};

interface SessionEmptyStateProps {
  hasProjects: boolean;
  worktreeSelected: boolean;
  canCreate: boolean;
  refusedReason: string;
  pendingNote?: string | null;
  onOpenConfirmation?: () => void;
  onCreate: (kind: SessionKind) => void;
  onAddProject: () => void;
}

export function SessionEmptyState({ hasProjects, worktreeSelected, canCreate, refusedReason, pendingNote = null, onOpenConfirmation, onCreate, onAddProject }: SessionEmptyStateProps) {
  if (worktreeSelected) {
    return (
      <div className="empty-state">
        <p>Open Agent Terminal or Chat</p>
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
          {EMPTY_STATE_KINDS.map((kind) => {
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
        <dl className="session-kind-notes">
          {EMPTY_STATE_KINDS.map((kind) => (
            <div key={kind}>
              <dt>{SESSION_KIND_NOTES[kind].name}: </dt>
              <dd>{SESSION_KIND_NOTES[kind].note}</dd>
            </div>
          ))}
        </dl>
        {!canCreate && <p className="placeholder-note">{refusedReason}</p>}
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
