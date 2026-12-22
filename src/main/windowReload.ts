import type { Logger } from './log.ts';

export interface ReloadableWindow {
  webContents: { reload(): void };
}

export interface RendererLoss {
  reason: string;
  exitCode: number;
}

export interface RendererGoneDeps {
  reload: () => void;
  isQuitting: () => boolean;
  now: () => number;
  log: Logger;
}

const AUTOMATIC_RELOAD_MIN_INTERVAL_MS = 10_000;

export function rendererGoneHandler({ reload, isQuitting, now, log }: RendererGoneDeps): (loss: RendererLoss) => void {
  let lastReloadAt: number | null = null;
  return (loss) => {
    log('renderer.gone', { ...loss });
    if (loss.reason === 'clean-exit' || isQuitting()) return;
    if (lastReloadAt !== null && now() - lastReloadAt < AUTOMATIC_RELOAD_MIN_INTERVAL_MS) {
      log('renderer.reload_held', { reason: loss.reason });
      return;
    }
    lastReloadAt = now();
    reload();
  };
}

export function reloadMainWindow(window: ReloadableWindow | null, log: Logger): void {
  if (window === null) {
    log('window.reload_skipped');
    return;
  }
  log('window.reload');
  window.webContents.reload();
}
