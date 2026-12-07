import type { CanUseTool, Options, Query, SDKMessage, SDKUserMessage, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import type { SpawnEnv } from '../spawnEnv.ts';

export const CHAT_SETTING_SOURCES = ['user', 'project', 'local'] as const;
export const CHAT_PERMISSION_MODE = 'default';
export const BACKGROUND_WAIT_CEILING_ENV = 'CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS';

export interface ChatQueryRequest {
  sessionId: string;
  resume: boolean;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
  canUseTool: CanUseTool;
  spawn: (options: SpawnOptions) => SpawnedProcess;
}

export type ChatQuery = AsyncIterable<SDKMessage> & Pick<Query, 'interrupt' | 'close' | 'accountInfo' | 'supportedModels' | 'supportedCommands' | 'setModel' | 'applyFlagSettings'>;

export type ChatQueryStarter = (prompt: AsyncIterable<SDKUserMessage>, request: ChatQueryRequest) => ChatQuery;

export function chatQueryOptions(request: ChatQueryRequest): Options {
  return {
    cwd: request.cwd,
    ...(request.resume ? { resume: request.sessionId } : { sessionId: request.sessionId }),
    pathToClaudeCodeExecutable: request.claudePath,
    env: { ...request.env, [BACKGROUND_WAIT_CEILING_ENV]: '0' },
    systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: true },
    settingSources: [...CHAT_SETTING_SOURCES],
    permissionMode: CHAT_PERMISSION_MODE,
    canUseTool: request.canUseTool,
    includeHookEvents: true,
    spawnClaudeCodeProcess: request.spawn,
  };
}
