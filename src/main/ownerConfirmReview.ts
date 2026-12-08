import { randomBytes } from 'node:crypto';
import { APP_SCHEME } from './appProtocol.ts';
import type { Logger } from './log.ts';
import type { OwnerDialogOptions } from './ownerConfirm.ts';
import { OWNER_CONFIRM_CSP, ownerConfirmReviewUrl, pressedButton, reviewTokenOf } from './ownerConfirmPage.ts';

export const PRESS_GUARD_MS = 600;
export const REVIEW_WEB_PREFERENCES = { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false } as const;
const SPACE_KEY = ' ';
const TOKEN_BYTES = 16;
const WINDOW_WIDTH = 560;
const WINDOW_HEIGHT = 520;

interface Preventable {
  preventDefault: () => void;
}

export interface ReviewKey {
  type: string;
  key: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
}

export interface ReviewContents {
  setWindowOpenHandler: (handler: () => { action: 'deny' }) => void;
  on(event: 'will-navigate', listener: (event: Preventable & { url: string }) => void): unknown;
  on(event: 'before-input-event', listener: (event: Preventable, input: ReviewKey) => void): unknown;
  on(event: 'input-event', listener: (event: unknown, input: { type: string }) => void): unknown;
  on(event: 'render-process-gone', listener: () => void): unknown;
}

export interface ReviewWindow {
  webContents: ReviewContents;
  on(event: 'closed', listener: () => void): unknown;
  once(event: 'ready-to-show', listener: () => void): unknown;
  show: () => void;
  destroy: () => void;
  isDestroyed: () => boolean;
  loadURL: (url: string) => Promise<void>;
}

export interface ReviewSession {
  protocol: { handle: (scheme: string, handler: (request: { url: string }) => Response) => void };
  on(event: 'will-download', listener: (event: Preventable) => void): unknown;
}

export interface ReviewPages {
  open: (token: string, html: string) => void;
  close: (token: string) => void;
  response: (url: string) => Response;
}

interface ReviewRequest {
  window: ReviewWindow;
  options: OwnerDialogOptions;
  token: string;
  now: () => number;
  log: Logger;
  closePage: () => void;
}

export function newReviewToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

export function reviewWindowOptions<Parent, Owned>(title: string, parent: Parent | null, reviewSession: Owned) {
  return {
    ...(parent === null ? {} : { parent, modal: true }),
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    show: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title,
    webPreferences: { ...REVIEW_WEB_PREFERENCES, session: reviewSession },
  };
}

export function reviewPages(): ReviewPages {
  const htmlByToken = new Map<string, string>();
  return {
    open: (token, html) => void htmlByToken.set(token, html),
    close: (token) => void htmlByToken.delete(token),
    response: (url) => {
      const html = htmlByToken.get(reviewTokenOf(url) ?? '');
      if (html === undefined) return new Response(null, { status: 404 });
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': OWNER_CONFIRM_CSP, 'cache-control': 'no-store' } });
    },
  };
}

export function serveReviews(reviewSession: ReviewSession, pages: ReviewPages, log: Logger): void {
  reviewSession.protocol.handle(APP_SCHEME, (request) => pages.response(request.url));
  reviewSession.on('will-download', (event) => {
    event.preventDefault();
    log('owner_confirm.navigation_denied', { how: 'download' });
  });
}

export function answerFromReview({ window, options, token, now, log, closePage }: ReviewRequest): Promise<number> {
  return new Promise((resolve) => {
    let answered = false;
    let quietSince: number | null = null;
    const guarded = () => quietSince === null || now() - quietSince < PRESS_GUARD_MS;
    const answer = (button: number, how: string) => {
      if (answered) return;
      answered = true;
      closePage();
      log('owner_confirm.answered', { how, button });
      if (!window.isDestroyed()) window.destroy();
      resolve(button);
    };
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => {
      log('owner_confirm.navigation_denied', { how: 'window_open' });
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event) => {
      event.preventDefault();
      const pressed = pressedButton(event.url, token, options.buttons.length);
      if (pressed === null) log('owner_confirm.navigation_denied', { how: 'navigation' });
      else if (pressed !== options.cancelId && guarded()) answer(options.cancelId, 'early_press');
      else answer(pressed, 'button');
    });
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'Escape' || isTypedCharacter(input)) {
        event.preventDefault();
        answer(options.cancelId, input.key === 'Escape' ? 'escape' : 'typed');
        return;
      }
      if (!guarded()) return;
      event.preventDefault();
      if (quietSince !== null) quietSince = now();
    });
    contents.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown' && quietSince !== null && guarded()) quietSince = now();
    });
    contents.on('render-process-gone', () => answer(options.cancelId, 'page_gone'));
    window.on('closed', () => answer(options.cancelId, 'closed'));
    window.once('ready-to-show', () => {
      window.show();
      quietSince = now();
    });
    window.loadURL(ownerConfirmReviewUrl(token)).catch((error: unknown) => {
      log('owner_confirm.load_failed', { message: error instanceof Error ? error.message : String(error) });
      answer(options.cancelId, 'load_failed');
    });
  });
}

function isTypedCharacter(input: ReviewKey): boolean {
  return !input.control && !input.meta && !input.alt && [...input.key].length === 1 && input.key !== SPACE_KEY;
}
