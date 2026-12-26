import { canonicalJson } from '../canonicalJson.ts';
import { isNewConversationCommand, MAX_CHAT_COMMANDS, MAX_COMMAND_DESCRIPTION_CHARS, MAX_COMMAND_HINT_CHARS, MAX_COMMAND_NAME_CHARS, MAX_TOOL_TEXT_CHARS, PERMISSION_INPUT_PREVIEW_CHARS, type ChatCommand, type ChatContextUse, type ChatItem, type ChatQuestion, type ChatUsage } from '../../shared/chat.ts';
import type { FileEdit, FileEditLine, FileEditLineKind } from '../../shared/fileEdit.ts';
import { shownText } from '../../shared/shownText.ts';
import { kindsMixingLineEndings, lineEndingNotes, withoutLineEndCarriageReturn, type EditSideTexts } from './lineEndings.ts';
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

export function shownParts(content: unknown): AssistantPart[] {
  return assistantParts(content).filter((part) => part.kind === 'text' || part.tool !== QUESTION_TOOL);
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
  const edit = fileEditFrom(part.tool, part.input);
  return {
    kind: 'tool_call',
    id: part.toolUseId,
    tool: part.tool,
    summary: firstLine(toolTarget(part.input)),
    input: capText(JSON.stringify(part.input, null, 2)),
    ...(edit !== null && { edit }),
    status: 'running',
    durationMs: null,
    output: null,
  };
}

export const TURN_ENDED_FIRST = 'No result: the turn ended first.';

export function toolCallsCutOff(items: readonly ChatItem[]): ChatItem[] {
  return items.filter((item) => item.kind === 'tool_call' && item.status === 'running').map((item) => withoutResult(item, TURN_ENDED_FIRST));
}

export function withoutResult(item: ChatItem, reason: string): ChatItem {
  return item.kind === 'tool_call' && item.status === 'running' ? { ...item, status: 'error', output: item.output ?? reason } : item;
}

const WRITE_WHOLE_FILE_NOTE = 'Writes the whole file: every line below is new content, and the current file, if any, is not in the input.';
const OLD_CELL_SOURCE_NOTE = 'The old source of the cell is not in the input.';

export interface RawEditLine {
  kind: FileEditLineKind;
  text: string;
}

export interface RawEditHunk extends EditSideTexts {
  title?: string;
  replaceAll: boolean;
  lines: RawEditLine[];
}

export interface RawFileEdit {
  path: string;
  notes: string[];
  hunks: RawEditHunk[];
}

const FILE_EDIT_READERS = new Map<string, (input: Record<string, unknown>) => RawFileEdit | null>([
  ['Edit', editFrom],
  ['MultiEdit', multiEditFrom],
  ['Write', writeFrom],
  ['NotebookEdit', notebookEditFrom],
]);

export function fileEditFrom(tool: string, input: Record<string, unknown>): FileEdit | null {
  const read = FILE_EDIT_READERS.get(tool);
  if (read === undefined || JSON.stringify(input, null, 2).length > MAX_TOOL_TEXT_CHARS) return null;
  const raw = read(input);
  return raw === null ? null : shownEdit(raw);
}

export function shownEdit(raw: RawFileEdit): FileEdit {
  const mixing = kindsMixingLineEndings(raw.hunks);
  return {
    path: shownText(raw.path),
    notes: [...raw.notes, ...lineEndingNotes(raw.hunks)].map(shownText),
    hunks: raw.hunks.map((hunk) => ({ ...(hunk.title !== undefined && { title: shownText(hunk.title) }), replaceAll: hunk.replaceAll, lines: hunk.lines.map((line) => shownEditLine(line, mixing)) })),
  };
}

function shownEditLine(line: RawEditLine, mixing: ReadonlySet<FileEditLineKind>): FileEditLine {
  const text = withoutLineEndCarriageReturn(line.text);
  const shown: FileEditLine = { kind: line.kind, text: shownText(text) };
  return text !== line.text && mixing.has(line.kind) ? { ...shown, endsWithCarriageReturn: true } : shown;
}

function editFrom(input: Record<string, unknown>): RawFileEdit | null {
  const { file_path: path, ...replacement } = input;
  const hunk = replacementHunk(replacement);
  return isFilePath(path) && hunk !== null ? { path, notes: [], hunks: [hunk] } : null;
}

function multiEditFrom(input: Record<string, unknown>): RawFileEdit | null {
  const { file_path: path, edits } = input;
  if (!hasOnlyKeys(input, ['file_path', 'edits']) || !isFilePath(path) || !Array.isArray(edits) || edits.length === 0) return null;
  const hunks = edits.map((entry) => (isRecord(entry) ? replacementHunk(entry) : null));
  return hunks.every((hunk) => hunk !== null) ? { path, notes: [], hunks } : null;
}

function writeFrom(input: Record<string, unknown>): RawFileEdit | null {
  const { file_path: path, content } = input;
  if (!hasOnlyKeys(input, ['file_path', 'content']) || !isFilePath(path) || typeof content !== 'string') return null;
  return { path, notes: [WRITE_WHOLE_FILE_NOTE], hunks: [{ replaceAll: false, lines: textLines(content).map((text) => ({ kind: 'added', text })), removedText: '', addedText: content }] };
}

