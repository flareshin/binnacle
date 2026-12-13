import { FILE_CHANGES, type FileChange } from '../shared/diff.ts';
import { isTerminalDimension, MAX_INPUT_CHARS, MAX_TERMINAL_DIMENSION } from '../shared/ipc.ts';
import { isRepoFilePath } from './git.ts';

export { isTerminalDimension, MAX_INPUT_CHARS, MAX_TERMINAL_DIMENSION };
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WORKTREE_ID_PATTERN = /^w[0-9]{1,9}$/;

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

export const MAX_PROGRESS_TEXT_ARG_CHARS = 4096;

export function isProgressTextArg(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_PROGRESS_TEXT_ARG_CHARS;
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

export function isDiffFileArg(value: unknown): value is string {
  return typeof value === 'string' && isRepoFilePath(value);
}

export function isFileChange(value: unknown): value is FileChange {
  return FILE_CHANGES.some((change) => change === value);
}
