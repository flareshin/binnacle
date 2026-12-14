import { useEffect, useRef, useState, type FocusEventHandler } from 'react';
import { MENU_ITEMS, shortcutText } from '../../shared/menu.ts';
import { ariaKeyShortcuts } from '../state/shortcuts.ts';
import { gateBadgesSettled, projectWideBadge, registryRowChanged, rowDrawsBadge, rowShowsGate, worktreeBadge, type GateView, type QueueEntry, type ShowUnread } from '../../shared/gate.ts';
import { describedTip, tip } from './Tooltip.tsx';
import type { ProjectView, SessionView, WorktreeTitles, WorktreeView } from '../../shared/ipc.ts';
import type { GateBadge } from '../../shared/types.ts';
import { containedText, containedTip, FOLDER_GONE_ROW_TEXT, folderGoneTip, OPEN_TABS_ARCHIVE_ERROR, UNLISTED_WORKTREE_NOTE, UNLISTED_WORKTREE_TEXT } from '../../shared/worktreeFolder.ts';
import { SIGNED_MARK, WAITING_MARK } from '../../shared/statusMarks.ts';
import { shownWorktreeName } from '../../shared/worktreeName.ts';
import { REGISTRY_MARK, REGISTRY_MARK_TIP, badgeParts, CHECKING_TEXT, EMPTY_QUEUE_TEXT, gateBadgeLabel, OWN_FOLDER_LABEL, OWN_FOLDER_TIP, gateBadgeTip, MERGE_READINESS_TOOLTIP, queueUnreadText, worktreeRowTip } from '../state/gateText.ts';
import { activityClass } from './Rails.tsx';
import { ownedWorktree, worktreeRowActions, archivedLineText, archivedWorktreeCount, ARCHIVED_ROW_TEXT, ARCHIVED_ROW_TIP, COLLAPSED_WAITING_TEXT, collapsedProjectMarks, drawnWorktrees, focusFirstKeyed, moveRowFocus, hiddenArchivedCount, isArchivedWorktree, NO_ARCHIVED_PATHS, projectToggleLabel, sidebarFocusKey, sidebarFocusKeys, worktreeActionName, worktreeActivityMark, type SidebarFocusRequest } from '../state/viewModel.ts';
import { anyUnseen, COLLAPSED_UNSEEN_TEXT, NO_UNSEEN_IDS, UNSEEN_WORKTREE_TEXT } from '../state/attention.ts';
import { UnseenMark } from './UnseenMark.tsx';

const AUTO_MERGE_TOOLTIP = "the auto_merge flag comes from the registry, which an agent can edit, until keel's show reports it";

const paletteShortcut = MENU_ITEMS['command-palette'].accelerator;

interface SidebarProps {
  onOpenPalette: () => void;
  projects: ProjectView[];
  sessions: SessionView[];
  unseen?: ReadonlySet<string>;
  worktreeTitles: WorktreeTitles;
  selectedWorktreeId: string | null;
  collapsedRoots: readonly string[];
  archivedPaths?: readonly string[];
  archivedShownProjectIds?: readonly string[];
  archiveError?: string | null;
  focusRequest?: SidebarFocusRequest | null;
  onFocused?: () => void;
  onFocus?: FocusEventHandler<HTMLElement>;
  onBlur?: FocusEventHandler<HTMLElement>;
  addProjectError: string | null;
  gates: ReadonlyMap<string, GateView>;
  keelLessBadge: GateBadge | null;
  queue: QueueEntry[];
  showUnread: ShowUnread[];
  approvalError: string | null;
  onOpenApproval: (chainId: string) => void;
  onSelectWorktree: (worktreeId: string) => void;
  onToggleProject: (project: ProjectView, collapsed: boolean) => void;
  onAddProject: () => void;
  onNewWorktree: (project: ProjectView) => void;
  onRemoveWorktree: (worktree: WorktreeView) => void;
  onArchiveWorktree: (worktree: WorktreeView, archived: boolean) => void;
  onToggleArchivedShown: (project: ProjectView) => void;
  onRemoveProject: (project: ProjectView) => void;
}

