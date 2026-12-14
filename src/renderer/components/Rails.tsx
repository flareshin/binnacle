import { registryRowChanged, rowShowsGate, worktreeBadge, type GateView, type QueueEntry } from '../../shared/gate.ts';
import { useEffect, useLayoutEffect, useRef, type FocusEventHandler, type Ref } from 'react';
import { tip } from './Tooltip.tsx';
import type { ProjectView, SessionView, WorktreeView } from '../../shared/ipc.ts';
import type { GateBadge } from '../../shared/types.ts';
import { FAILED_MARK, WAITING_MARK, WORKING_MARK } from '../../shared/statusMarks.ts';
import { FOLDER_GONE_ROW_TEXT } from '../../shared/worktreeFolder.ts';
import { shownWorktreeName, worktreeRailNames } from '../../shared/worktreeName.ts';
import { gateBadgeLabel, OWN_FOLDER_LABEL, REGISTRY_MARK_LABEL, REGISTRY_RAIL_MARK } from '../state/gateText.ts';
import { archivedRailText, COLLAPSED_WAITING_TEXT, collapsedProjectMarks, ARCHIVED_ROW_TEXT, drawnWorktrees, focusFirstKeyed, moveRowFocus, GATE_BADGE_CODES, hiddenArchivedCount, isArchivedWorktree, NO_ARCHIVED_PATHS, projectRailMarker, projectToggleLabel, railFocusKeys, sidebarFocusKey, worktreeActionName, worktreeActivityMark, type SidebarFocusRequest } from '../state/viewModel.ts';
import { anyUnseen, COLLAPSED_UNSEEN_TEXT, NO_UNSEEN_IDS, UNSEEN_WORKTREE_TEXT } from '../state/attention.ts';
import { UnseenMark } from './UnseenMark.tsx';

interface SidebarRailProps {
  projects: ProjectView[];
  sessions: SessionView[];
  unseen?: ReadonlySet<string>;
  gates: ReadonlyMap<string, GateView>;
  keelLessBadge: GateBadge | null;
  queue: QueueEntry[];
  selectedWorktreeId: string | null;
  collapsedRoots: readonly string[];
  archivedPaths?: readonly string[];
  focusRequest: SidebarFocusRequest | null;
  onFocused: () => void;
  onFocus?: FocusEventHandler<HTMLElement>;
  onBlur?: FocusEventHandler<HTMLElement>;
  onSelectWorktree: (worktreeId: string) => void;
  onToggleProject: (project: ProjectView, collapsed: boolean) => void;
  onAddProject: () => void;
}

