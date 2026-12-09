import { useState } from 'react';
import { gateBadgesSettled, projectWideBadge, rowDrawsBadge, rowShowsGate, worktreeBadge, type GateView, type QueueEntry, type ShowUnread } from '../../shared/gate.ts';
import { describedTip, tip } from './Tooltip.tsx';
import type { ProjectView, SessionView, WorktreeTitles, WorktreeView } from '../../shared/ipc.ts';
import type { GateBadge } from '../../shared/types.ts';
import { FOLDER_GONE_ROW_TEXT, folderGoneTip, UNLISTED_WORKTREE_NOTE, UNLISTED_WORKTREE_TEXT } from '../../shared/worktreeFolder.ts';
import { worktreeName } from '../../shared/worktreeName.ts';
import { badgeParts, CHECKING_TEXT, EMPTY_QUEUE_TEXT, gateBadgeLabel, OWN_FOLDER_LABEL, OWN_FOLDER_TIP, gateBadgeTip, MERGE_READINESS_TOOLTIP, queueUnreadText, worktreeRowTip } from '../state/gateText.ts';
import { activityClass } from './Rails.tsx';
import { COLLAPSED_WAITING_TEXT, collapsedProjectMarks, projectToggleLabel, worktreeActivityMark } from '../state/viewModel.ts';

const AUTO_MERGE_TOOLTIP = "the auto_merge flag comes from the registry, which an agent can edit, until keel's show reports it";

interface SidebarProps {
  projects: ProjectView[];
  sessions: SessionView[];
  worktreeTitles: WorktreeTitles;
  selectedWorktreeId: string | null;
  collapsedRoots: readonly string[];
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
  onRemoveProject: (project: ProjectView) => void;
}

