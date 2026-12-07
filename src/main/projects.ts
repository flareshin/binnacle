import path from 'node:path';
import type { AddProjectResult, ProjectView } from '../shared/ipc.ts';
import type { GitCommandName, GitResult } from './git.ts';
import { parseWorktreePorcelain } from './worktrees.ts';

export type GitRunner = (name: GitCommandName, cwd: string) => Promise<GitResult>;

export class ProjectRegistry {
  readonly #projects: ProjectView[] = [];
  #nextId = 1;

  async addFromFolder(folder: string, git: GitRunner): Promise<AddProjectResult> {
    const toplevel = await git('showToplevel', folder);
    if (!toplevel.ok) return { ok: false, error: 'Not a git repository' };
    const root = toplevel.stdout.trim();
    if (this.#projects.some((project) => project.root === root)) return { ok: false, error: 'Already added' };

    const listed = await git('worktreeList', root);
    if (!listed.ok) return { ok: false, error: 'Git failed' };

    const project: ProjectView = {
      id: this.#newId('p'),
      name: path.basename(root),
      root,
      worktrees: parseWorktreePorcelain(listed.stdout)
        .filter((entry) => !entry.bare)
        .map((entry) => ({ id: this.#newId('w'), path: entry.path, branch: entry.branch, head: entry.head })),
    };
    this.#projects.push(project);
    return { ok: true, project: structuredClone(project) };
  }

  worktreePath(worktreeId: string): string | null {
    for (const project of this.#projects) {
      const worktree = project.worktrees.find((candidate) => candidate.id === worktreeId);
      if (worktree) return worktree.path;
    }
    return null;
  }

  views(): ProjectView[] {
    return structuredClone(this.#projects);
  }

  #newId(prefix: string): string {
    return `${prefix}${this.#nextId++}`;
  }
}
