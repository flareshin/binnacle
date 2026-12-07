import type { ProjectView, SessionView, WorktreeView } from '../../shared/ipc.ts';
import { worktreeActivityMark } from '../state/viewModel.ts';

interface SidebarProps {
  projects: ProjectView[];
  sessions: SessionView[];
  selectedWorktreeId: string | null;
  addProjectError: string | null;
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
        <button type="button" className="icon-btn" title="Add project" aria-label="Add project" onClick={onAddProject}>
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
              selectedWorktreeId={selectedWorktreeId}
              onSelectWorktree={props.onSelectWorktree}
              onNewWorktree={() => props.onNewWorktree(project)}
              onRemoveWorktree={props.onRemoveWorktree}
              onRemoveProject={() => props.onRemoveProject(project)}
            />
          ))
        )}
      </div>
      <div className="approval-queue">
        <div className="aq-header">Needs your approval in Terminal.app</div>
        <div className="placeholder-note">Approval queue arrives in stage 3</div>
      </div>
    </aside>
  );
}

interface ProjectGroupProps {
  project: ProjectView;
  sessions: SessionView[];
  selectedWorktreeId: string | null;
  onSelectWorktree: (worktreeId: string) => void;
  onNewWorktree: () => void;
  onRemoveWorktree: (worktree: WorktreeView) => void;
  onRemoveProject: () => void;
}

function ProjectGroup({ project, sessions, selectedWorktreeId, onSelectWorktree, onNewWorktree, onRemoveWorktree, onRemoveProject }: ProjectGroupProps) {
  const linkedWorktrees = project.worktrees.filter((worktree) => worktree.path !== project.root);
  return (
    <div className="project-group">
      <div className="project-row" title={project.root}>
        <span className="project-name">▾ {project.name}</span>
        <span className="row-actions">
          <button type="button" className="icon-btn" title="New worktree" aria-label={`New worktree in ${project.name}`} onClick={onNewWorktree}>
            +
          </button>
          <button type="button" className="icon-btn" title="Remove project" aria-label={`Remove project ${project.name}`} onClick={onRemoveProject}>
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
          sessions={sessions.filter((session) => session.worktreeId === worktree.id)}
          selected={worktree.id === selectedWorktreeId}
          onSelect={() => onSelectWorktree(worktree.id)}
          onRemove={() => onRemoveWorktree(worktree)}
        />
      ))}
      {!project.problem && linkedWorktrees.length === 0 && (
        <div className="empty-wt">
          <span>No worktrees yet</span>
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
  sessions: SessionView[];
  selected: boolean;
  onSelect: () => void;
  onRemove: () => void;
}

function WorktreeRow({ worktree, isMain, sessions, selected, onSelect, onRemove }: WorktreeRowProps) {
  const activity = worktreeActivityMark(sessions.map((session) => session.state));
  const name = worktreeName(worktree);
  return (
    <div className={`worktree-line ${selected ? 'selected' : ''}`}>
      <button
        type="button"
        className={`worktree-row ${selected ? 'selected' : ''}`}
        aria-current={selected}
        aria-label={`${name}, ${activity.label}`}
        title={worktree.path}
        onClick={onSelect}
      >
        <span className="wt-name">⎇ {name}</span>
        <span className={`act-mark act-${markClass(activity.mark)}`} title={activity.label} aria-hidden="true">
          {activity.mark}
        </span>
      </button>
      {!isMain && (
        <button type="button" className="icon-btn wt-remove" title="Remove worktree" aria-label={`Remove worktree ${name}`} onClick={onRemove}>
          ×
        </button>
      )}
    </div>
  );
}

export function worktreeName(worktree: WorktreeView): string {
  if (worktree.branch) return worktree.branch;
  return worktree.head ? `detached ${worktree.head.slice(0, 8)}` : 'detached';
}

function markClass(mark: string): string {
  if (mark === '●') return 'waiting';
  if (mark === '▲') return 'failed';
  if (mark === '◌') return 'working';
  return 'none';
}