export function Sidebar(props: SidebarProps) {
  const { projects, sessions, selectedWorktreeId, addProjectError, onAddProject } = props;
  return (
    <aside className="sidebar" aria-label="Projects">
      <div className="sidebar-header">
        <span>PROJECTS</span>
        <button type="button" className="icon-btn" {...tip('Add project')} aria-label="Add project" onClick={onAddProject}>
          +
        </button>
      </div>
      {addProjectError && (
        <div className="inline-error" role="alert">
          {addProjectError}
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
              sessions={sessions}
              worktreeTitles={props.worktreeTitles}
              gates={props.gates}
              keelLessBadge={props.keelLessBadge}
              selectedWorktreeId={selectedWorktreeId}
              collapsed={props.collapsedRoots.includes(project.root)}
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
  const worktree = projects.flatMap((project) => project.worktrees).find((candidate) => candidate.id === worktreeId);
  return worktree ? worktreeName(worktree) : worktreeId;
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
  sessions: SessionView[];
  worktreeTitles: WorktreeTitles;
  gates: ReadonlyMap<string, GateView>;
  keelLessBadge: GateBadge | null;
  selectedWorktreeId: string | null;
  collapsed: boolean;
  onToggle: () => void;
  onSelectWorktree: (worktreeId: string) => void;
  onNewWorktree: () => void;
  onRemoveWorktree: (worktree: WorktreeView) => void;
  onRemoveProject: () => void;
}

const WAITING_MARK = '●';

function ProjectGroup({ project, sessions, worktreeTitles, gates, keelLessBadge, selectedWorktreeId, collapsed, onToggle, onSelectWorktree, onNewWorktree, onRemoveWorktree, onRemoveProject }: ProjectGroupProps) {
  const linkedWorktrees = project.worktrees.filter((worktree) => worktree.path !== project.root);
  const badges = project.worktrees.filter(rowShowsGate).map((worktree) => worktreeBadge(gates.get(worktree.id) ?? null, keelLessBadge));
  const projectBadge = projectWideBadge(badges);
  const [settledBefore, setSettled] = useState(false);
  const badgesSettled = gateBadgesSettled(settledBefore, badges);
  if (badgesSettled !== settledBefore) setSettled(badgesSettled);
  const stillChecking = projectBadge === null && badges.some((badge) => badge === null);
  const marks = collapsedProjectMarks(project, sessions, selectedWorktreeId);
  const waiting = collapsed && marks.waiting;
  const heldSelection = collapsed && marks.selectedWorktree !== null ? worktreeName(marks.selectedWorktree) : null;
  return (
    <div className="project-group">
      <div className={`project-row ${heldSelection !== null ? 'holds-selection' : ''}`} {...describedTip(project.root)}>
        <button type="button" className="project-toggle" aria-expanded={!collapsed} aria-label={projectToggleLabel(project.name, waiting, heldSelection)} onClick={onToggle}>
          <span className="project-chevron" aria-hidden="true">
            {collapsed ? '▸' : '▾'}
          </span>
          <span className="project-name">{project.name}</span>
          {waiting && (
            <span className="act-mark act-waiting" {...tip(COLLAPSED_WAITING_TEXT)} aria-hidden="true">
              {WAITING_MARK}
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
        {(projectBadge !== null || stillChecking) && (
          <span className="project-badge-line">
            {projectBadge !== null ? (
              <span className="gate-badge badge-dim project-badge" {...tip(gateBadgeTip(projectBadge))}>
                {projectBadge}
              </span>
            ) : (
              <span className="gate-badge badge-dim project-badge">{CHECKING_TEXT}</span>
            )}
          </span>
        )}
      </div>
      {project.problem && (
        <div className="inline-error project-problem" role="alert" {...describedTip(project.root)}>
          {project.problem}
        </div>
      )}
      {!collapsed && project.worktrees.map((worktree) => (
        <WorktreeRow
          key={worktree.id}
          worktree={worktree}
          isMain={worktree.path === project.root}
          sessionTitle={worktreeTitles[worktree.id] ?? null}
          sessions={sessions.filter((session) => session.worktreeId === worktree.id)}
          gate={gates.get(worktree.id) ?? null}
          keelLessBadge={keelLessBadge}
          projectBadge={projectBadge}
          badgesSettled={badgesSettled}
          selected={worktree.id === selectedWorktreeId}
          onSelect={() => onSelectWorktree(worktree.id)}
          onRemove={() => onRemoveWorktree(worktree)}
        />
      ))}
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
  isMain: boolean;
  sessionTitle: string | null;
  sessions: SessionView[];
  gate: GateView | null;
  keelLessBadge: GateBadge | null;
  projectBadge: GateBadge | null;
  badgesSettled: boolean;
  selected: boolean;
  onSelect: () => void;
  onRemove: () => void;
}

function WorktreeRow({ worktree, isMain, sessionTitle, sessions, gate, keelLessBadge, projectBadge, badgesSettled, selected, onSelect, onRemove }: WorktreeRowProps) {
  const activity = worktreeActivityMark(sessions.map((session) => session.state));
  const name = worktreeName(worktree);
  const showsGate = rowShowsGate(worktree);
  const badge = worktreeBadge(gate, keelLessBadge);
  const parts = badgeParts(badge);
  return (
    <div className={`worktree-line ${selected ? 'selected' : ''}`}>
      <button
        type="button"
        className={`worktree-row ${selected ? 'selected' : ''}`}
        aria-current={selected}
        aria-label={`${name}${isMain ? `, ${OWN_FOLDER_LABEL}` : ''}${worktree.folderGone ? `, ${FOLDER_GONE_ROW_TEXT}` : ''}${worktree.unlisted ? `, ${UNLISTED_WORKTREE_TEXT}` : ''}, ${activity.label}${showsGate ? `, ${gateBadgeLabel(badge)}` : ''}${sessionTitle === null ? '' : `, session title: ${sessionTitle}`}`}
        {...tip(worktreeRowTip(name, worktree.path))}
        aria-description={worktree.path}
        onClick={onSelect}
      >
        <span className="wt-name">⎇ {name}</span>
        {isMain && (
          <span className="wt-own-folder" {...tip(OWN_FOLDER_TIP)} aria-hidden="true">
            {OWN_FOLDER_LABEL}
          </span>
        )}
        <span className={`act-mark act-${activityClass(activity.mark)}`} {...tip(activity.label)} aria-hidden="true">
          {activity.mark}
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
        {sessionTitle !== null && (
          <span className="wt-title" {...tip(sessionTitle)}>
            {sessionTitle}
          </span>
        )}
        {showsGate && rowDrawsBadge(badge, projectBadge, badgesSettled) && (
          <span className="wt-badge-line" aria-hidden="true">
            <span className={`gate-badge badge-${parts.style}`} {...tip(gateBadgeTip(badge))}>
              {parts.style === 'signed' && '⚿ '}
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
      {!isMain && !worktree.unlisted && (
        <button type="button" className="icon-btn wt-remove" {...tip('Remove worktree')} aria-label={`Remove worktree ${name}`} onClick={onRemove}>
          ×
        </button>
      )}
    </div>
  );
}
