import { MAX_INPUT_CHARS } from '../shared/ipc.ts';

export { MAX_INPUT_CHARS };
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WORKTREE_ID_PATTERN = /^w[0-9]{1,9}$/;
export const MAX_TERMINAL_DIMENSION = 1000;

export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value);
}

const MAX_SETTINGS_VALUE_CHARS = 4096;

export function isSettingsValue(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_SETTINGS_VALUE_CHARS;
}

export function isWorktreeId(value: unknown): value is string {
  return typeof value === 'string' && WORKTREE_ID_PATTERN.test(value);
}

export function isTerminalDimension(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_TERMINAL_DIMENSION;
}

export function isTerminalInput(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_INPUT_CHARS;
}

const PROJECT_ID_PATTERN = /^p[0-9]{1,9}$/;
export const MAX_REF_ARG_CHARS = 200;

export function isProjectId(value: unknown): value is string {
  return typeof value === 'string' && PROJECT_ID_PATTERN.test(value);
}

export function isRefArg(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_REF_ARG_CHARS;
}