export function Sidebar(props: SidebarProps) {
  const { projects, sessions, unseen = NO_UNSEEN_IDS, selectedWorktreeId, addProjectError, archivedPaths = NO_ARCHIVED_PATHS, archivedShownProjectIds = [], archiveError = null, focusRequest = null, onFocused = () => {}, onAddProject } = props;
  const sidebarRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const keys = sidebarFocusKeys(focusRequest, projects, archivedPaths);
    if (keys === null) return;
    focusFirstKeyed(sidebarRef.current, keys);
    onFocused();
  }, [focusRequest, projects, archivedPaths, onFocused]);
  return (
    <aside ref={sidebarRef} className="sidebar" aria-label="Projects" onFocus={props.onFocus} onBlur={props.onBlur} onKeyDown={(event) => moveRowFocus(sidebarRef.current, event) && event.preventDefault()}>
      <button type="button" className="palette-launch" aria-haspopup="dialog" aria-keyshortcuts={ariaKeyShortcuts(paletteShortcut)} onClick={props.onOpenPalette}>
        <span>Search &amp; commands</span>
        <kbd>{shortcutText(paletteShortcut)}</kbd>
      </button>
      <div className="sidebar-header">
        <span>PROJECTS</span>
        <button type="button" className="icon-btn" {...tip('Add project')} aria-label="Add project" data-focus-key={sidebarFocusKey({ kind: 'add-project' })} onClick={onAddProject}>
          +
        </button>
      </div>
      {addProjectError && (
        <div className="inline-error" role="alert">
          {addProjectError}
        </div>
      )}
      {archiveError && (
        <div className="inline-error" role="alert">
          {archiveError}
        </div>
      )}
      <div className="project-tree">
        {projects.length === 0 ? (
          <div className="empty-state">
            <span>No projects</span>
          </div>
        ) : (
          projects.map((project) => (
            <ProjectGroup
              key={project.id}
              project={project}
              projects={projects}
              sessions={sessions}
              unseen={unseen}
              worktreeTitles={props.worktreeTitles}
              gates={props.gates}
              keelLessBadge={props.keelLessBadge}
              selectedWorktreeId={selectedWorktreeId}
              collapsed={props.collapsedRoots.includes(project.root)}
              archivedPaths={archivedPaths}
              showArchived={archivedShownProjectIds.includes(project.id)}
              onToggleArchivedShown={() => props.onToggleArchivedShown(project)}
              onArchiveWorktree={props.onArchiveWorktree}
              onToggle={() => props.onToggleProject(project, !props.collapsedRoots.includes(project.root))}
              onSelectWorktree={props.onSelectWorktree}
              onNewWorktree={() => props.onNewWorktree(project)}
              onRemoveWorktree={props.onRemoveWorktree}
              onRemoveProject={() => props.onRemoveProject(project)}
            />
          ))
        )}
      </div>
      <ApprovalQueue queue={props.queue} branchesOf={(entry) => queueBranches(projects, entry)} unread={props.showUnread.map((entry) => queueUnreadText(entry, nameOf(projects, entry.worktreeId)))} error={props.approvalError} onOpen={props.onOpenApproval} />
    </aside>
  );
}

interface ApprovalQueueProps {
  queue: QueueEntry[];
  branchesOf: (entry: QueueEntry) => string[];
  unread: string[];
  error: string | null;
  onOpen: (chainId: string) => void;
}

export function queueBranches(projects: ProjectView[], entry: QueueEntry): string[] {
  const known = new Set(projects.flatMap((project) => project.worktrees.map((worktree) => worktree.id)));
  return entry.worktreeIds.filter((worktreeId) => known.has(worktreeId)).map((worktreeId) => nameOf(projects, worktreeId));
}

function nameOf(projects: ProjectView[], worktreeId: string): string {
  const worktree = ownedWorktree(projects, worktreeId)?.worktree;
  return worktree ? shownWorktreeName(worktree) : worktreeId;
}

