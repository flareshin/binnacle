import { awaitsOwnerChoice, isChatImageType, isWithdrawnMessage, MAX_ANSWER_CHARS, MAX_CHAT_IMAGE_BYTES, MAX_CHAT_IMAGES, MAX_CHAT_MESSAGE_CHARS, PERMISSION_RESOLUTION_TEXT, TOOL_OUTPUT_PREVIEW_LINES, type ChatControls, type ChatImage, type ChatItem, type ChatQuestion, type PermissionResolution, type QuestionResolution } from '../../shared/chat.ts';
import type { SessionPhase } from '../../shared/ipc.ts';
import { isAwaitingOwner } from '../../shared/ownerAttention.ts';

const IME_PROCESS_KEY_CODE = 229;

export interface ComposerKey {
  repeat?: boolean;
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
}

export type ComposerKeyAction = 'suppress' | 'send' | 'newline' | 'none' | 'menu-next' | 'menu-previous' | 'menu-pick' | 'menu-close';

const MENU_KEY_ACTIONS: Partial<Record<string, ComposerKeyAction>> = {
  ArrowDown: 'menu-next',
  ArrowUp: 'menu-previous',
  Tab: 'menu-pick',
  Enter: 'menu-pick',
  Escape: 'menu-close',
};

export type ComposerMenuState = 'closed' | 'note' | 'options';

export function composerKeyAction(event: ComposerKey, menu: ComposerMenuState = 'closed'): ComposerKeyAction {
  if (isImeKey(event)) return 'none';
  if (event.key === 'Enter' && event.repeat && !event.shiftKey) return 'suppress';
  if (menu === 'note' && event.key === 'Escape') return 'menu-close';
  const menuAction = menu === 'options' && !event.shiftKey ? MENU_KEY_ACTIONS[event.key] : undefined;
  if (menuAction) return menuAction;
  if (event.key !== 'Enter') return 'none';
  return event.shiftKey ? 'newline' : 'send';
}

export function isImeKey(event: Pick<ComposerKey, 'isComposing' | 'keyCode'>): boolean {
  return event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE;
}

export function textAfterSend(submitted: string, current: string, accepted: boolean): string {
  if (accepted) return current;
  return [submitted, current].filter((part) => part.trim() !== '').join('\n');
}

export function draftAfterWithdraw(withdrawn: MessageItem, current: string): string {
  return withdrawn.sentBy === undefined ? textAfterSend(withdrawn.text, current, false) : current;
}

export function withdrawnImagesText(count: number): string {
  return count === 1 ? 'Withdrawn without its image. Attach it again to send it.' : `Withdrawn without its ${count} images. Attach them again to send them.`;
}

export function messageLengthRefusal(text: string): string | null {
  return text.length > MAX_CHAT_MESSAGE_CHARS ? `Not sent: a message ${lengthOverLimit(text, MAX_CHAT_MESSAGE_CHARS)}` : null;
}

export function answerLengthProblem(answer: string): string | null {
  return answer.length > MAX_ANSWER_CHARS ? `Too long to send: an answer ${lengthOverLimit(answer, MAX_ANSWER_CHARS)}` : null;
}

function lengthOverLimit(text: string, limit: number): string {
  return `holds at most ${limit.toLocaleString('en-US')} characters; this one has ${text.length.toLocaleString('en-US')}.`;
}

export function imagesAfterSend(submitted: readonly ChatImage[], current: readonly ChatImage[], accepted: boolean): ChatImage[] {
  if (accepted) return [...current];
  return [...submitted, ...current].slice(0, MAX_CHAT_IMAGES);
}

export type ChatAgent = 'claude' | 'codex';

export const CODEX_MODE_NOTE = 'Read-only mode requested, without web search or MCP servers; your other Codex settings apply. A file change inside this worktree can be allowed once on its card. So can a command, where the keel hook for Codex is installed and checks it first; a repository keel gates needs that hook for both. Any other request can only be denied. Binnacle cannot verify these limits.';

export const CODEX_LIMITS_TEXT = 'Codex · Read-only requested · No MCP servers';

export const CODEX_ASKING_REFUSAL = 'Not sent: Codex waits for your answer on a card above. Answer it or press Stop.';
export const CODEX_BUSY_REFUSAL = 'Not sent: Codex is still answering. Wait for it or press Stop.';
export const CODEX_IMAGE_REFUSAL = 'Not attached: Codex Chat takes text only.';

