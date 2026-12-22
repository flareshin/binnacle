import type { FileEdit } from './fileEdit.ts';

export const PERMISSION_CHOICES = ['allow_once', 'allow_session', 'deny'] as const;
export type PermissionChoice = (typeof PERMISSION_CHOICES)[number];
export type PermissionResolution = PermissionChoice | 'cancelled';

export const PERMISSION_RESOLUTION_TEXT: Record<PermissionResolution, string> = {
  allow_once: 'Allowed once',
  allow_session: 'Allowed for this session',
  deny: 'Denied',
  cancelled: 'Cancelled: the turn stopped',
};

export const CHAT_PERMISSION_MODE = 'default';

export const QUESTION_HEADER = 'Question from Claude';
export const BLOCKED_HEADER = 'BLOCKED BY KEEL · read-only';
export const TOOL_OUTPUT_PREVIEW_LINES = 200;
export const MAX_TOOL_TEXT_CHARS = 512 * 1024;
export const PERMISSION_INPUT_PREVIEW_CHARS = 2000;
export const MAX_CHAT_MESSAGE_CHARS = 64 * 1024;

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];
export const MAX_MODEL_VALUE_CHARS = 200;

export interface ChatModelOption {
  value: string;
  label: string;
  resolvedModel: string | null;
  effortLevels: EffortLevel[];
}

export const MAX_CHAT_COMMANDS = 500;
export const MAX_COMMAND_NAME_CHARS = 100;
export const MAX_COMMAND_DESCRIPTION_CHARS = 200;
export const MAX_COMMAND_HINT_CHARS = 100;

export const REPLY_CUT_OFF_TEXT = 'The reply above is incomplete: it stopped before claude finished writing it.';
export const COMPACTED_TEXT = 'claude compacted the conversation: it now works from a summary of the messages above.';
export const NEW_CONVERSATION_COMMANDS = ['clear', 'reset', 'new'] as const;
export const NEW_CONVERSATION_REFUSED = 'Not sent: /clear, /reset and /new start a new claude conversation inside this tab, which binnacle cannot follow. Open a new chat instead.';

export function startsNewConversation(text: string): boolean {
  const first = text.trimStart().split(/\s/, 1)[0] ?? '';
  return first.startsWith('/') && isNewConversationCommand(first.slice(1));
}

export function isNewConversationCommand(name: string): boolean {
  return (NEW_CONVERSATION_COMMANDS as readonly string[]).includes(name.toLowerCase());
}

export interface ChatCommand {
  name: string;
  description: string;
  argumentHint: string;
}

export interface ChatControls {
  models: ChatModelOption[];
  commands: ChatCommand[];
  model: string | null;
  effort: EffortLevel | null;
  runningModel: string | null;
}

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === 'string' && (EFFORT_LEVELS as readonly string[]).includes(value);
}

export function isModelValue(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_MODEL_VALUE_CHARS;
}

export function effortLevelsFor(controls: ChatControls): EffortLevel[] {
  const chosen = controls.models.find((option) => option.value === controls.model);
  if (chosen) return chosen.effortLevels;
  if (controls.model !== null) return [];
  const runningModel = controls.runningModel;
  const running = runningModel === null ? undefined : controls.models.find((option) => option.value === runningModel || option.resolvedModel === runningModel);
  return running ? running.effortLevels : [...EFFORT_LEVELS];
}

export interface ChatContextUse {
  usedTokens: number;
  maxTokens: number;
}

export interface ChatUsage {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  context?: ChatContextUse;
}

export function usageText(usage: ChatUsage): string {
  const spent = `$${usage.costUsd.toFixed(2)} est. · ${compactCount(usage.inputTokens)} in · ${compactCount(usage.outputTokens)} out`;
  return usage.context ? `${spent} · context ${contextPercent(usage.context)}%` : spent;
}

export const USAGE_TOOLTIP = "claude's own estimate at list prices for this chat, not a bill; input counts cached tokens; context is how full claude's window was when claude last reported it";

function contextPercent({ usedTokens, maxTokens }: ChatContextUse): number {
  if (usedTokens === 0) return 0;
  return Math.min(100, Math.max(1, Math.round((usedTokens / maxTokens) * 100)));
}

