import { randomUUID } from 'node:crypto';
import type { Logger } from './log.ts';
import { ownerWindowAnswer, ownerWindowHeight, ownerWindowHtml, OWNER_WINDOW_WIDTH, type OwnerWindowOptions } from './ownerWindowPage.ts';

const CANCEL_KEY = 'Escape';

export interface OwnerWindowPage {
  html: string;
  width: number;
  height: number;
}

export interface OwnerWindowHandle {
  onNavigate(listener: (url: string) => void): void;
  onKeyDown(listener: (key: string) => void): void;
  onGone(listener: (reason: string) => void): void;
  load(): void;
  close(): void;
}

export interface OwnerWindowDeps {
  appCss: string;
  open(page: OwnerWindowPage): OwnerWindowHandle;
  log: Logger;
}

export function askInOwnerWindow(deps: OwnerWindowDeps, options: OwnerWindowOptions): Promise<number> {
  const answerToken = randomUUID();
  return new Promise((resolve) => {
    let handle: OwnerWindowHandle;
    try {
      handle = deps.open({ html: ownerWindowHtml(options, deps.appCss, answerToken), width: OWNER_WINDOW_WIDTH, height: ownerWindowHeight(options) });
    } catch (error) {
      deps.log('owner_window.open_failed', { message: error instanceof Error ? error.message : String(error) });
      resolve(options.cancelId);
      return;
    }
    let settled = false;
    const settle = (answer: number, reason: string) => {
      if (settled) return;
      settled = true;
      deps.log('owner_window.closed', { reason, answer });
      resolve(answer);
      handle.close();
    };
    handle.onNavigate((url) => {
      const answer = ownerWindowAnswer(url, options.buttons.length, answerToken);
      if (answer === null) deps.log('owner_window.navigation_denied');
      else settle(answer, 'button');
    });
    handle.onKeyDown((key) => {
      if (key === CANCEL_KEY) settle(options.cancelId, 'escape');
    });
    handle.onGone((reason) => settle(options.cancelId, reason));
    handle.load();
  });
}
