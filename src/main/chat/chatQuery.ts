import type { HookCallback, Options, PermissionResult, Query, SDKMessage, SDKUserMessage, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_PERMISSION_MODE } from '../../shared/chat.ts';
import type { SpawnEnv } from '../spawnEnv.ts';

export const CHAT_SETTING_SOURCES = ['user', 'project', 'local'] as const;
export const BACKGROUND_WAIT_CEILING_ENV = 'CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS';
export const UNREADABLE_TOOL_CALL = 'binnacle could not read this tool call, so it was not shown and not allowed.';
const OWNER_ANSWER_TIMEOUT_SECONDS = 24 * 60 * 60;

export interface OwnerAsk {
  signal: AbortSignal;
  toolUseId: string | null;
  title: string | null;
}

export type AskOwner = (tool: string, input: Record<string, unknown>, ask: OwnerAsk) => Promise<PermissionResult>;
const TASK_LIST_TOOLS_ENV = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';

export interface ChatQueryRequest {
  sessionId: string;
  resume: boolean;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
  askOwner: AskOwner;
  spawn: (options: SpawnOptions) => SpawnedProcess;
}

export type ChatQuery = AsyncIterable<SDKMessage> & Pick<Query, 'interrupt' | 'close' | 'accountInfo' | 'supportedModels' | 'supportedCommands' | 'setModel' | 'applyFlagSettings'>;

export type ChatQueryStarter = (prompt: AsyncIterable<SDKUserMessage>, request: ChatQueryRequest) => ChatQuery;

export function chatQueryOptions(request: ChatQueryRequest): Options {
  return {
    cwd: request.cwd,
    ...(request.resume ? { resume: request.sessionId } : { sessionId: request.sessionId }),
    pathToClaudeCodeExecutable: request.claudePath,
    env: { ...request.env, [BACKGROUND_WAIT_CEILING_ENV]: '0', [TASK_LIST_TOOLS_ENV]: '1' },
    systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: true },
    settingSources: [...CHAT_SETTING_SOURCES],
    permissionMode: CHAT_PERMISSION_MODE,
    canUseTool: (tool, input, { signal, toolUseID, title }) => request.askOwner(tool, input, { signal, toolUseId: keyedToolUseId(toolUseID), title: title ?? null }),
    hooks: { PermissionRequest: [{ timeout: OWNER_ANSWER_TIMEOUT_SECONDS, onFailure: 'block', hooks: [ownerAnswerHook(request.askOwner)] }] },
    includeHookEvents: true,
    spawnClaudeCodeProcess: request.spawn,
  };
}

function keyedToolUseId(toolUseID: string | undefined): string | null {
  return toolUseID || null;
}

function ownerAnswerHook(askOwner: AskOwner): HookCallback {
  return async (input, toolUseID, { signal }) => {
    if (input.hook_event_name !== 'PermissionRequest') return {};
    const toolInput = input.tool_input;
    if (typeof toolInput !== 'object' || toolInput === null || Array.isArray(toolInput)) return permissionDecision({ behavior: 'deny', message: UNREADABLE_TOOL_CALL });
    return permissionDecision(await askOwner(input.tool_name, toolInput as Record<string, unknown>, { signal, toolUseId: keyedToolUseId(toolUseID), title: null }));
  };
}

function permissionDecision(answer: PermissionResult) {
  const decision =
    answer.behavior === 'allow'
      ? { behavior: 'allow' as const, ...(answer.updatedInput ? { updatedInput: answer.updatedInput } : {}) }
      : { behavior: 'deny' as const, message: answer.message, ...(answer.interrupt ? { interrupt: true } : {}) };
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest' as const, decision } };
}
