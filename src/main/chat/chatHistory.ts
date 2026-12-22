import { senderOfSentText } from './sessionSend.ts';
import { COMPACTED_TEXT, MAX_CHAT_MESSAGE_CHARS, type ChatItem } from '../../shared/chat.ts';
import { singleLine } from '../../shared/singleLine.ts';
import { isRecord, shownParts, toolCallItem, toolResults, withoutResult } from './chatItems.ts';

export const NO_SAVED_RESULT = 'No result was saved for this tool call.';
const COMMAND_PRINTED_PREFIX = 'claude printed: ';
const MAX_COMMAND_OUTPUT_CHARS = 2000;
const INTERRUPT_MARKER = /^\[Request interrupted by user[^\]]*\]$/;
const COMPACT_SUMMARY_START = 'This session is being continued from a previous conversation that ran out of context.';
const COMMAND_ELEMENT = /\s*<command-(name|message|args)>((?:(?!<\/command-)[\s\S])*)<\/command-\1>/y;
const SENDABLE_NAME = /^\/[^<\s]+$/;
const COMMAND_OUTPUT = /^<local-command-(stdout|stderr)>([\s\S]*)<\/local-command-\1>$/;
const TASK_NOTIFICATION_START = '<task-notification>';
const TASK_NOTIFICATION_END = '</task-notification>';
const MAX_COMMAND_MARKUP_CHARS = 2 * MAX_CHAT_MESSAGE_CHARS + 1024;

export interface SavedMessage {
  type: string;
  message: unknown;
  parent_tool_use_id: string | null;
}

export function historyItems(saved: readonly SavedMessage[]): ChatItem[] {
  const history = new HistoryBuilder();
  for (const entry of saved) {
    if (entry.parent_tool_use_id !== null || !isRecord(entry.message)) continue;
    if (entry.type === 'assistant') history.addAssistant(entry.message.content);
    else if (entry.type === 'user') history.addUser(entry.message.content);
  }
  return history.items();
}

class HistoryBuilder {
  readonly #items = new Map<string, ChatItem>();
  #messages = 0;

  addAssistant(content: unknown): void {
    for (const part of shownParts(content)) {
      if (part.kind === 'text') this.#addMessage('Claude', part.text, 0);
      else this.#items.set(part.toolUseId, toolCallItem(part));
    }
  }

  addUser(content: unknown): void {
    if (typeof content === 'string') {
      this.#addMessage('You', content, 0);
      return;
    }
    for (const result of toolResults(content)) {
      const call = this.#items.get(result.toolUseId);
      if (call?.kind === 'tool_call') this.#items.set(call.id, { ...call, status: result.isError ? 'error' : 'ok', output: result.text });
    }
    const blocks = Array.isArray(content) ? content.filter(isRecord) : [];
    const text = blocks.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n');
    this.#addMessage('You', text, blocks.filter((block) => block.type === 'image').length);
  }

  items(): ChatItem[] {
    return [...this.#items.values()].map((item) => withoutResult(item, NO_SAVED_RESULT));
  }

  #addMessage(author: 'Claude' | 'You', text: string, imageCount: number): void {
    if (text.trim() === '' && imageCount === 0) return;
    if (author === 'You' && INTERRUPT_MARKER.test(text.trim())) return;
    const shown = author === 'You' && imageCount === 0 ? savedUserEntry(text.trim()) : null;
    if (shown?.kind === 'hidden') return;
    this.#messages += 1;
    const id = `h${this.#messages}`;
    if (shown?.kind === 'notice') this.#items.set(id, { kind: 'notice', id, text: shown.text });
    else if (shown?.kind === 'typed') this.#items.set(id, { kind: 'message', id, author, text: shown.text });
    else this.#items.set(id, imageCount === 0 ? { kind: 'message', id, author, text, ...sentByOf(author, text) } : { kind: 'message', id, author, text, imageCount });
  }
}

function sentByOf(author: 'Claude' | 'You', text: string): { sentBy?: string } {
  const sender = author === 'You' ? senderOfSentText(text) : null;
  return sender === null ? {} : { sentBy: sender };
}

type SavedUserEntry = { kind: 'typed'; text: string } | { kind: 'notice'; text: string } | { kind: 'hidden' } | null;

function savedUserEntry(text: string): SavedUserEntry {
  if (text.startsWith(COMPACT_SUMMARY_START)) return { kind: 'notice', text: COMPACTED_TEXT };
  if (holdsOnlyTaskNotifications(text)) return { kind: 'hidden' };
  const typed = typedCommand(text);
  if (typed !== null) return { kind: 'typed', text: typed };
  const output = COMMAND_OUTPUT.exec(text);
  if (!output) return null;
  const printed = output[2]!.trim();
  return printed === '' ? { kind: 'hidden' } : { kind: 'notice', text: `${COMMAND_PRINTED_PREFIX}${singleLine(printed, MAX_COMMAND_OUTPUT_CHARS)}` };
}

function holdsOnlyTaskNotifications(text: string): boolean {
  if (!text.endsWith(TASK_NOTIFICATION_END)) return false;
  const notifications = text.split(TASK_NOTIFICATION_END).slice(0, -1);
  return notifications.every((notification) => notification.trimStart().startsWith(TASK_NOTIFICATION_START));
}

function typedCommand(text: string): string | null {
  if (text.length > MAX_COMMAND_MARKUP_CHARS) return null;
  const elements = new Map<string, string>();
  let markupEnd = 0;
  COMMAND_ELEMENT.lastIndex = 0;
  for (let element = COMMAND_ELEMENT.exec(text); element; element = COMMAND_ELEMENT.exec(text)) {
    elements.set(element[1]!, element[2]!);
    markupEnd = COMMAND_ELEMENT.lastIndex;
  }
  const name = elements.get('name');
  if (text.slice(markupEnd).trim() !== '' || name === undefined || !SENDABLE_NAME.test(name)) return null;
  return `${name} ${(elements.get('args') ?? '').trim()}`.trim();
}
