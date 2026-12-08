import { randomBytes } from 'node:crypto';
import { BrowserWindow, session, type Session } from 'electron';
import type { Logger } from './log.ts';
import type { AskOwner, OwnerDialogOptions } from './ownerConfirm.ts';
import { ownerConfirmHtml } from './ownerConfirmPage.ts';
import { answerFromReview, REVIEW_WEB_PREFERENCES, reviewPages, serveReviews } from './ownerConfirmReview.ts';

const PARTITION = 'owner-confirm';
const TOKEN_BYTES = 16;
const WINDOW_WIDTH = 560;
const WINDOW_HEIGHT = 460;

interface OwnerConfirmDeps {
  parentWindow: () => BrowserWindow | null;
  log: Logger;
}

export function ownerConfirmWindows({ parentWindow, log }: OwnerConfirmDeps): AskOwner {
  const pages = reviewPages();
  let reviewSession: Session | null = null;
  const sessionServingReviews = () => {
    if (reviewSession !== null) return reviewSession;
    reviewSession = session.fromPartition(PARTITION);
    serveReviews(reviewSession, pages, log);
    return reviewSession;
  };

  return (options) => {
    const token = randomBytes(TOKEN_BYTES).toString('hex');
    pages.open(token, ownerConfirmHtml(options, token));
    const window = reviewWindow(options, parentWindow(), sessionServingReviews());
    return answerFromReview({ window, options, token, now: Date.now, log, closePage: () => pages.close(token) });
  };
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
    webPreferences: { ...REVIEW_WEB_PREFERENCES, session: reviewSession },
  });
}
