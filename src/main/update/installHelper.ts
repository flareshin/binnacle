import { readFile, rm, writeFile } from 'node:fs/promises';
import type { Logger } from '../log.ts';

export const HELPER_SHELL = '/bin/sh';
export const BUNDLE_OPENER = '/usr/bin/open';
export const INSTALL_FAILURE_FILE = 'update-install-failed.txt';
export const INSTALL_FAILURE_REASONS = ['still_running', 'old_not_moved', 'new_not_moved', 'check_failed', 'sessions_not_closed'] as const;
export type InstallFailureReason = (typeof INSTALL_FAILURE_REASONS)[number];
export const UNKNOWN_INSTALL_FAILURE = 'unknown';
const HELPER_NAME = 'binnacle-update';
const EXIT_POLLS = 300;

export const INSTALL_SCRIPT = [
  'polls=0',
  'while /bin/kill -0 "$1" 2>/dev/null; do',
  `  if [ "$polls" -ge ${EXIT_POLLS} ]; then echo still_running > "$5"; exit 1; fi`,
  '  /bin/sleep 0.2',
  '  polls=$((polls + 1))',
  'done',
  '/bin/rm -rf "$4"',
  'if ! /bin/mv "$2" "$4"; then echo old_not_moved > "$5"; "$6" "$2"; exit 1; fi',
  'if ! /bin/mv "$3" "$2"; then /bin/mv "$4" "$2"; echo new_not_moved > "$5"; "$6" "$2"; exit 1; fi',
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

export function installHelperArgs(plan: InstallPlan): string[] {
  return ['-c', INSTALL_SCRIPT, HELPER_NAME, String(plan.appPid), plan.installed, plan.staged, plan.previous, plan.failureFile, plan.opener];
}

export async function takeInstallFailure(file: string, log: Logger): Promise<string | null> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('update.install_failure_unread', { file, message: messageOf(error) });
    return null;
  }
  await rm(file, { force: true }).catch((error: unknown) => log('update.install_failure_not_removed', { file, message: messageOf(error) }));
  const word = text.trim();
  const reason = (INSTALL_FAILURE_REASONS as readonly string[]).includes(word) ? word : UNKNOWN_INSTALL_FAILURE;
  log('update.install_failed_last_time', { reason });
  return reason;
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
