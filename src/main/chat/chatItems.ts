import { canonicalJson } from '../canonicalJson.ts';
import { isNewConversationCommand, MAX_CHAT_COMMANDS, MAX_COMMAND_DESCRIPTION_CHARS, MAX_COMMAND_HINT_CHARS, MAX_COMMAND_NAME_CHARS, MAX_TOOL_TEXT_CHARS, PERMISSION_INPUT_PREVIEW_CHARS, type ChatCommand, type ChatItem, type ChatQuestion, type ChatUsage } from '../../shared/chat.ts';
import { hasUnseenNameChars, singleLine } from '../../shared/singleLine.ts';

export type AssistantPart =
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; toolUseId: string; tool: string; input: Record<string, unknown> };

export interface ToolResult {
  toolUseId: string;
  isError: boolean;
  text: string;
}

export const QUESTION_TOOL = 'AskUserQuestion';
const TRUNCATED_NOTE = '\n… (truncated at 512 KB)';
const PREVIEW_CUT_NOTE = `\n… (first ${PERMISSION_INPUT_PREVIEW_CHARS} characters)`;
const TARGET_FIELDS = ['command', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'description'] as const;

export function assistantParts(content: unknown): AssistantPart[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((block): AssistantPart[] => {
    if (!isRecord(block)) return [];
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') return [{ kind: 'text', text: block.text }];
    if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
      return [{ kind: 'tool_use', toolUseId: block.id, tool: block.name, input: isRecord(block.input) ? block.input : {} }];
    }
    return [];
  });
}

export function toolResults(content: unknown): ToolResult[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((block): ToolResult[] => {
    if (!isRecord(block) || block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') return [];
    return [{ toolUseId: block.tool_use_id, isError: block.is_error === true, text: capText(resultText(block.content)) }];
  });
}

export function toolTarget(input: Record<string, unknown>): string {
  for (const field of TARGET_FIELDS) {
    const value = input[field];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return '';
}

export function permissionInputPreview(input: Record<string, unknown>): string {
  const text = JSON.stringify(input, null, 2);
  return text.length <= PERMISSION_INPUT_PREVIEW_CHARS ? text : text.slice(0, PERMISSION_INPUT_PREVIEW_CHARS) + PREVIEW_CUT_NOTE;
}

export function sessionAllowKey(tool: string, input: Record<string, unknown>): string | null {
  return toolTarget(input) === '' ? null : identicalCallKey(tool, input);
}

export function identicalCallKey(tool: string, input: Record<string, unknown>): string {
  return `${tool}\u0000${canonicalJson(input)}`;
}

export function toolCallItem(part: Extract<AssistantPart, { kind: 'tool_use' }>): Extract<ChatItem, { kind: 'tool_call' }> {
  return {
    kind: 'tool_call',
    id: part.toolUseId,
    tool: part.tool,
    summary: firstLine(toolTarget(part.input)),
    input: capText(JSON.stringify(part.input, null, 2)),
    status: 'running',
    durationMs: null,
    output: null,
  };
}

export function questionsFrom(input: Record<string, unknown>): ChatQuestion[] {
  const questions = Array.isArray(input.questions) ? input.questions : [];
  return questions.flatMap((entry): ChatQuestion[] => {
    if (!isRecord(entry) || typeof entry.question !== 'string') return [];
    const options = Array.isArray(entry.options) ? entry.options.flatMap((option) => (isRecord(option) && typeof option.label === 'string' ? [option.label] : [])) : [];
    return [{ header: typeof entry.header === 'string' ? entry.header : '', question: entry.question, options }];
  });
}

const INPUT_TOKEN_FIELDS = ['inputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens'] as const;

export function usageFrom(totalCostUsd: unknown, modelUsage: unknown): ChatUsage | null {
  if (!isCount(totalCostUsd) || !isRecord(modelUsage)) return null;
  const models = Object.values(modelUsage).filter(isRecord);
  const sumOf = (field: string) => models.reduce((sum, model) => sum + (isCount(model[field]) ? model[field] : 0), 0);
  const inputTokens = INPUT_TOKEN_FIELDS.reduce((sum, field) => sum + sumOf(field), 0);
  return { costUsd: totalCostUsd, inputTokens, outputTokens: sumOf('outputTokens') };
}

const SENDABLE_COMMAND_NAME = /^[^\s/]+$/;

export function chatCommands(listed: unknown, terminalOnly: ReadonlySet<string>): ChatCommand[] {
  if (!Array.isArray(listed)) return [];
  const byName = new Map<string, { command: ChatCommand; builtin: boolean }>();
  for (const entry of listed) {
    if (!isRecord(entry) || !isListedCommandName(entry.name, terminalOnly)) continue;
    const known = byName.get(entry.name);
    const builtin = entry.builtin === true;
    if (known ? known.builtin || !builtin : byName.size === MAX_CHAT_COMMANDS) continue;
    const command = {
      name: entry.name,
      description: singleLine(typeof entry.description === 'string' ? entry.description : '', MAX_COMMAND_DESCRIPTION_CHARS),
      argumentHint: singleLine(typeof entry.argumentHint === 'string' ? entry.argumentHint : '', MAX_COMMAND_HINT_CHARS),
    };
    byName.set(entry.name, { command, builtin });
  }
  return [...byName.values()].map((row) => row.command);
}

function isListedCommandName(name: unknown, terminalOnly: ReadonlySet<string>): name is string {
  if (typeof name !== 'string' || !SENDABLE_COMMAND_NAME.test(name) || name.length > MAX_COMMAND_NAME_CHARS || hasUnseenNameChars(name)) return false;
  return !terminalOnly.has(name) && !isNewConversationCommand(name);
}

export function commandNames(value: unknown): ReadonlySet<string> {
  return new Set(Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function capText(text: string): string {
  return text.length <= MAX_TOOL_TEXT_CHARS ? text : text.slice(0, MAX_TOOL_TEXT_CHARS) + TRUNCATED_NOTE;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : isRecord(block) ? `[${String(block.type)}]` : ''))
    .join('\n');
}

function firstLine(text: string): string {
  const line = text.split('\n', 1)[0] ?? '';
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
