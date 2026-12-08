import { UPDATE_OFF_TEXT, type UpdateState, type UpdateView } from '../../shared/update.ts';

const PERCENT = 100;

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
      return `Update failed at ${state.step}: ${state.reason}`;
  }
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
