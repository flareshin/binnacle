import { rowShowsGate, worktreeBadge, type GateView, type QueueEntry } from '../../shared/gate.ts';
import { tip } from './Tooltip.tsx';
import type { ProjectView, SessionView, WorktreeView } from '../../shared/ipc.ts';
import type { GateBadge } from '../../shared/types.ts';
import { FOLDER_GONE_ROW_TEXT } from '../../shared/worktreeFolder.ts';
import { worktreeName } from '../../shared/worktreeName.ts';
import { gateBadgeLabel, OWN_FOLDER_LABEL } from '../state/gateText.ts';
import { COLLAPSED_WAITING_TEXT, collapsedProjectMarks, GATE_BADGE_CODES, projectRailMarker, projectToggleLabel, worktreeActivityMark } from '../state/viewModel.ts';

interface SidebarRailProps {
  projects: ProjectView[];
  sessions: SessionView[];
  gates: ReadonlyMap<string, GateView>;
  keelLessBadge: GateBadge | null;
  queue: QueueEntry[];
  selectedWorktreeId: string | null;
  collapsedRoots: readonly string[];
  onSelectWorktree: (worktreeId: string) => void;
  onToggleProject: (project: ProjectView, collapsed: boolean) => void;
  onAddProject: () => void;
}

export function SidebarRail({ projects, sessions, gates, keelLessBadge, queue, selectedWorktreeId, collapsedRoots, onSelectWorktree, onToggleProject, onAddProject }: SidebarRailProps) {
  const queueText = `Needs your approval in Terminal.app (${queue.length})`;
  return (
    <aside className="sidebar-rail" aria-label="Projects">
      <button type="button" className="icon-btn" {...tip('Add project')} aria-label="Add project" onClick={onAddProject}>
        +
      </button>
      <ul className="rail-list">
        {projects.map((project) => {
          const collapsed = collapsedRoots.includes(project.root);
          return (
            <li key={project.id} className="rail-project">
              <RailProjectToggle project={project} sessions={sessions} selectedWorktreeId={selectedWorktreeId} collapsed={collapsed} onToggle={() => onToggleProject(project, !collapsed)} />
              {!collapsed && (
                <ul className="rail-worktrees">
                  {project.worktrees.map((worktree) => (
                    <RailWorktreeRow key={worktree.id} worktree={worktree} isMain={worktree.path === project.root} sessions={sessions} gate={gates.get(worktree.id) ?? null} keelLessBadge={keelLessBadge} selected={worktree.id === selectedWorktreeId} onSelect={() => onSelectWorktree(worktree.id)} />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      <p className="rail-queue" {...tip(queueText)}>
        <span aria-hidden="true">NA {queue.length}</span>
        <span className="visually-hidden">{queueText}</span>
      </p>
    </aside>
  );
}

interface RailProjectToggleProps {
  project: ProjectView;
  sessions: SessionView[];
  selectedWorktreeId: string | null;
  collapsed: boolean;
  onToggle: () => void;
}

function RailProjectToggle({ project, sessions, selectedWorktreeId, collapsed, onToggle }: RailProjectToggleProps) {
  const marks = collapsedProjectMarks(project, sessions, selectedWorktreeId);
  const waiting = collapsed && marks.waiting;
  const heldSelection = collapsed && marks.selectedWorktree !== null ? worktreeName(marks.selectedWorktree) : null;
  return (
    <button type="button" className={`rail-project-toggle ${heldSelection !== null ? 'selected' : ''}`} aria-expanded={!collapsed} aria-label={projectToggleLabel(project.name, waiting, heldSelection)} {...tip(project.name)} onClick={onToggle}>
      <span className="rail-project-marker" aria-hidden="true">
        {collapsed ? '▸' : '▾'}
        {projectRailMarker(project.name)}
      </span>
      {waiting && (
        <span className="act-mark act-waiting" {...tip(COLLAPSED_WAITING_TEXT)} aria-hidden="true">
          ●
        </span>
      )}
    </button>
  );
}

interface RailWorktreeRowProps {
  worktree: WorktreeView;
  isMain: boolean;
  sessions: SessionView[];
  gate: GateView | null;
  keelLessBadge: GateBadge | null;
  selected: boolean;
  onSelect: () => void;
}

function RailWorktreeRow({ worktree, isMain, sessions, gate, keelLessBadge, selected, onSelect }: RailWorktreeRowProps) {
  const name = worktreeName(worktree);
  const activity = worktreeActivityMark(sessions.filter((session) => session.worktreeId === worktree.id).map((session) => session.state));
  const showsGate = rowShowsGate(worktree);
  const badge = worktreeBadge(gate, keelLessBadge);
  const label = `${name}${isMain ? `, ${OWN_FOLDER_LABEL}` : ''}${worktree.folderGone ? `, ${FOLDER_GONE_ROW_TEXT}` : ''}, ${activity.label}${showsGate ? `, ${gateBadgeLabel(badge)}` : ''}`;
  return (
    <li>
      <button type="button" className={`rail-row ${selected ? 'selected' : ''}`} aria-current={selected} aria-label={label} {...tip(label)} onClick={onSelect}>
        <span className={`act-mark act-${activityClass(activity.mark)}`} aria-hidden="true">
          {activity.mark || '·'}
        </span>
        <span className="rail-code" aria-hidden="true">
          {showsGate && (badge === null ? '…' : GATE_BADGE_CODES[badge])}
        </span>
      </button>
    </li>
  );
}

interface GateRailProps {
  view: GateView | null;
  keelLessBadge: GateBadge | null;
  folderGone: boolean;
  expanded: boolean;
  onToggle: () => void;
}

export function GateRail({ view, keelLessBadge, folderGone, expanded, onToggle }: GateRailProps) {
  const badge = worktreeBadge(view, keelLessBadge);
  const label = folderGone ? FOLDER_GONE_ROW_TEXT : gateBadgeLabel(badge);
  return (
    <aside className="gate-rail" aria-label="Gate">
      <button type="button" className="rail-toggle" aria-expanded={expanded} aria-label={`Gate panel, ${label}`} {...tip(label)} onClick={onToggle}>
        <span aria-hidden="true">{expanded ? '›' : '‹'}</span>
        <span className="rail-code" aria-hidden="true">
          {!folderGone && (badge === null ? '…' : GATE_BADGE_CODES[badge])}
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
