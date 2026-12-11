import path from 'node:path';

export const WORKTREE_CHANGE_SETTLE_MS = 300;

const GIT_FOLDER = '.git';
const LINKED_WORKTREES_FOLDER = 'worktrees';

export interface FolderWatch {
  close(): void;
}

export type WatchFolder = (folder: string, onEntryChanged: (entryName: string | null) => void, onFailed: () => void) => FolderWatch | null;

export interface WatchTimer {
  set(run: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

export interface WorktreeListWatchDeps {
  isFolder(folder: string): boolean;
  watchFolder: WatchFolder;
  timer: WatchTimer;
  reread(): Promise<boolean>;
  rereadRetryMs: number;
}

interface RootWatch {
  gitFolder: FolderWatch;
  linkedWorktrees: FolderWatch | null;
}

export class WorktreeListWatch {
  readonly #deps: WorktreeListWatchDeps;
  readonly #byRoot = new Map<string, RootWatch>();
  #pendingReread: unknown = null;
  #rereading = false;
  #changedWhileRereading = false;

  constructor(deps: WorktreeListWatchDeps) {
    this.#deps = deps;
  }

  watchRoots(roots: readonly string[]): void {
    for (const [root, watch] of this.#byRoot) {
      if (roots.includes(root)) continue;
      closeRootWatch(watch);
      this.#byRoot.delete(root);
    }
    for (const root of roots) {
      if (!this.#byRoot.has(root)) this.#watchRoot(root);
    }
  }

  close(): void {
    this.watchRoots([]);
    this.#cancelPendingReread();
  }

  #watchRoot(root: string): void {
    const gitFolder = path.join(root, GIT_FOLDER);
    if (!this.#deps.isFolder(gitFolder)) return;
    const watch = this.#deps.watchFolder(
      gitFolder,
      (entryName) => {
        if (entryName !== LINKED_WORKTREES_FOLDER) return;
        this.#followLinkedWorktrees(root);
        this.#rereadSoon();
      },
      () => this.#forget(root),
    );
    if (watch === null) return;
    this.#byRoot.set(root, { gitFolder: watch, linkedWorktrees: null });
    this.#followLinkedWorktrees(root);
  }

  #followLinkedWorktrees(root: string): void {
    const watch = this.#byRoot.get(root);
    if (watch === undefined) return;
    watch.linkedWorktrees?.close();
    const folder = path.join(root, GIT_FOLDER, LINKED_WORKTREES_FOLDER);
    watch.linkedWorktrees = this.#deps.isFolder(folder)
      ? this.#deps.watchFolder(
          folder,
          () => this.#rereadSoon(),
          () => {
            watch.linkedWorktrees = null;
          },
        )
      : null;
  }

  #forget(root: string): void {
    const watch = this.#byRoot.get(root);
    if (watch === undefined) return;
    closeRootWatch(watch);
    this.#byRoot.delete(root);
  }

  #rereadSoon(): void {
    this.#rereadAfter(WORKTREE_CHANGE_SETTLE_MS);
  }

  #rereadAfter(delayMs: number): void {
    this.#cancelPendingReread();
    this.#pendingReread = this.#deps.timer.set(() => {
      this.#pendingReread = null;
      void this.#reread();
    }, delayMs);
  }

  async #reread(): Promise<void> {
    if (this.#rereading) {
      this.#changedWhileRereading = true;
      return;
    }
    this.#rereading = true;
    const reread = await this.#deps.reread();
    this.#rereading = false;
    if (!reread) this.#rereadAfter(this.#deps.rereadRetryMs);
    else if (this.#changedWhileRereading) this.#rereadSoon();
    this.#changedWhileRereading = false;
  }

  #cancelPendingReread(): void {
    if (this.#pendingReread === null) return;
    this.#deps.timer.clear(this.#pendingReread);
    this.#pendingReread = null;
  }
}

function closeRootWatch(watch: RootWatch): void {
  watch.gitFolder.close();
  watch.linkedWorktrees?.close();
}

interface DiskWatcher extends FolderWatch {
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export type WatchOnDisk = (folder: string, listener: (eventType: string, entryName: string | Buffer | null) => void) => DiskWatcher;

export function folderWatchOver(watchOnDisk: WatchOnDisk, log: (event: string, fields: Record<string, unknown>) => void): WatchFolder {
  return (folder, onEntryChanged, onFailed) => {
    try {
      const watcher = watchOnDisk(folder, (_eventType, entryName) => onEntryChanged(typeof entryName === 'string' ? entryName : null));
      watcher.on('error', (error) => {
        log('worktrees.watch_failed', { folder, message: error.message });
        watcher.close();
        onFailed();
      });
      return watcher;
    } catch (error) {
      log('worktrees.watch_failed', { folder, message: error instanceof Error ? error.message : String(error) });
      return null;
    }
  };
}
