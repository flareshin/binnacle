import type { ProjectView, SessionView, WorktreeView } from '../../shared/ipc.ts';
import { worktreeActivityMark } from '../state/viewModel.ts';

interface SidebarProps {
  projects: ProjectView[];
  sessions: SessionView[];
  selectedWorktreeId: string | null;
  addProjectError: string | null;
  onSelectWorktree: (worktreeId: string) => void;
  onAddProject: () => void;
}

export function Sidebar({ projects, sessions, selectedWorktreeId, addProjectError, onSelectWorktree, onAddProject }: SidebarProps) {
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
            <button type="button" className="btn-ui" onClick={onAddProject}>
              + Add project
            </button>
          </div>
        ) : (
          projects.map((project) => (
            <div className="project-group" key={project.id}>
              <div className="project-row" title={project.root}>
                ▾ {project.name}
              </div>
              {project.worktrees.length === 0 ? (
                <div className="empty-wt">No worktrees</div>
              ) : (
                project.worktrees.map((worktree) => (
                  <WorktreeRow
                    key={worktree.id}
                    worktree={worktree}
                    sessions={sessions.filter((session) => session.worktreeId === worktree.id)}
                    selected={worktree.id === selectedWorktreeId}
                    onSelect={() => onSelectWorktree(worktree.id)}
                  />
                ))
              )}
            </div>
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

interface WorktreeRowProps {
  worktree: WorktreeView;
  sessions: SessionView[];
  selected: boolean;
  onSelect: () => void;
}

function WorktreeRow({ worktree, sessions, selected, onSelect }: WorktreeRowProps) {
  const activity = worktreeActivityMark(sessions.map((session) => session.state));
  const name = worktreeName(worktree);
  return (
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
