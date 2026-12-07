interface GatePanelProps {
  worktreeName: string | null;
}

export function GatePanel({ worktreeName }: GatePanelProps) {
  return (
    <aside className="gate-panel" aria-label="Gate">
      <div className="gp-section-title">{worktreeName ? `GATE · ${worktreeName}` : 'GATE'}</div>
      {worktreeName ? (
        <div className="placeholder-note">Gate data arrives in stage 3</div>
      ) : (
        <div className="placeholder-note">Select a worktree</div>
      )}
    </aside>
  );
}
