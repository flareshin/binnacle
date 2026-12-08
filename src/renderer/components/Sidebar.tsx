import { projectWideBadge, worktreeBadge, type GateView, type QueueEntry, type ShowUnread } from '../../shared/gate.ts';
import { describedTip, tip } from './Tooltip.tsx';
import type { ProjectView, SessionView, WorktreeTitles, WorktreeView } from '../../shared/ipc.ts';
import type { GateBadge } from '../../shared/types.ts';
import { worktreeName } from '../../shared/worktreeName.ts';
import { badgeParts, EMPTY_QUEUE_TEXT, gateBadgeLabel, OWN_FOLDER_LABEL, OWN_FOLDER_TIP, gateBadgeTip, MERGE_READINESS_TOOLTIP, queueUnreadText, worktreeRowTip } from '../state/gateText.ts';
import { activityClass } from './Rails.tsx';
import { worktreeActivityMark } from '../state/viewModel.ts';

const AUTO_MERGE_TOOLTIP = "the auto_merge flag comes from the registry, which an agent can edit, until keel's show reports it";

interface SidebarProps {
  projects: ProjectView[];
  sessions: SessionView[];
  worktreeTitles: WorktreeTitles;
  selectedWorktreeId: string | null;
  addProjectError: string | null;
  gates: ReadonlyMap<string, GateView>;
  keelLessBadge: GateBadge | null;
  queue: QueueEntry[];
  showUnread: ShowUnread[];
  approvalError: string | null;
  onOpenApproval: (chainId: string) => void;
  onSelectWorktree: (worktreeId: string) => void;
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
            <button type="button" className="btn-ui" onClick={onAddProject}>
              + Add project
            </button>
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
  onSelectWorktree: (worktreeId: string) => void;
  onNewWorktree: () => void;
  onRemoveWorktree: (worktree: WorktreeView) => void;
  onRemoveProject: () => void;
}

function ProjectGroup({ project, sessions, worktreeTitles, gates, keelLessBadge, selectedWorktreeId, onSelectWorktree, onNewWorktree, onRemoveWorktree, onRemoveProject }: ProjectGroupProps) {
  const linkedWorktrees = project.worktrees.filter((worktree) => worktree.path !== project.root);
  const projectBadge = projectWideBadge(project.worktrees.map((worktree) => worktreeBadge(gates.get(worktree.id) ?? null, keelLessBadge)));
  return (
    <div className="project-group">
      <div className="project-row" {...describedTip(project.root)}>
        <span className="project-name">
          ▾ {project.name}
          {projectBadge !== null && (
            <span className="gate-badge badge-dim project-badge" {...tip(gateBadgeTip(projectBadge))}>
              {projectBadge}
            </span>
          )}
        </span>
        <span className="row-actions">
          <button type="button" className="icon-btn" {...tip('New worktree')} aria-label={`New worktree in ${project.name}`} onClick={onNewWorktree}>
            +
          </button>
          <button type="button" className="icon-btn" {...tip('Remove project')} aria-label={`Remove project ${project.name}`} onClick={onRemoveProject}>
            ×
          </button>
        </span>
      </div>
      {project.problem && (
        <div className="inline-error" role="alert">
          {project.problem}
        </div>
      )}
      {project.worktrees.map((worktree) => (
        <WorktreeRow
          key={worktree.id}
          worktree={worktree}
          isMain={worktree.path === project.root}
          sessionTitle={worktreeTitles[worktree.id] ?? null}
          sessions={sessions.filter((session) => session.worktreeId === worktree.id)}
          gate={gates.get(worktree.id) ?? null}
          keelLessBadge={keelLessBadge}
          projectBadge={projectBadge}
          selected={worktree.id === selectedWorktreeId}
          onSelect={() => onSelectWorktree(worktree.id)}
          onRemove={() => onRemoveWorktree(worktree)}
        />
      ))}
      {!project.problem && linkedWorktrees.length === 0 && (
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
  selected: boolean;
  onSelect: () => void;
  onRemove: () => void;
}

function WorktreeRow({ worktree, isMain, sessionTitle, sessions, gate, keelLessBadge, projectBadge, selected, onSelect, onRemove }: WorktreeRowProps) {
  const activity = worktreeActivityMark(sessions.map((session) => session.state));
  const name = worktreeName(worktree);
  const badge = worktreeBadge(gate, keelLessBadge);
  const badgeOnProject = projectBadge !== null && badge === projectBadge;
  const parts = badgeParts(badge);
  return (
    <div className={`worktree-line ${selected ? 'selected' : ''}`}>
      <button
        type="button"
        className={`worktree-row ${selected ? 'selected' : ''}`}
        aria-current={selected}
        aria-label={`${name}${isMain ? `, ${OWN_FOLDER_LABEL}` : ''}, ${activity.label}, ${gateBadgeLabel(badge)}${sessionTitle === null ? '' : `, session title: ${sessionTitle}`}`}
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
        {sessionTitle !== null && (
          <span className="wt-title" {...tip(sessionTitle)}>
            {sessionTitle}
          </span>
        )}
        {!badgeOnProject && (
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
      {!isMain && (
        <button type="button" className="icon-btn wt-remove" {...tip('Remove worktree')} aria-label={`Remove worktree ${name}`} onClick={onRemove}>
          ×
        </button>
      )}
    </div>
  );
}
