export const HELPER_SHELL = '/bin/sh';
export const BUNDLE_OPENER = '/usr/bin/open';
export const INSTALL_FAILURE_FILE = 'install-failed.txt';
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