function ApprovalQueue({ queue, branchesOf, unread, error, onOpen }: ApprovalQueueProps) {
  return (
    <section className="approval-queue" aria-labelledby="aq-header">
      <h2 id="aq-header" className="aq-header">
        Needs your approval in Terminal.app ({queue.length})
      </h2>
      {queue.length === 0 ? (
        <div className="placeholder-note">{EMPTY_QUEUE_TEXT}</div>
      ) : (
        <ul className="aq-list">
          {queue.map((entry) => (
            <li key={entry.chainId}>
              <button type="button" className="text-row aq-row" onClick={() => onOpen(entry.chainId)}>
                <span className="aq-repo">{entry.repo}</span> <span className="aq-chain">{entry.chainId}</span>
                {branchesOf(entry).length > 0 && <span className="aq-branches"> · {branchesOf(entry).join(', ')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {unread.length > 0 && (
        <ul className="aq-list aq-unread">
          {unread.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
}

interface ProjectGroupProps {
  project: ProjectView;
  projects: ProjectView[];
  sessions: SessionView[];
  unseen: ReadonlySet<string>;
  worktreeTitles: WorktreeTitles;
  gates: ReadonlyMap<string, GateView>;
  keelLessBadge: GateBadge | null;
  selectedWorktreeId: string | null;
  collapsed: boolean;
  archivedPaths: readonly string[];
  showArchived: boolean;
  onToggleArchivedShown: () => void;
  onArchiveWorktree: (worktree: WorktreeView, archived: boolean) => void;
  onToggle: () => void;
  onSelectWorktree: (worktreeId: string) => void;
  onNewWorktree: () => void;
  onRemoveWorktree: (worktree: WorktreeView) => void;
  onRemoveProject: () => void;
}


function ProjectGroup({ project, projects, sessions, unseen, worktreeTitles, gates, keelLessBadge, selectedWorktreeId, collapsed, archivedPaths, showArchived, onToggleArchivedShown, onArchiveWorktree, onToggle, onSelectWorktree, onNewWorktree, onRemoveWorktree, onRemoveProject }: ProjectGroupProps) {
  const linkedWorktrees = project.worktrees.filter((worktree) => worktree.path !== project.root);
  const archivedCount = archivedWorktreeCount(project, archivedPaths);
  const badges = project.worktrees.filter(rowShowsGate).map((worktree) => worktreeBadge(gates.get(worktree.id) ?? null, keelLessBadge));
  const projectBadge = projectWideBadge(badges);
  const [settledBefore, setSettled] = useState(false);
  const badgesSettled = gateBadgesSettled(settledBefore, badges);
  if (badgesSettled !== settledBefore) setSettled(badgesSettled);
  const stillChecking = projectBadge === null && badges.some((badge) => badge === null);
  const marks = collapsedProjectMarks(project, sessions, unseen, selectedWorktreeId);
  const waiting = collapsed && marks.waiting;
  const hasUnseen = collapsed && marks.unseen;
  const heldSelection = collapsed && marks.selectedWorktree !== null ? shownWorktreeName(marks.selectedWorktree) : null;
  const registryChanged = registryRowChanged(project.worktrees.map((worktree) => worktree.id), gates);
  return (
    <div className="project-group">
      <div className={`project-row ${heldSelection !== null ? 'holds-selection' : ''}`} {...describedTip(project.root)} data-focus-row={sidebarFocusKey({ kind: 'project-toggle', projectId: project.id })}>
        <button type="button" className="project-toggle" aria-expanded={!collapsed} aria-label={projectToggleLabel(project.name, { waiting, unseen: hasUnseen, registryChanged, selectedWorktreeName: heldSelection })} data-focus-key={sidebarFocusKey({ kind: 'project-toggle', projectId: project.id })} onClick={onToggle}>
          <span className="project-chevron" aria-hidden="true">
            {collapsed ? '▸' : '▾'}
          </span>
          <span className="project-name">{project.name}</span>
          {collapsed && (
            <span className="row-marks">
              <span className={`act-mark act-${waiting ? 'waiting' : 'none'}`} {...(waiting ? tip(COLLAPSED_WAITING_TEXT) : {})} aria-hidden="true">
                {waiting && WAITING_MARK}
              </span>
              <UnseenMark unseen={hasUnseen} tipText={COLLAPSED_UNSEEN_TEXT} />
            </span>
          )}
        </button>
        <span className="row-actions">
          {project.problem === null && (
            <button type="button" className="icon-btn" {...tip('New worktree')} aria-label={`New worktree in ${project.name}`} onClick={onNewWorktree}>
              +
            </button>
          )}
          <button type="button" className="icon-btn" {...tip('Remove project')} aria-label={`Remove project ${project.name}`} onClick={onRemoveProject}>
            ×
          </button>
        </span>
        {heldSelection !== null && (
          <span className="project-selected" aria-hidden="true">
            ⎇ {heldSelection}
          </span>
        )}
        {(projectBadge !== null || stillChecking || registryChanged) && (
          <span className="project-badge-line">
            {projectBadge !== null && (
              <span className="gate-badge badge-dim project-badge" {...tip(gateBadgeTip(projectBadge))}>
                {projectBadge}
              </span>
            )}
            {stillChecking && <span className="gate-badge badge-dim project-badge">{CHECKING_TEXT}</span>}
            {registryChanged && (
              <span className="gate-badge badge-amber registry-mark" {...tip(REGISTRY_MARK_TIP)} aria-hidden="true">
                {REGISTRY_MARK}
              </span>
            )}
          </span>
        )}
      </div>
      {project.problem && (
        <div className="inline-error project-problem" role="alert" {...describedTip(project.root)}>
          {project.problem}
        </div>
      )}
      {!collapsed && drawnWorktrees(project, archivedPaths, showArchived, selectedWorktreeId).map((worktree) => (
        <WorktreeRow
          key={worktree.id}
          worktree={worktree}
          actionName={worktreeActionName(projects, project, worktree)}
          focusKey={sidebarFocusKey({ kind: 'worktree', worktreeId: worktree.id })}
          isMain={worktree.path === project.root}
          archived={isArchivedWorktree(worktree, project.root, archivedPaths)}
          sessionTitle={worktreeTitles[worktree.id] ?? null}
          sessions={sessions.filter((session) => session.worktreeId === worktree.id)}
          unseen={unseen}
          gate={gates.get(worktree.id) ?? null}
          keelLessBadge={keelLessBadge}
          projectBadge={projectBadge}
          badgesSettled={badgesSettled}
          selected={worktree.id === selectedWorktreeId}
          onSelect={() => onSelectWorktree(worktree.id)}
          onRemove={() => onRemoveWorktree(worktree)}
          onArchive={(archived) => onArchiveWorktree(worktree, archived)}
        />
      ))}
      {!collapsed && archivedCount > 0 && (
        <div className="archived-line">
          <span aria-live="polite">{archivedLineText(archivedCount, hiddenArchivedCount(project, archivedPaths, selectedWorktreeId), showArchived)}</span>
          <button type="button" className="link-btn" aria-expanded={showArchived} aria-label={`${showArchived ? 'Hide' : 'Show'} archived worktrees of ${project.name}`} data-focus-key={sidebarFocusKey({ kind: 'archived-toggle', projectId: project.id })} onClick={onToggleArchivedShown}>
            {showArchived ? 'Hide' : 'Show'}
          </button>
        </div>
      )}
      {!collapsed && !project.problem && linkedWorktrees.length === 0 && (
        <div className="empty-wt">
          <span>No other worktrees yet</span>
          <button type="button" className="link-btn" onClick={onNewWorktree}>
            + New worktree
          </button>
        </div>
      )}
    </div>
  );
}

interface WorktreeRowProps {
  worktree: WorktreeView;
  actionName: string;
  focusKey: string;
  isMain: boolean;
  archived: boolean;
  sessionTitle: string | null;
  sessions: SessionView[];
  unseen: ReadonlySet<string>;
  gate: GateView | null;
  keelLessBadge: GateBadge | null;
  projectBadge: GateBadge | null;
  badgesSettled: boolean;
  selected: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onArchive: (archived: boolean) => void;
}

function WorktreeRow({ worktree, actionName, focusKey, isMain, archived, sessionTitle, sessions, unseen, gate, keelLessBadge, projectBadge, badgesSettled, selected, onSelect, onRemove, onArchive }: WorktreeRowProps) {
  const actions = worktreeRowActions(isMain, worktree.unlisted === true, archived, sessions.length);
  const activity = worktreeActivityMark(sessions.map((session) => session.state));
  const hasUnseen = anyUnseen(sessions, unseen);
  const name = shownWorktreeName(worktree);
  const showsGate = rowShowsGate(worktree);
  const badge = worktreeBadge(gate, keelLessBadge);
  const parts = badgeParts(badge);
  return (
    <div className={`worktree-line ${selected ? 'selected' : ''} ${archived ? 'archived' : ''}`} data-focus-row={focusKey}>
      <button
        type="button"
        className={`worktree-row ${selected ? 'selected' : ''}`}
        aria-current={selected}
        aria-label={`${actionName}${isMain ? `, ${OWN_FOLDER_LABEL}` : ''}${worktree.folderGone ? `, ${FOLDER_GONE_ROW_TEXT}` : ''}${worktree.unlisted ? `, ${UNLISTED_WORKTREE_TEXT}` : ''}${archived ? `, ${ARCHIVED_ROW_TEXT}` : ''}${worktree.containedIn === undefined ? '' : `, ${containedText(worktree.containedIn)}`}, ${activity.label}${hasUnseen ? `, ${UNSEEN_WORKTREE_TEXT}` : ''}${showsGate ? `, ${gateBadgeLabel(badge)}` : ''}${sessionTitle === null ? '' : `, session title: ${sessionTitle}`}`}
        {...tip(worktreeRowTip(name, worktree.path))}
        aria-description={worktree.path}
        data-focus-key={focusKey}
        onClick={onSelect}
      >
        <span className="wt-name">⎇ {name}</span>
        {isMain && (
          <span className="wt-own-folder" {...tip(OWN_FOLDER_TIP)} aria-hidden="true">
            {OWN_FOLDER_LABEL}
          </span>
        )}
        <span className="row-marks">
          <span className={`act-mark act-${activityClass(activity.mark)}`} {...tip(activity.label)} aria-hidden="true">
            {activity.mark}
          </span>
          <UnseenMark unseen={hasUnseen} tipText={UNSEEN_WORKTREE_TEXT} />
        </span>
        {worktree.folderGone && (
          <span className="wt-unlisted" {...tip(folderGoneTip(worktree.path))} aria-hidden="true">
            {FOLDER_GONE_ROW_TEXT}
          </span>
        )}
        {worktree.unlisted && (
          <span className="wt-unlisted" {...tip(UNLISTED_WORKTREE_NOTE)} aria-hidden="true">
            {UNLISTED_WORKTREE_TEXT}
          </span>
        )}
        {archived && (
          <span className="wt-unlisted" {...tip(ARCHIVED_ROW_TIP)} aria-hidden="true">
            {ARCHIVED_ROW_TEXT}
          </span>
        )}
        {worktree.containedIn !== undefined && (
          <span className="wt-contained" {...tip(containedTip(worktree.containedIn))} aria-hidden="true">
            {containedText(worktree.containedIn)}
          </span>
        )}
        {sessionTitle !== null && (
          <span className="wt-title" {...tip(sessionTitle)}>
            {sessionTitle}
          </span>
        )}
        {showsGate && rowDrawsBadge(badge, projectBadge, badgesSettled) && (
          <span className="wt-badge-line" aria-hidden="true">
            <span className={`gate-badge badge-${parts.style}`} {...tip(gateBadgeTip(badge))}>
              {parts.style === 'signed' && `${SIGNED_MARK} `}
              {parts.text}
              {parts.starred && (
                <sup className="star" {...tip(badge === 'auto-merge PASS*' ? AUTO_MERGE_TOOLTIP : MERGE_READINESS_TOOLTIP)}>
                  *
                </sup>
              )}
            </span>
          </span>
        )}
      </button>
      {actions.archive && (
        <button type="button" className="icon-btn wt-remove" {...tip('Archive worktree')} aria-label={`Archive worktree ${actionName}`} onClick={() => onArchive(true)}>
          ↓
        </button>
      )}
      {actions.archiveHeldByTabs && (
        <button type="button" className="icon-btn wt-remove" disabled {...describedTip(OPEN_TABS_ARCHIVE_ERROR)} aria-label={`Archive worktree ${actionName}`}>
          ↓
        </button>
      )}
      {actions.unarchive && (
        <button type="button" className="link-btn wt-unarchive" {...tip('Show this worktree in the sidebar again')} aria-label={`Unarchive worktree ${actionName}`} onClick={() => onArchive(false)}>
          Unarchive
        </button>
      )}
      {actions.remove && (
        <button type="button" className="icon-btn wt-remove" {...tip('Remove worktree')} aria-label={`Remove worktree ${actionName}`} onClick={onRemove}>
          ×
        </button>
      )}
    </div>
  );
}
