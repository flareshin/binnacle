import { PREVIOUS_BUNDLE_NAME, UPDATE_OFF_TEXT, type UpdateState, type UpdateView } from '../../shared/update.ts';

const PERCENT = 100;
const NOT_INSTALLED = 'The update could not be installed';
const TOOL_FAILED = 'tool_failed';

export const INSTALL_FAILURE_TEXT: ReadonlyMap<string, string> = new Map([
  ['still_running', `${NOT_INSTALLED}: binnacle was still running.`],
  ['old_not_moved', `${NOT_INSTALLED}: the installed app could not be moved aside, so it was left as it was.`],
  ['new_not_moved', `${NOT_INSTALLED}: the new version could not be moved into place, so the installed app was put back.`],
  ['not_restored', `${NOT_INSTALLED}, and the previous app could not be put back. It is in the hidden folder ${PREVIOUS_BUNDLE_NAME} beside where binnacle was installed. Download binnacle again.`],
  ['check_failed', `${NOT_INSTALLED}: the downloaded version failed its check again at restart, so the installed app was left as it was.`],
  ['sessions_not_closed', `${NOT_INSTALLED}: the sessions did not close cleanly, so the installed app was left as it was.`],
  [TOOL_FAILED, `${NOT_INSTALLED}: a system tool could not run, so the installed app was left as it was. binnacle tries the update again at the next check.`],
  ['unknown', `${NOT_INSTALLED}.`],
]);

export function updateStatusText(view: UpdateView): string {
  const { state } = view;
  switch (state.phase) {
    case 'off':
      return UPDATE_OFF_TEXT[state.reason];
    case 'idle':
      if (state.checkedAt === null) return 'Not checked yet.';
      return state.foundNothing ? 'No release has been published yet.' : 'binnacle is up to date.';
    case 'checking':
      return 'Checking…';
    case 'downloading':
      return `Downloading ${state.version}: ${downloadPercent(state.receivedBytes, state.totalBytes)}%`;
    case 'ready':
      return `${state.version} is ready to install.`;
    case 'failed':
      if (state.reason === TOOL_FAILED && (state.step === 'verify' || state.step === 'install')) return installFailureText(TOOL_FAILED);
      if (state.step === 'install') return INSTALL_FAILURE_TEXT.get(state.reason) ?? `${NOT_INSTALLED}: the downloaded version failed its check (${state.reason}).`;
      return `Update failed at ${state.step}: ${state.reason}`;
  }
}

export function installFailureText(reason: string): string {
  return INSTALL_FAILURE_TEXT.get(reason) ?? `${NOT_INSTALLED}.`;
}

export function checkNowDisabled(state: UpdateState): boolean {
  return state.phase === 'off' || state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'ready';
}

export function readyBannerText(version: string): string {
  return `binnacle ${version} is ready. Restart to update.`;
}

export function restartWarningText(runningSessions: number): string | null {
  if (runningSessions <= 0) return null;
  return runningSessions === 1 ? '1 running session will stop.' : `${runningSessions} running sessions will stop.`;
}

function downloadPercent(receivedBytes: number, totalBytes: number): number {
  if (totalBytes <= 0) return 0;
  return Math.min(PERCENT, Math.floor((receivedBytes / totalBytes) * PERCENT));
}
