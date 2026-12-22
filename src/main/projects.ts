import path from 'node:path';
import { BARE_REPOSITORY_ERROR, type AddProjectResult, type ProjectView, type WorktreeView } from '../shared/ipc.ts';
import { isCommitId, isFolderGone, type FolderPresence, type GitResult, type GitRunner } from './git.ts';
import { fullBaseRef, originDefaultRef } from './worktreeOps.ts';
import { parseWorktreePorcelain, type WorktreeEntry } from './worktrees.ts';

export type { GitRunner } from './git.ts';


export interface WorktreeLocation {
  project: ProjectView;
  worktree: WorktreeView;
  isMain: boolean;
}

const NOT_A_REPOSITORY = 'Not a git repository';

type ListedWorktrees = { ok: true; worktrees: WorktreeView[] } | { ok: false; error: string };

export class ProjectRegistry {
  readonly #projects: ProjectView[] = [];
  readonly #presence: (folder: string) => FolderPresence;
  readonly #rootsChanged: (roots: readonly string[]) => void;
  readonly #lastRefresh = new Map<string, Promise<unknown>>();
  #nextId = 1;

  constructor(presence: (folder: string) => FolderPresence, rootsChanged: (roots: readonly string[]) => void = () => undefined) {
    this.#presence = presence;
    this.#rootsChanged = rootsChanged;
  }

  async addFromFolder(folder: string, git: GitRunner): Promise<AddProjectResult> {
    const checkout = await checkoutOf(folder, git);
    if (!checkout.ok) return checkout;
    const listedThere = await git('worktreeList', checkout.toplevel);
    const root = await this.#mainCheckoutOf(checkout.toplevel, listedThere, git);
    const existing = this.#projects.find((project) => project.root === root);
    if (existing) return { ok: false, error: 'Already added', detail: root, projectId: existing.id, ...pickedWorktreeOf(existing, checkout.toplevel) };

    const listed = await this.#worktreesFrom(listedThere, root, git);
    if (!listed.ok) return { ok: false, error: 'Git failed', detail: root };
    const project = this.#push(root, listed.worktrees, null);
    return { ok: true, project: structuredClone(project) };
  }

