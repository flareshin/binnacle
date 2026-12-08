import { readFile, rm, writeFile } from 'node:fs/promises';
import type { Logger } from '../log.ts';

export const HELPER_SHELL = '/bin/sh';
export const BUNDLE_OPENER = '/usr/bin/open';
export const INSTALL_FAILURE_FILE = 'update-install-failed.txt';
export const INSTALL_FAILURE_REASONS = ['still_running', 'old_not_moved', 'new_not_moved', 'not_restored', 'check_failed', 'tool_failed', 'sessions_not_closed'] as const;
export type InstallFailureReason = (typeof INSTALL_FAILURE_REASONS)[number];
export const UNKNOWN_INSTALL_FAILURE = 'unknown';
const HELPER_NAME = 'binnacle-update';
const MS_PER_SECOND = 1000;
export const HELPER_POLL_MS = 200;
export const HELPER_TOTAL_WAIT_MS = 60 * MS_PER_SECOND;

export interface HelperWait {
  pollSeconds: string;
  maxPolls: number;
}

export const DEFAULT_HELPER_WAIT: HelperWait = { pollSeconds: String(HELPER_POLL_MS / MS_PER_SECOND), maxPolls: HELPER_TOTAL_WAIT_MS / HELPER_POLL_MS };

export const INSTALL_SCRIPT = [
  'polls=0',
  'while /bin/kill -0 "$1" 2>/dev/null; do',
  '  if [ "$polls" -ge "$8" ]; then echo still_running > "$5"; exit 1; fi',
  '  /bin/sleep "$7"',
  '  polls=$((polls + 1))',
  'done',
  '/bin/rm -rf "$4"',
  'if [ -e "$4" ] || [ -L "$4" ]; then echo old_not_moved > "$5"; "$6" "$2"; exit 1; fi',
  'old=$(/usr/bin/stat -f %i "$2" 2>/dev/null)',
  'new=$(/usr/bin/stat -f %i "$3" 2>/dev/null)',
  'at() { [ -n "$2" ] && [ "$(/usr/bin/stat -f %i "$1" 2>/dev/null)" = "$2" ]; }',
  'if [ -z "$old" ] || ! /bin/mv "$2" "$4"; then echo old_not_moved > "$5"; "$6" "$2"; exit 1; fi',
  'if ! at "$4" "$old"; then',
  '  if at "$4/${2##*/}" "$old" && /bin/mv "$4/${2##*/}" "$2" && at "$2" "$old"; then echo old_not_moved > "$5"; "$6" "$2"; exit 1; fi',
  '  echo not_restored > "$5"; exit 1',
  'fi',
  'if ! /bin/mv "$3" "$2"; then',
  '  if [ -e "$2" ] || [ -L "$2" ] || ! /bin/mv "$4" "$2"; then echo not_restored > "$5"; exit 1; fi',
  '  if ! at "$2" "$old"; then',
  '    if at "$2/${4##*/}" "$old"; then /bin/mv "$2/${4##*/}" "$4"; fi',
  '    echo not_restored > "$5"; exit 1',
  '  fi',
  '  echo new_not_moved > "$5"; "$6" "$2"; exit 1',
  'fi',
  'if ! at "$2" "$new"; then',
  '  if at "$2/${3##*/}" "$new"; then /bin/mv "$2/${3##*/}" "$3"; fi',
  '  echo not_restored > "$5"; exit 1',
  'fi',
  '/bin/rm -f "$5"',
  '"$6" "$2"',
].join('\n');

export interface InstallPlan {
  appPid: number;
  installed: string;
  staged: string;
  previous: string;
  failureFile: string;
  opener: string;
}

export function installHelperArgs(plan: InstallPlan, wait: HelperWait = DEFAULT_HELPER_WAIT): string[] {
  return ['-c', INSTALL_SCRIPT, HELPER_NAME, String(plan.appPid), plan.installed, plan.staged, plan.previous, plan.failureFile, plan.opener, wait.pollSeconds, String(wait.maxPolls)];
}

export async function readInstallFailure(file: string, log: Logger): Promise<string | null> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('update.install_failure_unread', { file, message: messageOf(error) });
    return null;
  }
  const word = text.trim();
  const reason = (INSTALL_FAILURE_REASONS as readonly string[]).includes(word) ? word : UNKNOWN_INSTALL_FAILURE;
  log('update.install_failed_last_time', { reason });
  return reason;
}

export async function clearInstallFailure(file: string, log: Logger): Promise<void> {
  try {
    await rm(file, { force: true });
    log('update.install_failure_cleared', { file });
  } catch (error) {
    log('update.install_failure_not_removed', { file, message: messageOf(error) });
  }
}

export async function writeInstallFailure(file: string, reason: InstallFailureReason, log: Logger): Promise<void> {
  try {
    await writeFile(file, `${reason}\n`);
    log('update.install_failure_written', { file, reason });
  } catch (error) {
    log('update.install_failure_not_written', { file, reason, message: messageOf(error) });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