function notebookEditFrom(input: Record<string, unknown>): RawFileEdit | null {
  const { notebook_path: path, cell_id: cellId, new_source: source, cell_type: cellType, edit_mode: mode = 'replace' } = input;
  if (!hasOnlyKeys(input, ['notebook_path', 'cell_id', 'new_source', 'cell_type', 'edit_mode']) || !isFilePath(path) || typeof source !== 'string') return null;
  if (!(cellId === undefined || typeof cellId === 'string') || !(cellType === undefined || cellType === 'code' || cellType === 'markdown')) return null;
  const cellKind = cellType === undefined ? 'cell' : `${cellType} cell`;
  const hunks = [{ replaceAll: false, lines: textLines(source).map((text): RawEditLine => ({ kind: 'added', text })), removedText: '', addedText: source }];
  const replaced = cellType === undefined ? `Replaces the source of cell ${cellId}.` : `Replaces the source of cell ${cellId} as a ${cellKind}.`;
  if (mode === 'replace' && cellId !== undefined) return { path, notes: [replaced, OLD_CELL_SOURCE_NOTE], hunks };
  if (mode === 'insert') return { path, notes: [cellId === undefined ? `Inserts a new ${cellKind} at the start of the notebook.` : `Inserts a new ${cellKind} after cell ${cellId}.`], hunks };
  return null;
}

function replacementHunk(entry: Record<string, unknown>): RawEditHunk | null {
  const { old_string: before, new_string: after, replace_all: replaceAll = false } = entry;
  if (!hasOnlyKeys(entry, ['old_string', 'new_string', 'replace_all']) || typeof before !== 'string' || typeof after !== 'string' || typeof replaceAll !== 'boolean') return null;
  return { replaceAll, lines: replacementLines(textLines(before), textLines(after)), removedText: before, addedText: after };
}

function replacementLines(before: string[], after: string[]): RawEditLine[] {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const line = (kind: FileEditLineKind) => (text: string): RawEditLine => ({ kind, text });
  return [
    ...before.slice(0, head).map(line('context')),
    ...before.slice(head, before.length - tail).map(line('removed')),
    ...after.slice(head, after.length - tail).map(line('added')),
    ...before.slice(before.length - tail).map(line('context')),
  ];
}

function textLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

function hasOnlyKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(record).every((key) => keys.includes(key));
}

function isFilePath(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function questionsFrom(input: Record<string, unknown>): ChatQuestion[] {
  const questions = Array.isArray(input.questions) ? input.questions : [];
  return questions.flatMap((entry): ChatQuestion[] => {
    if (!isRecord(entry) || typeof entry.question !== 'string') return [];
    const options = Array.isArray(entry.options) ? entry.options.flatMap(questionOption) : [];
    const descriptions = options.map((option) => option.description);
    return [
      {
        header: typeof entry.header === 'string' ? entry.header : '',
        question: entry.question,
        options: options.map((option) => option.label),
        ...(descriptions.some((description) => description !== '') && { descriptions }),
        ...(entry.multiSelect === true && { multiSelect: true }),
      },
    ];
  });
}

function questionOption(option: unknown): { label: string; description: string }[] {
  if (!isRecord(option) || typeof option.label !== 'string') return [];
  return [{ label: option.label, description: typeof option.description === 'string' ? option.description.trim() : '' }];
}

const INPUT_TOKEN_FIELDS = ['inputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens'] as const;

export function usageFrom(totalCostUsd: unknown, modelUsage: unknown): ChatUsage | null {
  if (!isCount(totalCostUsd) || !isRecord(modelUsage)) return null;
  const inputTokens = INPUT_TOKEN_FIELDS.reduce((sum, field) => sum + sumOverModels(modelUsage, field), 0);
  return { costUsd: totalCostUsd, inputTokens, outputTokens: sumOverModels(modelUsage, 'outputTokens') };
}

export function tokensByBillingClass(modelUsage: unknown) {
  const usage = isRecord(modelUsage) ? modelUsage : {};
  return {
    uncachedInputTokens: sumOverModels(usage, 'inputTokens'),
    cacheReadTokens: sumOverModels(usage, 'cacheReadInputTokens'),
    cacheWriteTokens: sumOverModels(usage, 'cacheCreationInputTokens'),
    outputTokens: sumOverModels(usage, 'outputTokens'),
  };
}

function sumOverModels(modelUsage: Record<string, unknown>, field: string): number {
  return Object.values(modelUsage).filter(isRecord).reduce((sum, model) => sum + (isCount(model[field]) ? model[field] : 0), 0);
}

export function contextUseFrom(reported: unknown): ChatContextUse | null {
  if (!isRecord(reported) || !isCount(reported.totalTokens) || !isCount(reported.maxTokens) || reported.maxTokens === 0) return null;
  return { usedTokens: reported.totalTokens, maxTokens: reported.maxTokens };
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
