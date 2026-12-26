import type { ChatItem, ToolCallStatus } from '../../shared/chat.ts';
import { isPlainObject } from '../settingsEnv.ts';
import type { Params, RequestId } from './appServerClient.ts';

export const CODEX_AUTHOR = 'Codex';
const FAILURE_ITEM = 'failure';
const RETRY_ITEM = 'retry';
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface CodexAsk {
  id: string;
  wants: 'command' | 'edit' | 'permissions';
  itemId: string | null;
  command: string | null;
  cwd: string | null;
  reason: string | null;
  input: Params;
  grantable: boolean;
}

export type CodexEvent =
  | { type: 'thread'; threadId: string }
  | { type: 'item'; item: Params; completed: boolean }
  | { type: 'rewritten'; itemId: string }
  | { type: 'retrying'; text: string }
  | { type: 'failure'; text: string }
  | { type: 'asks'; ask: CodexAsk }
  | { type: 'settled'; askId: string }
  | { type: 'blocked'; id: string; hook: string; ruleId: string; reason: string };

export function isCodexThreadId(value: unknown): value is string {
  return typeof value === 'string' && THREAD_ID.test(value);
}

export function eventFrom(method: string, params: Params): CodexEvent | null {
  switch (method) {
    case 'item/started':
    case 'item/completed':
      return isPlainObject(params.item) ? { type: 'item', item: params.item, completed: method === 'item/completed' } : null;
    case 'item/fileChange/patchUpdated':
      return typeof params.itemId === 'string' ? { type: 'rewritten', itemId: params.itemId } : null;
    case 'error': {
      const text = isPlainObject(params.error) ? textOf(params.error.message) : null;
      if (text === null) return null;
      return { type: params.willRetry === true ? 'retrying' : 'failure', text };
    }
    case 'turn/completed': {
      const turn = params.turn;
      const text = isPlainObject(turn) && turn.status === 'failed' && isPlainObject(turn.error) ? textOf(turn.error.message) : null;
      return text === null ? null : { type: 'failure', text };
    }
    default:
      return null;
  }
}

const ACCEPT_ONCE: Params = { decision: 'accept' };

const ASKS: Readonly<Record<string, { wants: CodexAsk['wants']; denial: Params; isPlain?: (params: Params) => boolean }>> = {
  'item/commandExecution/requestApproval': { wants: 'command', denial: { decision: 'decline' }, isPlain: isPlainCommand },
  'item/fileChange/requestApproval': { wants: 'edit', denial: { decision: 'decline' }, isPlain: ({ grantRoot }) => isAbsent(grantRoot) },
  'item/permissions/requestApproval': { wants: 'permissions', denial: { permissions: {}, scope: 'turn' } },
};

export function askFrom(id: RequestId, method: string, params: Params, threadId: string | null): { ask: CodexAsk; denial: Params; grant: Params | null } | null {
  const known = ASKS[method];
  if (known === undefined) return null;
  const { command, cwd, permissions, grantRoot } = params;
  const input = Object.fromEntries(Object.entries({ command, cwd, permissions, grantRoot }).filter(([, value]) => value !== undefined && value !== null));
  const isOwnAsk = threadId !== null && params.threadId === threadId;
  const grant = isOwnAsk && known.isPlain?.(params) === true ? ACCEPT_ONCE : null;
  return { ask: { id: String(id), wants: known.wants, itemId: textOf(params.itemId), command: textOf(command), cwd: textOf(cwd), reason: textOf(params.reason), input, grantable: grant !== null }, denial: known.denial, grant };
}

function isPlainCommand({ kind, approvalId, networkApprovalContext, additionalPermissions, availableDecisions }: Params): boolean {
  return kind === 'command' && [approvalId, networkApprovalContext, additionalPermissions].every(isAbsent) && (isAbsent(availableDecisions) || (Array.isArray(availableDecisions) && availableDecisions.includes('accept')));
}

function isAbsent(value: unknown): boolean {
  return value === undefined || value === null;
}

export function failureItemId(turnKey: string): string {
  return `${turnKey}:${FAILURE_ITEM}`;
}

export function failureNotice(turnKey: string, text: string): ChatItem {
  return { kind: 'notice', id: failureItemId(turnKey), text };
}

export function retryNotice(turnKey: string, text: string): ChatItem {
  return { kind: 'notice', id: `${turnKey}:${RETRY_ITEM}`, text };
}

export function chatItemFor(item: Params, completed: boolean, turnKey: string): ChatItem | null {
  const itemId = textOf(item.id);
  if (itemId === null) return null;
  const id = `${turnKey}:${itemId}`;
  const durationMs = typeof item.durationMs === 'number' ? item.durationMs : null;
  switch (item.type) {
    case 'agentMessage':
      return completed ? { kind: 'message', id, author: CODEX_AUTHOR, text: textOf(item.text) ?? '' } : null;
    case 'commandExecution': {
      const command = textOf(item.command) ?? '';
      const output = textOf(item.aggregatedOutput);
      return { ...toolCall(id, 'Shell', command, command, commandStatus(item)), durationMs, output: output === '' ? null : output };
    }
    case 'fileChange': {
      const changes = changesOf(item.changes);
      return toolCall(id, 'Edit', changes.map((change) => change.path).join(', '), JSON.stringify(changes), progressStatus(item.status));
    }
    case 'mcpToolCall':
      return { ...toolCall(id, `${textOf(item.server) ?? 'mcp'}.${textOf(item.tool) ?? 'tool'}`, '', JSON.stringify(item.arguments ?? null), progressStatus(item.status)), durationMs };
    case 'webSearch':
      return toolCall(id, 'Web search', textOf(item.query) ?? '', textOf(item.query) ?? '', completed ? 'ok' : 'running');
    default:
      return null;
  }
}

function toolCall(id: string, tool: string, summary: string, input: string, status: ToolCallStatus): Extract<ChatItem, { kind: 'tool_call' }> {
  return { kind: 'tool_call', id, tool, summary, input, status, durationMs: null, output: null };
}

function commandStatus(item: Params): ToolCallStatus {
  const status = progressStatus(item.status);
  if (status !== 'ok') return status;
  return typeof item.exitCode === 'number' && item.exitCode !== 0 ? 'error' : 'ok';
}

function progressStatus(status: unknown): ToolCallStatus {
  if (status === 'completed') return 'ok';
  if (status === 'failed' || status === 'declined') return 'error';
  return 'running';
}

function changesOf(changes: unknown): { path: string; kind: string | null }[] {
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((change: unknown) => (isPlainObject(change) && typeof change.path === 'string' ? [{ path: change.path, kind: isPlainObject(change.kind) ? textOf(change.kind.type) : null }] : []));
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