function compactCount(count: number): string {
  if (count < 1000) return String(count);
  if (count < 999_950) return `${(count / 1000).toFixed(1)}k`;
  return `${(count / 1_000_000).toFixed(2)}M`;
}

export type ToolCallStatus = 'running' | 'ok' | 'error';

export interface ChatQuestion {
  header: string;
  question: string;
  options: string[];
  descriptions?: string[];
  multiSelect?: true;
}

export type QuestionResolution = { kind: 'answered'; answer: string } | { kind: 'cancelled' };

export type MessageDelivery = 'queued' | 'held' | 'unsent' | 'withdrawn';

export const QUEUED_CHOICES = ['send_now', 'withdraw'] as const;
export type QueuedChoice = (typeof QUEUED_CHOICES)[number];
export const QUEUED_CHOICE_LABELS: Record<QueuedChoice, string> = { send_now: 'Send now', withdraw: 'Withdraw' };
export const DELIVERY_TEXTS: Record<Exclude<MessageDelivery, 'withdrawn'>, string> = {
  queued: 'Queued: goes to claude when the turn ends, one queued message per turn',
  held: 'Held: the turn was stopped before this went',
  unsent: 'Not sent: the chat ended first',
};

export function awaitsOwnerChoice(delivery: MessageDelivery | undefined): delivery is 'queued' | 'held' {
  return delivery === 'queued' || delivery === 'held';
}

export function isQueuedChoice(value: unknown): value is QueuedChoice {
  return typeof value === 'string' && (QUEUED_CHOICES as readonly string[]).includes(value);
}

export type ChatItem =
  | { kind: 'message'; id: string; author: 'Claude' | 'Codex' | 'You'; text: string; imageCount?: number; delivery?: MessageDelivery; sentBy?: string }
  | { kind: 'tool_call'; id: string; tool: string; summary: string; input: string; edit?: FileEdit; status: ToolCallStatus; durationMs: number | null; output: string | null }
  | { kind: 'permission'; id: string; tool: string; target: string; detail: string | null; input: string; edit?: FileEdit; allowSession: boolean; resolution: PermissionResolution | null }
  | { kind: 'question'; id: string; questions: ChatQuestion[]; resolution: QuestionResolution | null }
  | { kind: 'blocked'; id: string; hook: string; ruleId: string; command: string }
  | { kind: 'notice'; id: string; text: string };

export type ChatItemKind = ChatItem['kind'];

export function isWithdrawnMessage(item: ChatItem): boolean {
  return item.kind === 'message' && item.delivery === 'withdrawn';
}

export function isPermissionChoice(value: unknown): value is PermissionChoice {
  return typeof value === 'string' && (PERMISSION_CHOICES as readonly string[]).includes(value);
}

export const CHAT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type ChatImageType = (typeof CHAT_IMAGE_TYPES)[number];
export const MAX_CHAT_IMAGES = 5;
export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;

export interface ChatImage {
  mediaType: ChatImageType;
  data: string;
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export function isChatImageType(value: unknown): value is ChatImageType {
  return typeof value === 'string' && (CHAT_IMAGE_TYPES as readonly string[]).includes(value);
}

export function base64ByteLength(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

function isChatImage(value: unknown): value is ChatImage {
  if (typeof value !== 'object' || value === null) return false;
  const { mediaType, data } = value as Record<string, unknown>;
  if (!isChatImageType(mediaType) || typeof data !== 'string') return false;
  if (data.length === 0 || data.length % 4 !== 0 || base64ByteLength(data) > MAX_CHAT_IMAGE_BYTES) return false;
  return BASE64_PATTERN.test(data);
}

export function isChatImages(value: unknown): value is ChatImage[] {
  return Array.isArray(value) && value.length <= MAX_CHAT_IMAGES && value.every(isChatImage);
}

export function isChatSend(text: unknown, images: unknown): boolean {
  if (typeof text !== 'string' || text.length > MAX_CHAT_MESSAGE_CHARS || !isChatImages(images)) return false;
  return text.trim().length > 0 || images.length > 0;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

export function isChatRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}

export const MAX_QUESTIONS = 4;
export const MAX_ANSWER_CHARS = 4096;

export function isQuestionAnswers(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= MAX_QUESTIONS &&
    value.every((answer) => typeof answer === 'string' && answer.trim().length > 0 && answer.length <= MAX_ANSWER_CHARS)
  );
}