export function codexSendRefusal(agent: ChatAgent, phase: SessionPhase, items: readonly ChatItem[]): string | null {
  if (agent !== 'codex') return null;
  if (phase === 'working') return CODEX_BUSY_REFUSAL;
  return phase === 'waiting' && items.some(isAwaitingOwner) ? CODEX_ASKING_REFUSAL : null;
}

export function showsStop(agent: ChatAgent, phase: SessionPhase, items: readonly ChatItem[]): boolean {
  return phase === 'working' || codexSendRefusal(agent, phase, items) !== null;
}

export function composerPlaceholder(agent: ChatAgent): string {
  return agent === 'codex' ? 'Message Codex… (@ for files)' : 'Message… (/ for commands, @ for files)';
}

export function workingText(agent: ChatAgent): string {
  return `${agent} is working`;
}

export interface TickTimer {
  set(run: () => void, intervalMs: number): unknown;
  clear(handle: unknown): void;
}

const SYSTEM_TICK_TIMER: TickTimer = { set: (run, intervalMs) => setInterval(run, intervalMs), clear: (handle) => clearInterval(handle as ReturnType<typeof setInterval>) };

export function startTicking(onTick: () => void, intervalMs: number, timer: TickTimer = SYSTEM_TICK_TIMER): () => void {
  const handle = timer.set(onTick, intervalMs);
  return () => timer.clear(handle);
}

export function elapsedText(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export const CODEX_RESUMABLE_TEXT = 'binnacle keeps no copy of this chat, so its earlier messages are not shown. Resume chat to go on in the same Codex thread.';

export function emptyChatText(phase: SessionPhase, resumable: boolean, agent: 'claude' | 'codex' = 'claude'): string {
  if (phase === 'starting') return 'starting…';
  if (phase === 'working' || phase === 'waiting') return 'Send a message to start.';
  if (resumable && agent === 'codex') return CODEX_RESUMABLE_TEXT;
  if (resumable) return 'No saved messages to show. Resume chat to go on with this conversation.';
  if (phase === 'ended') return 'This chat ended before any message was sent.';
  return 'This chat stopped before any message was sent.';
}

export function upsertItem(items: readonly ChatItem[], item: ChatItem): ChatItem[] {
  const index = items.findIndex((existing) => existing.id === item.id);
  if (index === -1) return [...items, item];
  if (wasJustHandedOver(items[index]!, item)) return [...items.filter((existing) => existing.id !== item.id), item];
  return items.map((existing, position) => (position === index ? item : existing));
}

export function mergedItems(fetched: readonly ChatItem[], current: readonly ChatItem[]): ChatItem[] {
  const merged = new Map(fetched.map((item) => [item.id, item]));
  for (const item of current) {
    const before = merged.get(item.id);
    if (before !== undefined && wasJustHandedOver(before, item)) merged.delete(item.id);
    merged.set(item.id, item);
  }
  return [...merged.values()];
}

function wasJustHandedOver(before: ChatItem, now: ChatItem): boolean {
  return before.kind === 'message' && now.kind === 'message' && awaitsOwnerChoice(before.delivery) && now.delivery === undefined;
}

const BYTES_PER_MB = 1024 * 1024;
const DATA_URL_PATTERN = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=]+)$/;

export function attachmentProblem(file: { type: string; size: number }, attachedCount: number): string | null {
  if (!isChatImageType(file.type)) return `Not attached: ${file.type || 'this file type'} is not PNG, JPEG, GIF or WebP.`;
  if (file.size > MAX_CHAT_IMAGE_BYTES) return `Not attached: the image is over ${MAX_CHAT_IMAGE_BYTES / BYTES_PER_MB} MB.`;
  if (attachedCount >= MAX_CHAT_IMAGES) return `Not attached: a message holds at most ${MAX_CHAT_IMAGES} images.`;
  return null;
}

export function imageFromDataUrl(dataUrl: string): ChatImage | null {
  const match = DATA_URL_PATTERN.exec(dataUrl);
  if (!match || !isChatImageType(match[1])) return null;
  return { mediaType: match[1], data: match[2]! };
}

