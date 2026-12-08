interface SessionEmptyStateProps {
  hasProjects: boolean;
  worktreeSelected: boolean;
  onAddProject: () => void;
}

export function SessionEmptyState({ hasProjects, worktreeSelected, onAddProject }: SessionEmptyStateProps) {
  if (worktreeSelected) return <div className="empty-state">Open Agent Terminal or Chat</div>;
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
