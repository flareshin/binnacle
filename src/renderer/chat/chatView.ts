import { PERMISSION_RESOLUTION_TEXT, TOOL_OUTPUT_PREVIEW_LINES, type ChatItem, type PermissionResolution } from '../../shared/chat.ts';

const IME_PROCESS_KEY_CODE = 229;

export interface ComposerKey {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
}

export type ComposerKeyAction = 'send' | 'newline' | 'none';

export function composerKeyAction(event: ComposerKey): ComposerKeyAction {
  if (event.key !== 'Enter') return 'none';
  if (event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE) return 'none';
  return event.shiftKey ? 'newline' : 'send';
}

export function upsertItem(items: readonly ChatItem[], item: ChatItem): ChatItem[] {
  const index = items.findIndex((existing) => existing.id === item.id);
  if (index === -1) return [...items, item];
  return items.map((existing, position) => (position === index ? item : existing));
}

export interface OutputPreview {
  text: string;
  hiddenLines: number;
}

export function outputPreview(output: string, limit: number = TOOL_OUTPUT_PREVIEW_LINES): OutputPreview {
  const lines = output.split('\n');
  if (lines.length <= limit) return { text: output, hiddenLines: 0 };
  return { text: lines.slice(0, limit).join('\n'), hiddenLines: lines.length - limit };
}

export function toolStatusText(item: Extract<ChatItem, { kind: 'tool_call' }>): string {
  if (item.status === 'running') return 'running…';
  const mark = item.status === 'ok' ? 'ok' : '✗';
  return item.durationMs === null ? mark : `${mark} ${formatDuration(item.durationMs)}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

export function permissionLine(resolution: PermissionResolution): string {
  return PERMISSION_RESOLUTION_TEXT[resolution];
}

export function answeredLine(answer: string): string {
  return `Answered: ${answer}`;
}

export function isAwaitingOwner(item: ChatItem): boolean {
  return (item.kind === 'permission' && item.resolution === null) || (item.kind === 'question' && item.answer === null);
}