export function imageDataUrl(image: ChatImage): string {
  return `data:${image.mediaType};base64,${image.data}`;
}

export function messageAuthorText(item: Extract<ChatItem, { kind: 'message' }>): string {
  return item.sentBy === undefined ? item.author : `${item.sentBy} (a claude chat, sent with your approval)`;
}

export function imageCountText(count: number): string {
  return count === 1 ? '1 image attached' : `${count} images attached`;
}

export const DEFAULT_CHOICE = '';

export function defaultModelLabel(controls: ChatControls): string {
  return controls.model === null && controls.runningModel !== null ? `default · ${controls.runningModel}` : 'default';
}

export const MIN_TOOL_GROUP_CALLS = 3;

export type MessageItem = Extract<ChatItem, { kind: 'message' }>;
export type ToolCallItem = Extract<ChatItem, { kind: 'tool_call' }>;

export type ChatRow = { kind: 'item'; id: string; item: ChatItem } | { kind: 'tool_group'; id: string; calls: ToolCallItem[] };

export function chatRows(items: readonly ChatItem[]): ChatRow[] {
  const rows: ChatRow[] = [];
  let run: ToolCallItem[] = [];
  const closeRun = () => {
    if (run.length >= MIN_TOOL_GROUP_CALLS) rows.push({ kind: 'tool_group', id: `group-${run[0]!.id}`, calls: run });
    else for (const call of run) rows.push({ kind: 'item', id: call.id, item: call });
    run = [];
  };
  for (const item of items) {
    if (item.kind === 'tool_call') {
      run.push(item);
      continue;
    }
    if (isWithdrawnMessage(item)) continue;
    closeRun();
    rows.push({ kind: 'item', id: item.id, item });
  }
  closeRun();
  return rows;
}

export interface RowRange {
  startIndex: number;
  endIndex: number;
}

export function rowAwaitingOwnerOutside(rows: readonly ChatRow[], shown: RowRange | null): number | null {
  if (shown === null) return null;
  const index = rows.findIndex((row, position) => row.kind === 'item' && isAwaitingOwner(row.item) && (position < shown.startIndex || position > shown.endIndex));
  return index === -1 ? null : index;
}

export function idsAwaitingOwnerInView(rows: readonly ChatRow[], shown: RowRange | null): Set<string> {
  const rowsInView = shown === null ? [] : rows.slice(shown.startIndex, shown.endIndex + 1);
  return new Set(rowsInView.filter((row) => row.kind === 'item' && isAwaitingOwner(row.item)).map((row) => row.id));
}

export const JUMP_TO_LATEST_TEXT = 'Jump to latest';
export const JUMP_TO_WAITING_CARD_TEXT = 'Show the request waiting for your answer';

export interface JumpPill {
  text: string;
  rowIndex: number | null;
}

const END_SLACK_PX = 24;

export interface ScrollReading {
  top: number;
  distanceFromEnd: number;
}

export type EndFollowing = 'following' | 'held' | 'stopped';

export function followingAfterScroll(current: EndFollowing, previousTop: number, now: ScrollReading): EndFollowing {
  const atEnd = now.distanceFromEnd <= END_SLACK_PX;
  if (current === 'held' && atEnd && now.top <= previousTop) return 'held';
  if (atEnd) return 'following';
  if (now.top < previousTop) return 'stopped';
  return current;
}

export function followingAfterItems(current: EndFollowing, before: readonly ChatItem[], now: readonly ChatItem[], awaitingInViewBefore: ReadonlySet<string>): EndFollowing {
  if (current === 'stopped') return 'stopped';
  if (current === 'held') return now.some(isAwaitingOwner) ? 'held' : 'following';
  const cardInView = now.find((item) => isAwaitingOwner(item) && awaitingInViewBefore.has(item.id));
  if (cardInView === undefined) return 'following';
  const settledOutOfView = idsSettled(before, now).some((id) => !awaitingInViewBefore.has(id));
  return settledOutOfView || changedBelow(cardInView.id, before, now) ? 'held' : 'following';
}

export function idsSettled(before: readonly ChatItem[], now: readonly ChatItem[]): string[] {
  const awaitingBefore = new Set(before.filter(isAwaitingOwner).map((item) => item.id));
  return now.filter((item) => awaitingBefore.has(item.id) && !isAwaitingOwner(item)).map((item) => item.id);
}

