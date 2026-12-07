import { MAX_TOOL_TEXT_CHARS, PERMISSION_INPUT_PREVIEW_CHARS, type ChatItem, type ChatQuestion } from '../../shared/chat.ts';

export type AssistantPart =
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; toolUseId: string; tool: string; input: Record<string, unknown> };

export interface ToolResult {
  toolUseId: string;
  isError: boolean;
  text: string;
}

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
  if (toolTarget(input) === '') return null;
  return `${tool}\u0000${canonicalJson(input)}`;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortedKeys(value));
}

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortedKeys(value[key])]));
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
