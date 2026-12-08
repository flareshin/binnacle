import { randomUUID } from 'node:crypto';
import type { Logger } from './log.ts';
import { ownerWindowAnswer, ownerWindowHeight, ownerWindowHtml, OWNER_WINDOW_MIN_HEIGHT, OWNER_WINDOW_WIDTH, type OwnerWindowOptions } from './ownerWindowPage.ts';

export const PRESS_GUARD_MS = 600;
const CANCEL_KEY = 'Escape';
const CLOSE_WINDOW_KEY = 'w';
const CLOSE_WINDOW_CODE = 'KeyW';

export interface OwnerWindowPage {
  html: string;
  width: number;
  height: number;
}

export interface OwnerWindowKey {
  key: string;
  code?: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
}

export type KeyHandling = 'pass' | 'swallow';

export interface OwnerWindowHandle {
  onNavigate(listener: (url: string) => void): void;
  onKeyDown(listener: (key: OwnerWindowKey) => KeyHandling): void;
  onPress(listener: () => void): void;
  onShown(listener: () => void): void;
  onFocus(listener: () => void): void;
  onGone(listener: (reason: string) => void): void;
  load(): void;
  close(): void;
}

export interface OwnerWindowDeps {
  appCss: string;
  open(page: OwnerWindowPage): OwnerWindowHandle;
  now(): number;
  log: Logger;
}

export function fittedToScreen(page: OwnerWindowPage, roomOnScreen: number): OwnerWindowPage {
  return { ...page, height: Math.min(page.height, Math.max(OWNER_WINDOW_MIN_HEIGHT, Math.floor(roomOnScreen))) };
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
    const asksForDecision = options.buttons.some((_label, index) => index !== options.cancelId);
    let quietSince: number | null = null;
    const restartWait = () => {
      if (quietSince !== null) quietSince = deps.now();
    };
    const insideWait = () => asksForDecision && (quietSince === null || deps.now() - quietSince < PRESS_GUARD_MS);

    handle.onNavigate((url) => {
      const answer = ownerWindowAnswer(url, options.buttons.length, answerToken);
      if (answer === null) deps.log('owner_window.navigation_denied');
      else if (answer !== options.cancelId && insideWait()) settle(options.cancelId, 'early_press');
      else settle(answer, 'button');
    });
    handle.onKeyDown((key) => {
      if (key.key === CANCEL_KEY) {
        settle(options.cancelId, 'escape');
        return 'swallow';
      }
      if (asksForDecision && isTypedCharacter(key)) {
        settle(options.cancelId, 'typed');
        return 'swallow';
      }
      if (asksForDecision && insideWait()) {
        restartWait();
        return 'swallow';
      }
      return isCloseWindowShortcut(key) ? 'swallow' : 'pass';
    });
    handle.onPress(() => {
      if (insideWait()) settle(options.cancelId, 'early_press');
    });
    handle.onShown(() => {
      quietSince = deps.now();
    });
    handle.onFocus(restartWait);
    handle.onGone((reason) => settle(options.cancelId, reason));
    handle.load();
  });
}

function isTypedCharacter(key: OwnerWindowKey): boolean {
  return !key.control && !key.meta && !key.alt && key.key !== ' ' && [...key.key].length === 1;
}

function isCloseWindowShortcut(key: OwnerWindowKey): boolean {
  return key.meta && (key.key.toLowerCase() === CLOSE_WINDOW_KEY || key.code === CLOSE_WINDOW_CODE);
}
