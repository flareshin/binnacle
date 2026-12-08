import type { SessionKind } from '../../shared/ipc.ts';
import { MENU_ITEMS, shortcutText } from '../../shared/menu.ts';
import { ariaKeyShortcuts, NEW_SESSION_COMMANDS } from '../state/shortcuts.ts';
import { describedTip } from './Tooltip.tsx';

const EMPTY_STATE_KINDS: readonly SessionKind[] = ['chat', 'terminal'];

interface SessionEmptyStateProps {
  hasProjects: boolean;
  worktreeSelected: boolean;
  canCreate: boolean;
  refusedReason: string;
  onCreate: (kind: SessionKind) => void;
  onAddProject: () => void;
}

export function SessionEmptyState({ hasProjects, worktreeSelected, canCreate, refusedReason, onCreate, onAddProject }: SessionEmptyStateProps) {
  if (worktreeSelected) {
    return (
      <div className="empty-state">
        <p>Open Agent Terminal or Chat</p>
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
