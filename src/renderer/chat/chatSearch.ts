import type { ChatItem } from '../../shared/chat.ts';
import { outputPreview, type ChatRow, type ToolCallItem } from './chatView.ts';

export function matchingRowIndexes(rows: readonly ChatRow[], query: string): number[] {
  const wanted = normalisedQuery(query);
  if (wanted === '') return [];
  return rows.flatMap((row, index) => (holds(rowSearchText(row), wanted) ? [index] : []));
}

export function rowSearchText(row: ChatRow): string {
  return row.kind === 'tool_group' ? row.calls.map(itemSearchText).join('\n') : itemSearchText(row.item);
}

function itemSearchText(item: ChatItem): string {
  if (item.kind === 'message' || item.kind === 'notice') return item.text;
  if (item.kind === 'tool_call') return [toolCallLine(item), item.input, item.output ?? ''].join('\n');
  if (item.kind === 'permission') return `${item.tool} ${item.target} ${item.detail ?? ''}`;
  if (item.kind === 'blocked') return `${item.hook} ${item.ruleId} ${item.command}`;
  return [...item.questions.flatMap((question) => [question.header, question.question, ...question.options, ...(question.descriptions ?? [])]), item.resolution?.kind === 'answered' ? item.resolution.answer : ''].join('\n');
}

export function callsHoldingQuery(row: ChatRow, query: string): string[] {
  const wanted = normalisedQuery(query);
  if (wanted === '') return [];
  const calls = row.kind === 'tool_group' ? row.calls : row.item.kind === 'tool_call' ? [row.item] : [];
  return calls.filter((call) => !holds(toolCallLine(call), wanted) && (holds(call.input, wanted) || holds(call.output ?? '', wanted))).map((call) => call.id);
}

export function isOnlyInFullOutput(call: ToolCallItem, query: string): boolean {
  const wanted = normalisedQuery(query);
  if (wanted === '' || call.output === null || !holds(call.output, wanted)) return false;
  const shown = [toolCallLine(call), call.input, outputPreview(call.output).text];
  return !shown.some((text) => holds(text, wanted));
}

export function hitCountText(position: number, count: number): string {
  return count === 0 ? 'No results' : `${position + 1} of ${count}`;
}

function toolCallLine(call: ToolCallItem): string {
  return `${call.tool} ${call.summary}`;
}

function normalisedQuery(query: string): string {
  return comparable(query.trim());
}

function holds(text: string, wanted: string): boolean {
  return comparable(text).includes(wanted);
}

function comparable(text: string): string {
  return text.normalize('NFC').toLowerCase();
}
