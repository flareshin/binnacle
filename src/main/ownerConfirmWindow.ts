import { BrowserWindow, session, type Session } from 'electron';
import type { Logger } from './log.ts';
import type { AskOwner } from './ownerConfirm.ts';
import { ownerConfirmHtml } from './ownerConfirmPage.ts';
import { answerFromReview, newReviewToken, reviewPages, reviewWindowOptions, serveReviews } from './ownerConfirmReview.ts';

const PARTITION = 'owner-confirm';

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
    const token = newReviewToken();
    pages.open(token, ownerConfirmHtml(options, token));
    const window = new BrowserWindow(reviewWindowOptions(options.message, parentWindow(), sessionServingReviews()));
    return answerFromReview({ window, options, token, now: Date.now, log, closePage: () => pages.close(token) });
  };
}