export const ANSWER_HOLD_MS = 500;

export function startAnswerHold(release: () => void): () => void {
  const timer = setTimeout(release, ANSWER_HOLD_MS);
  return () => clearTimeout(timer);
}

function changedBelow(cardId: string, before: readonly ChatItem[], now: readonly ChatItem[]): boolean {
  const itemsBelow = (items: readonly ChatItem[]) => items.slice(items.findIndex((item) => item.id === cardId) + 1);
  const below = itemsBelow(before);
  return itemsBelow(now).some((item, index) => item !== below[index]);
}

export function jumpPill(following: EndFollowing, rowAwaitingOwner: number | null): JumpPill | null {
  if (rowAwaitingOwner !== null) return { text: JUMP_TO_WAITING_CARD_TEXT, rowIndex: rowAwaitingOwner };
  return following === 'following' ? null : { text: JUMP_TO_LATEST_TEXT, rowIndex: null };
}

export function toolGroupSummary(calls: readonly ToolCallItem[]): string {
  const failed = calls.filter((call) => call.status === 'error').length;
  const running = calls.some((call) => call.status === 'running');
  const totalMs = calls.reduce((sum, call) => sum + (call.durationMs ?? 0), 0);
  const parts = [`${calls.length} tool calls`];
  if (failed > 0) parts.push(`${failed} failed`);
  parts.push(running ? 'running…' : formatDuration(totalMs));
  return parts.join(' · ');
}

export function toolGroupNames(calls: readonly ToolCallItem[]): string {
  const counts = new Map<string, number>();
  for (const call of calls) counts.set(call.tool, (counts.get(call.tool) ?? 0) + 1);
  return [...counts].map(([tool, count]) => (count === 1 ? tool : `${tool} ×${count}`)).join(', ');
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

export function questionLine(resolution: QuestionResolution): string {
  return resolution.kind === 'cancelled' ? PERMISSION_RESOLUTION_TEXT.cancelled : answeredLine(resolution.answer);
}

export const SESSION_ALLOW_SCOPE_TEXT = 'Allow for this session lets only this exact call run again without asking: the same tool with the same input.';

export const MATCH_IN_FULL_OUTPUT_TEXT = `The match is past the first ${TOOL_OUTPUT_PREVIEW_LINES} lines of output. Show full output to see it.`;

export const PICK_SEVERAL_TEXT = 'Pick one or more, then press Send answer.';

export type AnswerDrafts = ReadonlyMap<string, readonly string[]>;
export type AnswerPicks = ReadonlyMap<string, readonly (readonly string[])[]>;

export function answerText(question: ChatQuestion, picked: readonly string[], typed: string): string {
  const pickedInOrder = question.options.filter((option) => picked.includes(option));
  return [...pickedInOrder, typed.trim()].filter((part) => part !== '').join(', ');
}

export function draftsOfOpenQuestions<Draft>(drafts: ReadonlyMap<string, Draft>, items: readonly ChatItem[]): ReadonlyMap<string, Draft> {
  const open = new Set(items.flatMap((item) => (item.kind === 'question' && item.resolution === null ? [item.id] : [])));
  const kept = [...drafts].filter(([itemId]) => open.has(itemId));
  return kept.length === drafts.size ? drafts : new Map(kept);
}

export function withAnswerDraft(drafts: AnswerDrafts, itemId: string, index: number, value: string): AnswerDrafts {
  const current = drafts.get(itemId) ?? [];
  const next = Array.from({ length: Math.max(current.length, index + 1) }, (_, position) => (position === index ? value : (current[position] ?? '')));
  return new Map(drafts).set(itemId, next);
}

export function withAnswerPick(picks: AnswerPicks, itemId: string, index: number, label: string): AnswerPicks {
  const current = picks.get(itemId) ?? [];
  const toggled = (picked: readonly string[]) => (picked.includes(label) ? picked.filter((other) => other !== label) : [...picked, label]);
  const next = Array.from({ length: Math.max(current.length, index + 1) }, (_, position) => (position === index ? toggled(current[position] ?? []) : (current[position] ?? [])));
  return new Map(picks).set(itemId, next);
}

