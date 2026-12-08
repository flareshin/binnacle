import { worktreeBadge, type GateView, type QueueEntry } from '../../shared/gate.ts';
import { tip } from './Tooltip.tsx';
import type { ProjectView, SessionView } from '../../shared/ipc.ts';
import type { GateBadge } from '../../shared/types.ts';
import { worktreeName } from '../../shared/worktreeName.ts';
import { gateBadgeLabel, OWN_FOLDER_LABEL } from '../state/gateText.ts';
import { GATE_BADGE_CODES, worktreeActivityMark } from '../state/viewModel.ts';

interface SidebarRailProps {
  projects: ProjectView[];
  sessions: SessionView[];
  gates: ReadonlyMap<string, GateView>;
  keelLessBadge: GateBadge | null;
  queue: QueueEntry[];
  selectedWorktreeId: string | null;
  onSelectWorktree: (worktreeId: string) => void;
  onAddProject: () => void;
}

export function SidebarRail({ projects, sessions, gates, keelLessBadge, queue, selectedWorktreeId, onSelectWorktree, onAddProject }: SidebarRailProps) {
  const queueText = `Needs your approval in Terminal.app (${queue.length})`;
  return (
    <aside className="sidebar-rail" aria-label="Projects">
      <button type="button" className="icon-btn" {...tip('Add project')} aria-label="Add project" onClick={onAddProject}>
        +
      </button>
      <ul className="rail-list">
        {projects.flatMap((project) =>
          project.worktrees.map((worktree) => {
            const name = worktreeName(worktree);
            const activity = worktreeActivityMark(sessions.filter((session) => session.worktreeId === worktree.id).map((session) => session.state));
            const badge = worktreeBadge(gates.get(worktree.id) ?? null, keelLessBadge);
            const ownFolder = worktree.path === project.root ? `, ${OWN_FOLDER_LABEL}` : '';
            const label = `${name}${ownFolder}, ${activity.label}, ${gateBadgeLabel(badge)}`;
            return (
              <li key={worktree.id}>
                <button
                  type="button"
                  className={`rail-row ${worktree.id === selectedWorktreeId ? 'selected' : ''}`}
                  aria-current={worktree.id === selectedWorktreeId}
                  aria-label={label}
                  {...tip(label)}
                  onClick={() => onSelectWorktree(worktree.id)}
                >
                  <span className={`act-mark act-${activityClass(activity.mark)}`} aria-hidden="true">
                    {activity.mark || '·'}
                  </span>
                  <span className="rail-code" aria-hidden="true">
                    {badge === null ? '…' : GATE_BADGE_CODES[badge]}
                  </span>
                </button>
              </li>
            );
          }),
        )}
      </ul>
      <p className="rail-queue" {...tip(queueText)}>
        <span aria-hidden="true">NA {queue.length}</span>
        <span className="visually-hidden">{queueText}</span>
      </p>
    </aside>
  );
}

interface GateRailProps {
  view: GateView | null;
  keelLessBadge: GateBadge | null;
  expanded: boolean;
  onToggle: () => void;
}

export function GateRail({ view, keelLessBadge, expanded, onToggle }: GateRailProps) {
  const badge = worktreeBadge(view, keelLessBadge);
  const label = gateBadgeLabel(badge);
  return (
    <aside className="gate-rail" aria-label="Gate">
      <button type="button" className="rail-toggle" aria-expanded={expanded} aria-label={`Gate panel, ${label}`} {...tip(label)} onClick={onToggle}>
        <span aria-hidden="true">{expanded ? '›' : '‹'}</span>
        <span className="rail-code" aria-hidden="true">
          {badge === null ? '…' : GATE_BADGE_CODES[badge]}
        </span>
      </button>
    </aside>
  );
}

export function activityClass(mark: string): string {
  if (mark === '●') return 'waiting';
  if (mark === '▲') return 'failed';
  if (mark === '◌') return 'working';
  return 'none';
}
