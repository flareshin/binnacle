import type { ChatItem } from '../../shared/chat.ts';
import type { ChatRow } from './chatView.ts';

export function matchingRowIndexes(rows: readonly ChatRow[], query: string): number[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === '') return [];
  return rows.flatMap((row, index) => (rowSearchText(row).toLowerCase().includes(wanted) ? [index] : []));
}

export function rowSearchText(row: ChatRow): string {
  return row.kind === 'tool_group' ? row.calls.map(itemSearchText).join('\n') : itemSearchText(row.item);
}

function itemSearchText(item: ChatItem): string {
  if (item.kind === 'message' || item.kind === 'notice') return item.text;
  if (item.kind === 'tool_call') return `${item.tool} ${item.summary}`;
  if (item.kind === 'permission') return `${item.tool} ${item.target} ${item.detail ?? ''}`;
  if (item.kind === 'blocked') return `${item.hook} ${item.ruleId} ${item.command}`;
  return [...item.questions.flatMap((question) => [question.header, question.question, ...question.options]), item.resolution?.kind === 'answered' ? item.resolution.answer : ''].join('\n');
}

export function hitCountText(position: number, count: number): string {
  return count === 0 ? 'No results' : `${position + 1} of ${count}`;
}
