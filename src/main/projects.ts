import path from 'node:path';
import type { AddProjectResult, ProjectView, WorktreeView } from '../shared/ipc.ts';
import type { GitRunner } from './git.ts';
import { parseWorktreePorcelain } from './worktrees.ts';

export type { GitRunner } from './git.ts';

export interface WorktreeLocation {
  project: ProjectView;
  worktree: WorktreeView;
  isMain: boolean;
}

type ListedWorktrees = { ok: true; worktrees: WorktreeView[] } | { ok: false; error: string };

export class ProjectRegistry {
  readonly #projects: ProjectView[] = [];
  #nextId = 1;

  async addFromFolder(folder: string, git: GitRunner): Promise<AddProjectResult> {
    const toplevel = await git('showToplevel', folder);
    if (!toplevel.ok) return { ok: false, error: 'Not a git repository', detail: folder };
    const root = toplevel.stdout.trim();
    const existing = this.#projects.find((project) => project.root === root);
    if (existing) return { ok: false, error: 'Already added', detail: root, projectId: existing.id };

    const listed = await this.#listWorktrees(root, [], git);
    if (!listed.ok) return { ok: false, error: 'Git failed', detail: root };
    const project = this.#push(root, listed.worktrees, null);
    return { ok: true, project: structuredClone(project) };
  }

  async restore(root: string, git: GitRunner): Promise<ProjectView> {
    const existing = this.#projects.find((project) => project.root === root);
    if (existing) return structuredClone(existing);
    const toplevel = await git('showToplevel', root);
    if (!toplevel.ok || toplevel.stdout.trim() !== root) return structuredClone(this.#push(root, [], 'Not a git repository'));
    const listed = await this.#listWorktrees(root, [], git);
    return structuredClone(this.#push(root, listed.ok ? listed.worktrees : [], listed.ok ? null : listed.error));
  }

  async refresh(projectId: string, git: GitRunner): Promise<boolean> {
    const project = this.#projects.find((candidate) => candidate.id === projectId);
    if (!project) return false;
    const listed = await this.#listWorktrees(project.root, project.worktrees, git);
    if (!listed.ok) {
      project.problem = listed.error;
      return false;
    }
    project.worktrees = listed.worktrees;
    project.problem = null;
    return true;
  }

  remove(projectId: string): ProjectView | null {
    const index = this.#projects.findIndex((project) => project.id === projectId);
    if (index === -1) return null;
    const [removed] = this.#projects.splice(index, 1);
    return structuredClone(removed!);
  }

  project(projectId: string): ProjectView | null {
    const project = this.#projects.find((candidate) => candidate.id === projectId);
    return project ? structuredClone(project) : null;
  }

  locate(worktreeId: string): WorktreeLocation | null {
    for (const project of this.#projects) {
      const worktree = project.worktrees.find((candidate) => candidate.id === worktreeId);
      if (worktree) return structuredClone({ project, worktree, isMain: worktree.path === project.root });
    }
    return null;
  }

  worktreePath(worktreeId: string): string | null {
    return this.locate(worktreeId)?.worktree.path ?? null;
  }

  roots(): string[] {
    return this.#projects.map((project) => project.root);
  }

  views(): ProjectView[] {
    return structuredClone(this.#projects);
  }

  #push(root: string, worktrees: WorktreeView[], problem: string | null): ProjectView {
    const project: ProjectView = { id: this.#newId('p'), name: path.basename(root), root, problem, worktrees };
    this.#projects.push(project);
    return project;
  }

  async #listWorktrees(root: string, known: readonly WorktreeView[], git: GitRunner): Promise<ListedWorktrees> {
    const listed = await git('worktreeList', root);
    if (!listed.ok) return { ok: false, error: 'Git failed' };
    const worktrees = parseWorktreePorcelain(listed.stdout)
      .filter((entry) => !entry.bare)
      .map((entry) => ({
        id: known.find((worktree) => worktree.path === entry.path)?.id ?? this.#newId('w'),
        path: entry.path,
        branch: entry.branch,
        head: entry.head,
      }));
    return { ok: true, worktrees };
  }

  #newId(prefix: string): string {
    return `${prefix}${this.#nextId++}`;
  }
}
