import { randomBytes } from 'node:crypto';
import { BrowserWindow, session, type Session } from 'electron';
import { APP_SCHEME } from './appProtocol.ts';
import type { Logger } from './log.ts';
import type { AskOwner, OwnerDialogOptions } from './ownerConfirm.ts';
import { OWNER_CONFIRM_CSP, ownerConfirmHtml, ownerConfirmReviewUrl, pressedButton, reviewTokenOf } from './ownerConfirmPage.ts';

const PARTITION = 'owner-confirm';
const TOKEN_BYTES = 16;
const WINDOW_WIDTH = 560;
const WINDOW_HEIGHT = 420;

interface OwnerConfirmDeps {
  parentWindow: () => BrowserWindow | null;
  log: Logger;
}

export function ownerConfirmWindows({ parentWindow, log }: OwnerConfirmDeps): AskOwner {
  const pagesByToken = new Map<string, string>();
  let reviewSession: Session | null = null;
  const sessionServingReviews = () => {
    if (reviewSession !== null) return reviewSession;
    reviewSession = session.fromPartition(PARTITION);
    reviewSession.protocol.handle(APP_SCHEME, (request) => reviewResponse(pagesByToken, request.url));
    return reviewSession;
  };

  return (options) =>
    new Promise((resolve) => {
      const token = randomBytes(TOKEN_BYTES).toString('hex');
      pagesByToken.set(token, ownerConfirmHtml(options, token));
      const window = reviewWindow(options, parentWindow(), sessionServingReviews());
      let answered = false;
      const answer = (button: number, how: string) => {
        if (answered) return;
        answered = true;
        pagesByToken.delete(token);
        log('owner_confirm.answered', { how, button });
        if (!window.isDestroyed()) window.destroy();
        resolve(button);
      };
      const contents = window.webContents;
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-navigate', (event) => {
        event.preventDefault();
        const pressed = pressedButton(event.url, token, options.buttons.length);
        if (pressed === null) log('owner_confirm.navigation_denied', {});
        else answer(pressed, 'button');
      });
      contents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown' || input.key !== 'Escape') return;
        event.preventDefault();
        answer(options.cancelId, 'escape');
      });
      contents.on('render-process-gone', () => answer(options.cancelId, 'page_gone'));
      window.on('closed', () => answer(options.cancelId, 'closed'));
      window.once('ready-to-show', () => window.show());
      window.loadURL(ownerConfirmReviewUrl(token)).catch((error: unknown) => {
        log('owner_confirm.load_failed', { message: error instanceof Error ? error.message : String(error) });
        answer(options.cancelId, 'load_failed');
      });
    });
}

function reviewResponse(pagesByToken: ReadonlyMap<string, string>, url: string): Response {
  const page = pagesByToken.get(reviewTokenOf(url) ?? '');
  if (page === undefined) return new Response(null, { status: 404 });
  return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': OWNER_CONFIRM_CSP, 'cache-control': 'no-store' } });
}

function reviewWindow(options: OwnerDialogOptions, parent: BrowserWindow | null, reviewSession: Session): BrowserWindow {
  return new BrowserWindow({
    ...(parent === null ? {} : { parent, modal: true }),
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    show: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: options.message,
    webPreferences: { session: reviewSession, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
  });
}
