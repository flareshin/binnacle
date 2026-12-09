import { codePointName } from './shownText.ts';

export const WAITING_MARK = '●';
export const FAILED_MARK = '▲';
export const WORKING_MARK = '◌';
export const ENDED_MARK = '■';
export const UNSEEN_MARK = '◆';
export const SIGNED_MARK = '⚿';
export const OPEN_SHELL_MARK = '○';

export const STATUS_MARKS: readonly string[] = [WAITING_MARK, FAILED_MARK, WORKING_MARK, ENDED_MARK, UNSEEN_MARK, SIGNED_MARK, OPEN_SHELL_MARK];

export const STATUS_MARK_PATTERN = new RegExp(`[${STATUS_MARKS.join('')}]`, 'gu');

export function withStatusMarksEscaped(name: string): string {
  return name.replace(STATUS_MARK_PATTERN, (mark) => `[${codePointName(mark)}]`);
}
