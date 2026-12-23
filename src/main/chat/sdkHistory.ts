import os from 'node:os';
import { getSessionInfo, getSessionMessages, listSessions } from '@anthropic-ai/claude-agent-sdk';
import type { ChatItem } from '../../shared/chat.ts';
import { claudeUserConfigDir } from '../settingsEnv.ts';
import { historyItems } from './chatHistory.ts';
import { requireReadableSession, requireReadableSessions } from './savedSessionFolder.ts';

export interface SavedSessionInfo {
  sessionId: string;
  summary: string;
  lastModified: number;
}

export interface SavedSessions {
  exists(sessionId: string, cwd: string): Promise<boolean>;
  history(sessionId: string, cwd: string): Promise<ChatItem[]>;
  list(cwd: string, limit: number): Promise<SavedSessionInfo[]>;
  requireReadable(cwd: string, exceptIds: ReadonlySet<string>): Promise<void>;
}

export const sdkSavedSessions: SavedSessions = {
  exists: async (sessionId, cwd) => {
    if ((await getSessionInfo(sessionId, { dir: cwd })) !== undefined) return true;
    await requireReadableSession(ownConfigDir(), cwd, sessionId);
    return false;
  },
  history: async (sessionId, cwd) => historyItems(await getSessionMessages(sessionId, { dir: cwd })),
  list: (cwd, limit) => listSessions({ dir: cwd, includeWorktrees: false, includeProgrammatic: true, limit }),
  requireReadable: (cwd, exceptIds) => requireReadableSessions(ownConfigDir(), cwd, exceptIds),
};

function ownConfigDir(): string {
  return claudeUserConfigDir(os.homedir(), process.env);
}
