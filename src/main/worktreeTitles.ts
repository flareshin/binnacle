import path from 'node:path';
import type { WorktreeTitles } from '../shared/ipc.ts';
import type { Logger } from './log.ts';

export const MAX_TITLE_CHARS = 80;

export const UNSHOWN_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u115f\u1160\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\u2800\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]/gu;
const STATE_MARKS = /[\u26bf\u25cf\u25b2\u25cc]/g;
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
  const oneLine = sessionTitle.replace(UNSHOWN_CHARS, ' ').replace(STATE_MARKS, ' ').replace(/\s+/g, ' ').trim();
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