  async #mainCheckoutOf(toplevel: string, listedThere: GitResult, git: GitRunner): Promise<string> {
    const first = firstWorktreeIn(listedThere);
    if (first === null || first === toplevel) return toplevel;
    const firstToplevel = await git('showToplevel', first);
    return firstToplevel.ok ? firstToplevel.stdout.trim() : toplevel;
  }

  async restore(root: string, git: GitRunner): Promise<ProjectView> {
    const existing = this.#projects.find((project) => project.root === root);
    if (existing) return structuredClone(existing);
    const listed = await this.#readProject(root, git);
    return structuredClone(this.#push(root, listed.ok ? listed.worktrees : [], listed.ok ? null : listed.error));
  }

  refresh(projectId: string, git: GitRunner, keepUnlisted: (worktreeId: string) => boolean = () => false): Promise<boolean> {
    const refreshNow = () => this.#refreshNow(projectId, git, keepUnlisted);
    const previous = this.#lastRefresh.get(projectId) ?? Promise.resolve();
    const refreshed = previous.then(refreshNow, refreshNow);
    this.#lastRefresh.set(projectId, refreshed);
    return refreshed;
  }

  async #refreshNow(projectId: string, git: GitRunner, keepUnlisted: (worktreeId: string) => boolean): Promise<boolean> {
    const project = this.#projects.find((candidate) => candidate.id === projectId);
    if (!project) return false;
    const listed = await this.#readProject(project.root, git, () => project.worktrees);
    if (!listed.ok) {
      project.problem = listed.error;
      project.worktrees = project.worktrees.map((worktree) => this.#withFolderPresence(worktree));
      return false;
    }
    const listedPaths = new Set(listed.worktrees.map((worktree) => worktree.path));
    const kept = project.worktrees.filter((worktree) => !listedPaths.has(worktree.path) && keepUnlisted(worktree.id)).map((worktree) => this.#withFolderPresence({ ...worktree, unlisted: true }));
    project.worktrees = [...listed.worktrees, ...kept];
    project.problem = null;
    return true;
  }

  remove(projectId: string): ProjectView | null {
    const index = this.#projects.findIndex((project) => project.id === projectId);
    if (index === -1) return null;
    const [removed] = this.#projects.splice(index, 1);
    this.#lastRefresh.delete(projectId);
    this.#announceRoots();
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
    this.#announceRoots();
    return project;
  }

  #announceRoots(): void {
    this.#rootsChanged(this.#projects.map((project) => project.root));
  }

  async #readProject(root: string, git: GitRunner, knownAfterRead?: () => readonly WorktreeView[]): Promise<ListedWorktrees> {
    const toplevel = await git('showToplevel', root);
    if (!toplevel.ok && isFolderGone(toplevel)) return { ok: false, error: toplevel.stderr };
    if (!toplevel.ok || toplevel.stdout.trim() !== root) return { ok: false, error: NOT_A_REPOSITORY };
    return this.#listWorktrees(root, git, knownAfterRead);
  }

  async #listWorktrees(root: string, git: GitRunner, knownAfterRead: () => readonly WorktreeView[] = () => []): Promise<ListedWorktrees> {
    return this.#worktreesFrom(await git('worktreeList', root), root, git, knownAfterRead);
  }

  async #worktreesFrom(listed: GitResult, root: string, git: GitRunner, knownAfterRead: () => readonly WorktreeView[] = () => []): Promise<ListedWorktrees> {
    if (!listed.ok) return { ok: false, error: isFolderGone(listed) ? listed.stderr : 'Git failed' };
    const known = knownAfterRead();
    const worktrees = mainEntryAt(root, parseWorktreePorcelain(listed.stdout))
      .filter((entry) => !entry.bare)
      .map((entry) =>
        this.#withFolderPresence({
          id: known.find((worktree) => worktree.path === entry.path)?.id ?? this.#newId('w'),
          path: entry.path,
          branch: entry.branch,
          head: entry.head,
        }),
      );
    return { ok: true, worktrees: await this.#withContainment(root, worktrees, git) };
  }

  async #withContainment(root: string, worktrees: WorktreeView[], git: GitRunner): Promise<WorktreeView[]> {
    const branches = worktrees.filter((worktree) => worktree.path !== root && worktree.branch !== null && worktree.head !== null && isCommitId(worktree.head));
    if (branches.length === 0) return worktrees;
    const base = await originDefaultRef(git, root);
    if (base === null) return worktrees;
    const contained = new Set<string>();
    for (const worktree of branches) {
      const asked = await git('baseContains', root, { commit: worktree.head!, base: fullBaseRef('remote', base) }).catch(() => ({ ok: false }));
      if (asked.ok) contained.add(worktree.id);
    }
    return worktrees.map((worktree) => (contained.has(worktree.id) ? { ...worktree, containedIn: base } : worktree));
  }

  #withFolderPresence(worktree: WorktreeView): WorktreeView {
    const seen: WorktreeView = { ...worktree };
    delete seen.folderGone;
    if (this.#presence(worktree.path) === 'gone') seen.folderGone = true;
    return seen;
  }

  #newId(prefix: string): string {
    return `${prefix}${this.#nextId++}`;
  }
}

type Checkout = { ok: true; toplevel: string } | Extract<AddProjectResult, { ok: false }>;

async function checkoutOf(folder: string, git: GitRunner): Promise<Checkout> {
  const toplevel = await git('showToplevel', folder);
  if (toplevel.ok) return { ok: true, toplevel: toplevel.stdout.trim() };
  const bare = await git('isBareRepository', folder);
  if (bare.ok && bare.stdout.trim() === 'true') return { ok: false, error: BARE_REPOSITORY_ERROR };
  const owner = bare.ok ? await checkoutOwningGitDir(folder, git) : null;
  return owner === null ? { ok: false, error: NOT_A_REPOSITORY, detail: folder } : { ok: true, toplevel: owner };
}

async function checkoutOwningGitDir(folder: string, git: GitRunner): Promise<string | null> {
  const pickedGitDir = await git('commonGitDir', folder);
  if (!pickedGitDir.ok) return null;
  const owner = await git('showToplevel', path.dirname(pickedGitDir.stdout.trim()));
  if (!owner.ok) return null;
  const ownersGitDir = await git('commonGitDir', owner.stdout.trim());
  return ownersGitDir.ok && ownersGitDir.stdout.trim() === pickedGitDir.stdout.trim() ? owner.stdout.trim() : null;
}

function firstWorktreeIn(listed: GitResult): string | null {
  return listed.ok ? (parseWorktreePorcelain(listed.stdout)[0]?.path ?? null) : null;
}

function mainEntryAt(root: string, entries: WorktreeEntry[]): WorktreeEntry[] {
  const [main, ...linked] = entries;
  if (main === undefined || entries.some((entry) => entry.path === root)) return entries;
  return [{ ...main, path: root }, ...linked];
}

function pickedWorktreeOf(project: ProjectView, toplevel: string): { worktreeId?: string } {
  const picked = project.worktrees.find((worktree) => worktree.path === toplevel);
  return picked ? { worktreeId: picked.id } : {};
}
