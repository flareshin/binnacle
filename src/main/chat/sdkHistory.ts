import { getSessionInfo, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import type { ChatItem } from '../../shared/chat.ts';
import { historyItems } from './chatHistory.ts';

export interface SavedSessions {
  exists(sessionId: string, cwd: string): Promise<boolean>;
  history(sessionId: string, cwd: string): Promise<ChatItem[]>;
}

export const sdkSavedSessions: SavedSessions = {
  exists: async (sessionId, cwd) => (await getSessionInfo(sessionId, { dir: cwd })) !== undefined,
  history: async (sessionId, cwd) => historyItems(await getSessionMessages(sessionId, { dir: cwd })),
};
