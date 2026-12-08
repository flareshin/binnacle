import type { CanUseTool, Options, Query, SDKMessage, SDKUserMessage, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_PERMISSION_MODE } from '../../shared/chat.ts';
import type { SpawnEnv } from '../spawnEnv.ts';

export const CHAT_SETTING_SOURCES = ['user', 'project', 'local'] as const;
export const BACKGROUND_WAIT_CEILING_ENV = 'CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS';
const TASK_LIST_TOOLS_ENV = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';

export interface ChatQueryRequest {
  sessionId: string;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
  canUseTool: CanUseTool;
  spawn: (options: SpawnOptions) => SpawnedProcess;
}

export type ChatQuery = AsyncIterable<SDKMessage> & Pick<Query, 'interrupt' | 'close' | 'accountInfo'>;

export type ChatQueryStarter = (prompt: AsyncIterable<SDKUserMessage>, request: ChatQueryRequest) => ChatQuery;

export function chatQueryOptions(request: ChatQueryRequest): Options {
  return {
    cwd: request.cwd,
    sessionId: request.sessionId,
    pathToClaudeCodeExecutable: request.claudePath,
    env: { ...request.env, [BACKGROUND_WAIT_CEILING_ENV]: '0', [TASK_LIST_TOOLS_ENV]: '1' },
    systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: true },
    settingSources: [...CHAT_SETTING_SOURCES],
    permissionMode: CHAT_PERMISSION_MODE,
    canUseTool: request.canUseTool,
    includeHookEvents: true,
    spawnClaudeCodeProcess: request.spawn,
  };
}
