import path from 'node:path';
import type { WorktreeTitles } from '../shared/ipc.ts';
import type { Logger } from './log.ts';
import { UNSHOWN_CHARS } from '../shared/singleLine.ts';
import { STATUS_MARK_PATTERN } from '../shared/statusMarks.ts';

export const MAX_TITLE_CHARS = 80;

const VISIBLE_CHAR = /[\p{L}\p{N}\p{P}\p{S}]/u;

export type LatestSessionTitle = (worktreePath: string, promptedChatIds: readonly string[]) => Promise<string | null>;

export interface WorktreeTitleDeps {
  latestSessionTitle: LatestSessionTitle;
  worktrees: () => Array<{ id: string; path: string }>;
  promptedChatIdsIn: (worktreeId: string) => string[];
  readsSessionConfigDir: boolean;
  log: Logger;
}

export class WorktreeTitleReader {
  readonly #deps: WorktreeTitleDeps;
  readonly #unreadPaths = new Set<string>();

  constructor(deps: WorktreeTitleDeps) {
    this.#deps = deps;
    if (!deps.readsSessionConfigDir) deps.log('worktree_titles.off', { reason: 'binnacle and its sessions use different Claude config dirs' });
  }

  async read(): Promise<WorktreeTitles> {
    if (!this.#deps.readsSessionConfigDir) return {};
    const titled = await Promise.all(this.#deps.worktrees().map(async (worktree) => [worktree.id, await this.#titleOf(worktree)] as const));
    return Object.fromEntries(titled.filter((entry): entry is readonly [string, string] => entry[1] !== null));
  }

  async #titleOf(worktree: { id: string; path: string }): Promise<string | null> {
    const worktreePath = worktree.path;
    try {
      const title = await this.#deps.latestSessionTitle(worktreePath, this.#deps.promptedChatIdsIn(worktree.id));
      this.#unreadPaths.delete(worktreePath);
      return title === null ? null : shownTitle(title);
    } catch (error) {
      if (!this.#unreadPaths.has(worktreePath)) {
        this.#unreadPaths.add(worktreePath);
        this.#deps.log('worktree_titles.unread', { worktreePath, message: error instanceof Error ? error.message : String(error) });
      }
      return null;
    }
  }
}

export function shownTitle(sessionTitle: string): string | null {
  const oneLine = sessionTitle.replace(UNSHOWN_CHARS, ' ').replace(STATUS_MARK_PATTERN, ' ').replace(/\s+/g, ' ').trim();
  if (!VISIBLE_CHAR.test(oneLine)) return null;
  const graphemes = [...new Intl.Segmenter().segment(oneLine)].map((part) => part.segment);
  return graphemes.length <= MAX_TITLE_CHARS ? oneLine : `${graphemes.slice(0, MAX_TITLE_CHARS - 1).join('')}…`;
}

type Env = Readonly<Record<string, string | undefined>>;

export function readsSessionConfigDir(home: string, ownEnv: Env, sessionEnv: Env): boolean {
  const defaultDir = path.join(home, '.claude');
  const ownDir = ownEnv.CLAUDE_CONFIG_DIR ?? defaultDir;
  return path.isAbsolute(ownDir) && ownDir === (sessionEnv.CLAUDE_CONFIG_DIR ?? defaultDir);
}
