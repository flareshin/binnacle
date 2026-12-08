import type { Logger } from './log.ts';

export interface ReloadableWindow {
  webContents: { reload(): void };
}

export function reloadMainWindow(window: ReloadableWindow | null, log: Logger): void {
  if (window === null) {
    log('window.reload_skipped');
    return;
  }
  log('window.reload');
  window.webContents.reload();
}
