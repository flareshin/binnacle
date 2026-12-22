import type { HookCallback, Options, PermissionResult, Query, SDKMessage, SDKUserMessage, SettingSource, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_PERMISSION_MODE } from '../../shared/chat.ts';
import type { GitRunner } from '../git.ts';
import { SCRATCH_ROOTS, scratchGitRepoRefusal } from '../smokeScratch.ts';
import type { ShellTabsReader } from '../shellOutput.ts';
import type { SpawnEnv } from '../spawnEnv.ts';
import type { ChatSessionsAccess } from './sessionReport.ts';
import type { CoordinationAccess } from './sessionSend.ts';
import { binnacleToolServer, SHELL_TOOL_SERVER, type ProgressNotesAccess } from './shellTool.ts';

export const CHAT_SETTING_SOURCES = ['user', 'project', 'local'] as const;
export const SETTING_SOURCES_WITHOUT_USER = ['project', 'local'] as const;
export const USER_SETTINGS_LEFT_OUT_STEP = 's15-questions';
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
const PLAN_MODE_TOOL = 'EnterPlanMode';

export interface ChatQueryRequest {
  sessionId: string;
  resume: boolean;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
  askOwner: AskOwner;
  spawn: (options: SpawnOptions) => SpawnedProcess;
  readShellTabs: ShellTabsReader;
  progress?: ProgressNotesAccess;
  sessions?: ChatSessionsAccess;
  coordination?: CoordinationAccess;
}

export type ChatQuery = AsyncIterable<SDKMessage> & Pick<Query, 'interrupt' | 'close' | 'accountInfo' | 'supportedModels' | 'supportedCommands' | 'getContextUsage' | 'setModel' | 'applyFlagSettings'>;

export type ChatQueryStarter = (prompt: AsyncIterable<SDKUserMessage>, request: ChatQueryRequest) => ChatQuery;

export function smokeStepAsks(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.BINNACLE_SMOKE_REPO) && env.BINNACLE_SMOKE_STEP === USER_SETTINGS_LEFT_OUT_STEP;
}

export async function smokeSettingSources(env: NodeJS.ProcessEnv, cwd: string, git: GitRunner, scratchRoots: readonly string[] = SCRATCH_ROOTS): Promise<readonly SettingSource[]> {
  if (!smokeStepAsks(env)) return CHAT_SETTING_SOURCES;
  return (await scratchGitRepoRefusal(cwd, scratchRoots, git)) === null ? SETTING_SOURCES_WITHOUT_USER : CHAT_SETTING_SOURCES;
}

export function deferredChatQuery(started: Promise<ChatQuery>): ChatQuery {
  return {
    async *[Symbol.asyncIterator]() {
      yield* await started;
    },
    interrupt: async () => (await started).interrupt(),
    close: () => void started.then((query) => query.close(), () => undefined),
    accountInfo: async () => (await started).accountInfo(),
    supportedModels: async () => (await started).supportedModels(),
    supportedCommands: async () => (await started).supportedCommands(),
    getContextUsage: async (opts) => (await started).getContextUsage(opts),
    setModel: async (model) => (await started).setModel(model),
    applyFlagSettings: async (settings) => (await started).applyFlagSettings(settings),
  };
}

export function chatQueryOptions(request: ChatQueryRequest): Options {
  return {
    cwd: request.cwd,
    ...(request.resume ? { resume: request.sessionId } : { sessionId: request.sessionId }),
    pathToClaudeCodeExecutable: request.claudePath,
    env: { ...request.env, [BACKGROUND_WAIT_CEILING_ENV]: '0', [TASK_LIST_TOOLS_ENV]: '1' },
    systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: true },
    settingSources: [...CHAT_SETTING_SOURCES],
    permissionMode: CHAT_PERMISSION_MODE,
    disallowedTools: [PLAN_MODE_TOOL],
    canUseTool: (tool, input, { signal, toolUseID, title }) => request.askOwner(tool, input, { signal, toolUseId: keyedToolUseId(toolUseID), title: title ?? null }),
    hooks: { PermissionRequest: [{ timeout: OWNER_ANSWER_TIMEOUT_SECONDS, onFailure: 'block', hooks: [ownerAnswerHook(request.askOwner)] }] },
    includeHookEvents: true,
    mcpServers: { [SHELL_TOOL_SERVER]: binnacleToolServer(request.readShellTabs, request.progress, request.sessions, request.coordination) },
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
