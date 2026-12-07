export const PERMISSION_CHOICES = ['allow_once', 'allow_session', 'deny'] as const;
export type PermissionChoice = (typeof PERMISSION_CHOICES)[number];
export type PermissionResolution = PermissionChoice | 'cancelled';

export const PERMISSION_RESOLUTION_TEXT: Record<PermissionResolution, string> = {
  allow_once: 'Allowed once',
  allow_session: 'Allowed for this session',
  deny: 'Denied',
  cancelled: 'Cancelled: the turn stopped',
};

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

export interface ChatControls {
  models: ChatModelOption[];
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

export type ToolCallStatus = 'running' | 'ok' | 'error';

export interface ChatQuestion {
  header: string;
  question: string;
  options: string[];
}

export type ChatItem =
  | { kind: 'message'; id: string; author: 'Claude' | 'You'; text: string }
  | { kind: 'tool_call'; id: string; tool: string; summary: string; input: string; status: ToolCallStatus; durationMs: number | null; output: string | null }
  | { kind: 'permission'; id: string; tool: string; target: string; detail: string | null; input: string; allowSession: boolean; resolution: PermissionResolution | null }
  | { kind: 'question'; id: string; questions: ChatQuestion[]; answer: string | null }
  | { kind: 'blocked'; id: string; hook: string; ruleId: string; command: string }
  | { kind: 'notice'; id: string; text: string };

export type ChatItemKind = ChatItem['kind'];

export function isPermissionChoice(value: unknown): value is PermissionChoice {
  return typeof value === 'string' && (PERMISSION_CHOICES as readonly string[]).includes(value);
}

export function isChatMessageText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_CHAT_MESSAGE_CHARS;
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