export function SidebarRail({ projects, sessions, unseen = NO_UNSEEN_IDS, gates, keelLessBadge, queue, selectedWorktreeId, collapsedRoots, archivedPaths = NO_ARCHIVED_PATHS, focusRequest, onFocused, onFocus, onBlur, onSelectWorktree, onToggleProject, onAddProject }: SidebarRailProps) {
  const railRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const keys = railFocusKeys(focusRequest, projects, archivedPaths);
    if (keys === null) return;
    focusFirstKeyed(railRef.current, keys);
    onFocused();
  }, [focusRequest, projects, archivedPaths, onFocused]);
  const queueText = `Needs your approval in Terminal.app (${queue.length})`;
  return (
    <aside ref={railRef} className="sidebar-rail" aria-label="Projects" onFocus={onFocus} onBlur={onBlur} onKeyDown={(event) => moveRowFocus(railRef.current, event) && event.preventDefault()}>
      <button type="button" className="icon-btn" data-focus-key={sidebarFocusKey({ kind: 'add-project' })} {...tip('Add project')} aria-label="Add project" onClick={onAddProject}>
        +
      </button>
      <ul className="rail-list">
        {projects.map((project) => {
          const collapsed = collapsedRoots.includes(project.root);
          const hiddenArchived = collapsed ? 0 : hiddenArchivedCount(project, archivedPaths, selectedWorktreeId);
          const railNames = new Map(worktreeRailNames(project.worktrees).map((railName, index) => [project.worktrees[index]!.id, railName]));
          return (
            <li key={project.id} className="rail-project">
              <RailProjectToggle project={project} sessions={sessions} unseen={unseen} selectedWorktreeId={selectedWorktreeId} registryChanged={registryRowChanged(project.worktrees.map((worktree) => worktree.id), gates)} collapsed={collapsed} onToggle={() => onToggleProject(project, !collapsed)} />
              {!collapsed && (
                <ul className="rail-worktrees">
                  {drawnWorktrees(project, archivedPaths, false, selectedWorktreeId).map((worktree) => (
                    <RailWorktreeRow key={worktree.id} worktree={worktree} railName={railNames.get(worktree.id)!} actionName={worktreeActionName(projects, project, worktree)} isMain={worktree.path === project.root} archived={isArchivedWorktree(worktree, project.root, archivedPaths)} sessions={sessions} unseen={unseen} gate={gates.get(worktree.id) ?? null} keelLessBadge={keelLessBadge} selected={worktree.id === selectedWorktreeId} onSelect={() => onSelectWorktree(worktree.id)} />
                  ))}
                </ul>
              )}
              {hiddenArchived > 0 && (
                <p className="rail-archived" {...tip(archivedRailText(hiddenArchived))}>
                  <span aria-hidden="true">↓{hiddenArchived}</span>
                  <span className="visually-hidden">{archivedRailText(hiddenArchived)}</span>
                </p>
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
  unseen: ReadonlySet<string>;
  selectedWorktreeId: string | null;
  registryChanged: boolean;
  collapsed: boolean;
  onToggle: () => void;
}

function RailProjectToggle({ project, sessions, unseen, selectedWorktreeId, registryChanged, collapsed, onToggle }: RailProjectToggleProps) {
  const marks = collapsedProjectMarks(project, sessions, unseen, selectedWorktreeId);
  const waiting = collapsed && marks.waiting;
  const hasUnseen = collapsed && marks.unseen;
  const heldSelection = collapsed && marks.selectedWorktree !== null ? shownWorktreeName(marks.selectedWorktree) : null;
  return (
    <button type="button" className={`rail-project-toggle ${heldSelection !== null ? 'selected' : ''}`} data-focus-key={sidebarFocusKey({ kind: 'project-toggle', projectId: project.id })} aria-expanded={!collapsed} aria-label={projectToggleLabel(project.name, { waiting, unseen: hasUnseen, registryChanged, selectedWorktreeName: heldSelection })} {...tip(project.name)} onClick={onToggle}>
      <span className="rail-project-marker" aria-hidden="true">
        {collapsed ? '▸' : '▾'}
        {projectRailMarker(project.name)}
      </span>
      {registryChanged && (
        <span className="registry-rail-mark" {...tip(REGISTRY_MARK_LABEL)} aria-hidden="true">
          {REGISTRY_RAIL_MARK}
        </span>
      )}
      {collapsed && (
        <span className="row-marks">
          <span className={`act-mark act-${waiting ? 'waiting' : 'none'}`} {...(waiting ? tip(COLLAPSED_WAITING_TEXT) : {})} aria-hidden="true">
            {waiting && WAITING_MARK}
          </span>
          <UnseenMark unseen={hasUnseen} tipText={COLLAPSED_UNSEEN_TEXT} />
        </span>
      )}
    </button>
  );
}

interface RailWorktreeRowProps {
  worktree: WorktreeView;
  railName: string;
  actionName: string;
  isMain: boolean;
  archived: boolean;
  sessions: SessionView[];
  unseen: ReadonlySet<string>;
  gate: GateView | null;
  keelLessBadge: GateBadge | null;
  selected: boolean;
  onSelect: () => void;
}

function RailWorktreeRow({ worktree, railName, actionName, isMain, archived, sessions, unseen, gate, keelLessBadge, selected, onSelect }: RailWorktreeRowProps) {
  const inWorktree = sessions.filter((session) => session.worktreeId === worktree.id);
  const activity = worktreeActivityMark(inWorktree.map((session) => session.state));
  const hasUnseen = anyUnseen(inWorktree, unseen);
  const showsGate = rowShowsGate(worktree);
  const badge = worktreeBadge(gate, keelLessBadge);
  const label = `${actionName}${isMain ? `, ${OWN_FOLDER_LABEL}` : ''}${worktree.folderGone ? `, ${FOLDER_GONE_ROW_TEXT}` : ''}${archived ? `, ${ARCHIVED_ROW_TEXT}` : ''}, ${activity.label}${hasUnseen ? `, ${UNSEEN_WORKTREE_TEXT}` : ''}${showsGate ? `, ${gateBadgeLabel(badge)}` : ''}`;
  return (
    <li>
      <button type="button" className={`rail-row ${selected ? 'selected' : ''}`} data-focus-key={sidebarFocusKey({ kind: 'worktree', worktreeId: worktree.id })} aria-current={selected} aria-label={label} {...tip(label)} onClick={onSelect}>
        <span className="row-marks">
          <span className={`act-mark act-${activityClass(activity.mark)}`} aria-hidden="true">
            {activity.mark || '·'}
          </span>
          <UnseenMark unseen={hasUnseen} tipText={UNSEEN_WORKTREE_TEXT} />
        </span>
        <span className="rail-name" aria-hidden="true">
          {railName}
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
  toggleRef?: Ref<HTMLButtonElement>;
  onFocus?: FocusEventHandler<HTMLElement>;
  onBlur?: FocusEventHandler<HTMLElement>;
  onToggle: () => void;
}

export function GateRail({ view, keelLessBadge, folderGone, expanded, toggleRef, onFocus, onBlur, onToggle }: GateRailProps) {
  const badge = worktreeBadge(view, keelLessBadge);
  const label = folderGone ? FOLDER_GONE_ROW_TEXT : gateBadgeLabel(badge);
  return (
    <aside className="gate-rail" aria-label="Gate" onFocus={onFocus} onBlur={onBlur}>
      <button type="button" className="rail-toggle" ref={toggleRef} aria-expanded={expanded} aria-label={`Gate panel, ${label}`} {...tip(label)} onClick={onToggle}>
        <span aria-hidden="true">{expanded ? '›' : '‹'}</span>
        <span className="rail-code" aria-hidden="true">
          {!folderGone && (badge === null ? '…' : GATE_BADGE_CODES[badge])}
        </span>
      </button>
    </aside>
  );
}

export function activityClass(mark: string): string {
  if (mark === WAITING_MARK) return 'waiting';
  if (mark === FAILED_MARK) return 'failed';
  if (mark === WORKING_MARK) return 'working';
  return 'none';
}
