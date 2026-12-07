import { getSessionInfo, listSessions } from '@anthropic-ai/claude-agent-sdk';
import type { LatestSessionTitle } from './worktreeTitles.ts';

interface TitledSession {
  summary: string;
  lastModified: number;
}

export interface SessionFiles {
  newestInteractive(options: { dir: string; includeWorktrees: false; includeProgrammatic: false; limit: 1 }): Promise<TitledSession[]>;
  byId(sessionId: string, options: { dir: string }): Promise<TitledSession | undefined>;
}

export function latestSessionTitleFrom(files: SessionFiles): LatestSessionTitle {
  return async (worktreePath, promptedChatIds) => {
    const [interactive] = await files.newestInteractive({ dir: worktreePath, includeWorktrees: false, includeProgrammatic: false, limit: 1 });
    const ownChats = await Promise.all(promptedChatIds.map((sessionId) => files.byId(sessionId, { dir: worktreePath })));
    return newestOf([interactive, ...ownChats])?.summary ?? null;
  };
}

function newestOf(sessions: ReadonlyArray<TitledSession | undefined>): TitledSession | undefined {
  return sessions.reduce((newest, session) => (session !== undefined && (newest === undefined || session.lastModified > newest.lastModified) ? session : newest), undefined);
}

export const sdkLatestSessionTitle = latestSessionTitleFrom({ newestInteractive: listSessions, byId: getSessionInfo });
