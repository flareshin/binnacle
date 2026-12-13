import type { ChatItem, ToolCallStatus } from '../../shared/chat.ts';

export const CODEX_AUTHOR = 'Codex';
const FAILURE_ITEM = 'failure';
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type CodexEvent = { type: string } & Record<string, unknown>;

export function parseCodexLine(line: string): CodexEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  return isRecord(parsed) && typeof parsed.type === 'string' ? (parsed as CodexEvent) : null;
}

export function isCodexThreadId(value: unknown): value is string {
  return typeof value === 'string' && THREAD_ID.test(value);
}

export function threadIdOf(event: CodexEvent): string | null {
  return event.type === 'thread.started' && isCodexThreadId(event.thread_id) ? event.thread_id : null;
}

export function failureTextOf(event: CodexEvent): string | null {
  if (event.type === 'error') return textOf(event.message);
  if (event.type === 'turn.failed') return isRecord(event.error) ? textOf(event.error.message) : null;
  return null;
}

export function failureItemId(turnKey: string): string {
  return `${turnKey}:${FAILURE_ITEM}`;
}

export function failureNotice(turnKey: string, text: string): ChatItem {
  return { kind: 'notice', id: failureItemId(turnKey), text };
}

export function chatItemFor(event: CodexEvent, turnKey: string): ChatItem | null {
  if (!event.type.startsWith('item.') || !isRecord(event.item)) return null;
  const item = event.item;
  const itemId = textOf(item.id);
  if (itemId === null) return null;
  const id = `${turnKey}:${itemId}`;
  switch (item.type) {
    case 'agent_message':
      return { kind: 'message', id, author: CODEX_AUTHOR, text: textOf(item.text) ?? '' };
    case 'command_execution': {
      const command = textOf(item.command) ?? '';
      const output = textOf(item.aggregated_output);
      return toolCall(id, 'Shell', command, command, commandStatus(item), output === '' ? null : output);
    }
    case 'file_change':
      return toolCall(id, 'Edit', changedPaths(item.changes).join(', '), JSON.stringify(item.changes ?? []), progressStatus(item.status), null);
    case 'mcp_tool_call':
      return toolCall(id, `${textOf(item.server) ?? 'mcp'}.${textOf(item.tool) ?? 'tool'}`, '', JSON.stringify(item.arguments ?? null), progressStatus(item.status), null);
    case 'web_search':
      return toolCall(id, 'Web search', textOf(item.query) ?? '', textOf(item.query) ?? '', event.type === 'item.completed' ? 'ok' : 'running', null);
    case 'error':
      return { kind: 'notice', id, text: textOf(item.message) ?? 'Codex reported an error.' };
    default:
      return null;
  }
}

function toolCall(id: string, tool: string, summary: string, input: string, status: ToolCallStatus, output: string | null): ChatItem {
  return { kind: 'tool_call', id, tool, summary, input, status, durationMs: null, output };
}

function commandStatus(item: Record<string, unknown>): ToolCallStatus {
  const status = progressStatus(item.status);
  if (status !== 'ok') return status;
  return typeof item.exit_code === 'number' && item.exit_code !== 0 ? 'error' : 'ok';
}

function progressStatus(status: unknown): ToolCallStatus {
  if (status === 'completed') return 'ok';
  if (status === 'failed' || status === 'declined') return 'error';
  return 'running';
}

function changedPaths(changes: unknown): string[] {
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((change) => (isRecord(change) && typeof change.path === 'string' ? [change.path] : []));
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
