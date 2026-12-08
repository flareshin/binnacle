import type { CanUseTool, HookCallback, Options, PermissionResult, Query, SDKMessage, SDKUserMessage, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import type { SpawnEnv } from '../spawnEnv.ts';

export const CHAT_SETTING_SOURCES = ['user', 'project', 'local'] as const;
export const CHAT_PERMISSION_MODE = 'default';
export const BACKGROUND_WAIT_CEILING_ENV = 'CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS';
export const UNREADABLE_TOOL_CALL = 'binnacle could not read this tool call, so it was not shown and not allowed.';
const OWNER_ANSWER_TIMEOUT_SECONDS = 24 * 60 * 60;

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
    hooks: { PermissionRequest: [{ timeout: OWNER_ANSWER_TIMEOUT_SECONDS, onFailure: 'block', hooks: [ownerAnswerHook(request.canUseTool)] }] },
    includeHookEvents: true,
    spawnClaudeCodeProcess: request.spawn,
  };
}

function ownerAnswerHook(canUseTool: CanUseTool): HookCallback {
  return async (input, toolUseID, { signal }) => {
    if (input.hook_event_name !== 'PermissionRequest') return {};
    const toolInput = input.tool_input;
    if (typeof toolInput !== 'object' || toolInput === null || Array.isArray(toolInput)) return permissionDecision({ behavior: 'deny', message: UNREADABLE_TOOL_CALL });
    const answer = await canUseTool(input.tool_name, toolInput as Record<string, unknown>, { signal, toolUseID: toolUseID ?? '', requestId: toolUseID ?? '' });
    return answer === null ? {} : permissionDecision(answer);
  };
}

function permissionDecision(answer: PermissionResult) {
  const decision =
    answer.behavior === 'allow'
      ? { behavior: 'allow' as const, ...(answer.updatedInput ? { updatedInput: answer.updatedInput } : {}) }
      : { behavior: 'deny' as const, message: answer.message, ...(answer.interrupt ? { interrupt: true } : {}) };
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest' as const, decision } };
}
