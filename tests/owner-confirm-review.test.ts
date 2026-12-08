import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { OwnerDialogOptions } from '../src/main/ownerConfirm.ts';
import { OWNER_CONFIRM_CSP, ownerConfirmReviewUrl } from '../src/main/ownerConfirmPage.ts';
import { answerFromReview, newReviewToken, PRESS_GUARD_MS, REVIEW_WEB_PREFERENCES, reviewPages, reviewWindowOptions, serveReviews, type ReviewKey, type ReviewWindow } from '../src/main/ownerConfirmReview.ts';

const TOKEN = 'c'.repeat(32);
const OPTIONS: OwnerDialogOptions = { message: 'Confirm it', lines: [], buttons: ['Not now', 'Use this value'], defaultId: 0, cancelId: 0 };
const PRESS_CONFIRM = `app://owner-confirm/answer?token=${TOKEN}&button=1`;
const PRESS_NOT_NOW = `app://owner-confirm/answer?token=${TOKEN}&button=0`;

class FakeContents extends EventEmitter {
  openHandler: (() => { action: 'deny' }) | null = null;
  setWindowOpenHandler(handler: () => { action: 'deny' }): void {
    this.openHandler = handler;
  }
}

class FakeWindow extends EventEmitter {
  webContents = new FakeContents();
  shown = false;
  destroyed = 0;
  loaded: string[] = [];
  load: Promise<void> = Promise.resolve();
  show(): void {
    this.shown = true;
  }
  destroy(): void {
    if (this.destroyed > 0) throw new Error('Object has been destroyed');
    this.destroyed += 1;
    this.emit('closed');
  }
  closeByOwner(): void {
    this.destroyed += 1;
    this.emit('closed');
  }
  isDestroyed(): boolean {
    return this.destroyed > 0;
  }
  loadURL(url: string): Promise<void> {
    this.loaded.push(url);
    return this.load;
  }
}

function openReview(prepare: (window: FakeWindow) => void = () => {}) {
  const window = new FakeWindow();
  prepare(window);
  const logged: Array<[string, unknown]> = [];
  const clock = { at: 1000 };
  let pagesClosed = 0;
  let outcome: number | 'open' = 'open';
  const answered = answerFromReview({ window: window as unknown as ReviewWindow, options: OPTIONS, token: TOKEN, now: () => clock.at, log: (event, data) => void logged.push([event, data]), closePage: () => void (pagesClosed += 1) });
  void answered.then((button) => void (outcome = button));
  const settled = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    return outcome;
  };
  const navigate = (url: string) => {
    let prevented = 0;
    window.webContents.emit('will-navigate', { url, preventDefault: () => void (prevented += 1) });
    return prevented;
  };
  const key = (input: Partial<ReviewKey> & { key: string }) => {
    let prevented = 0;
    window.webContents.emit('before-input-event', { preventDefault: () => void (prevented += 1) }, { type: 'keyDown', control: false, meta: false, alt: false, ...input });
    return prevented;
  };
  const show = () => window.emit('ready-to-show');
  const mouse = (type: string) => window.webContents.emit('input-event', {}, { type });
  const events = (name: string) => logged.filter(([event]) => event === name).map(([, data]) => data);
  return { window, clock, settled, navigate, key, mouse, show, events, pagesClosed: () => pagesClosed };
}

test('the review window loads the page of its token and is shown only when the page is ready', async () => {
  const review = openReview();
  assert.deepEqual(review.window.loaded, [ownerConfirmReviewUrl(TOKEN)]);
  assert.equal(review.window.shown, false);
  review.show();
  assert.equal(review.window.shown, true);
  assert.equal(await review.settled(), 'open');
});

test('a press of Use this value after the guard confirms once: the page is closed, the window destroyed, later events change nothing', async () => {
  const review = openReview();
  review.show();
  review.clock.at += PRESS_GUARD_MS;
  assert.equal(review.navigate(PRESS_CONFIRM), 1);
  assert.equal(await review.settled(), 1);
  assert.equal(review.pagesClosed(), 1);
  assert.equal(review.window.destroyed, 1);
  review.navigate(PRESS_NOT_NOW);
  review.key({ key: 'Escape' });
  review.window.webContents.emit('render-process-gone');
  assert.equal(await review.settled(), 1);
  assert.deepEqual(review.events('owner_confirm.answered'), [{ how: 'button', button: 1 }]);
  assert.equal(review.pagesClosed(), 1);
  assert.equal(review.window.destroyed, 1);
});

test('every navigation is stopped, whether it is a press, an early press or anything else', async () => {
  const review = openReview();
  review.show();
  assert.equal(review.navigate('https://example.com/'), 1);
  assert.equal(review.navigate(`app://owner-confirm/answer?token=${'d'.repeat(32)}&button=1`), 1);
  assert.equal(await review.settled(), 'open');
  assert.deepEqual(review.events('owner_confirm.navigation_denied'), [{ how: 'navigation' }, { how: 'navigation' }]);
  assert.equal(review.window.destroyed, 0);
  assert.equal(review.navigate(PRESS_CONFIRM), 1);
  assert.equal(await review.settled(), 0);
  assert.equal(review.navigate(PRESS_CONFIRM), 1);
});

test('a press of Use this value before the window is shown or inside the guard answers Not now; Not now counts at once', async () => {
  assert.equal(PRESS_GUARD_MS, 600);
  const unseen = openReview();
  unseen.clock.at += PRESS_GUARD_MS * 10;
  unseen.navigate(PRESS_CONFIRM);
  assert.equal(await unseen.settled(), 0);
  assert.deepEqual(unseen.events('owner_confirm.answered'), [{ how: 'early_press', button: 0 }]);

  const early = openReview();
  early.show();
  early.clock.at += PRESS_GUARD_MS - 1;
  early.navigate(PRESS_CONFIRM);
  assert.equal(await early.settled(), 0);
  assert.deepEqual(early.events('owner_confirm.answered'), [{ how: 'early_press', button: 0 }]);
  assert.equal(early.window.destroyed, 1);

  const patient = openReview();
  patient.show();
  patient.clock.at += PRESS_GUARD_MS;
  patient.navigate(PRESS_CONFIRM);
  assert.equal(await patient.settled(), 1);

  const refused = openReview();
  refused.show();
  refused.navigate(PRESS_NOT_NOW);
  assert.equal(await refused.settled(), 0);
  assert.deepEqual(refused.events('owner_confirm.answered'), [{ how: 'button', button: 0 }]);
});

test('keys inside the guard never reach the page and start the guard again, so a Tab typed as the window appears cannot move focus', async () => {
  const review = openReview();
  assert.equal(review.key({ key: 'Tab' }), 1);
  review.show();
  for (const key of ['Tab', 'Enter', ' ', 'ArrowRight', 'Shift']) assert.equal(review.key({ key }), 1, key);
  review.clock.at += PRESS_GUARD_MS - 1;
  assert.equal(review.key({ key: 'Tab' }), 1);
  review.clock.at += PRESS_GUARD_MS - 1;
  assert.equal(review.key({ key: 'Enter' }), 1);
  assert.equal(await review.settled(), 'open');
  review.clock.at += PRESS_GUARD_MS;
  for (const key of ['Tab', 'Enter', ' ', 'ArrowRight']) assert.equal(review.key({ key }), 0, key);
  assert.equal(review.key({ key: 'Tab', type: 'keyUp' }), 0);
  assert.equal(await review.settled(), 'open');
});

test('a mouse button that goes down before the window is shown or inside the guard answers Not now at once, so a held press or a press dragged off a button cannot confirm later', async () => {
  const unseen = openReview();
  unseen.mouse('mouseDown');
  assert.equal(await unseen.settled(), 0);
  assert.deepEqual(unseen.events('owner_confirm.answered'), [{ how: 'early_press', button: 0 }]);

  const held = openReview();
  held.show();
  held.clock.at += 100;
  held.mouse('mouseDown');
  assert.equal(await held.settled(), 0);
  assert.equal(held.window.destroyed, 1);
  held.clock.at += 650;
  held.navigate(PRESS_CONFIRM);
  held.key({ key: 'Enter' });
  assert.equal(await held.settled(), 0);
  assert.deepEqual(held.events('owner_confirm.answered'), [{ how: 'early_press', button: 0 }]);

  const edge = openReview();
  edge.show();
  edge.clock.at += PRESS_GUARD_MS - 1;
  edge.mouse('mouseDown');
  assert.equal(await edge.settled(), 0);

  const late = openReview();
  late.show();
  late.clock.at += PRESS_GUARD_MS - 200;
  late.mouse('mouseMove');
  late.mouse('mouseUp');
  late.clock.at += 200;
  late.mouse('mouseDown');
  late.navigate(PRESS_CONFIRM);
  assert.equal(await late.settled(), 1);
});

test('a window the owner closed is not destroyed a second time', async () => {
  const review = openReview();
  review.show();
  review.window.closeByOwner();
  assert.equal(await review.settled(), 0);
  assert.equal(review.window.destroyed, 1);
});

test('the review window is a fixed-size modal sheet that starts hidden, in the review session, with no script', () => {
  const parent = { name: 'main window' };
  const reviewSession = { name: 'review session' };
  assert.deepEqual(reviewWindowOptions('Confirm it', parent, reviewSession), {
    parent,
    modal: true,
    width: 560,
    height: 520,
    show: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'Confirm it',
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false, session: reviewSession },
  });
  const alone = reviewWindowOptions('Confirm it', null, reviewSession);
  assert.equal('parent' in alone, false);
  assert.equal('modal' in alone, false);
});

test('each review gets its own 128-bit token', () => {
  const tokens = new Set(Array.from({ length: 200 }, () => newReviewToken()));
  assert.equal(tokens.size, 200);
  for (const token of tokens) assert.match(token, /^[0-9a-f]{32}$/);
});

test('Escape and any typed character answer Not now at any time; a shortcut with a modifier does not', async () => {
  for (const [key, how] of [['Escape', 'escape'], ['c', 'typed'], ['7', 'typed'], ['\u3131', 'typed'], ['/', 'typed']] as const) {
    for (const wait of [0, PRESS_GUARD_MS * 3]) {
      const review = openReview();
      review.show();
      review.clock.at += wait;
      assert.equal(review.key({ key }), 1, key);
      assert.equal(await review.settled(), 0, key);
      assert.deepEqual(review.events('owner_confirm.answered'), [{ how, button: 0 }]);
      assert.equal(review.window.destroyed, 1);
    }
  }
  const review = openReview();
  review.show();
  review.clock.at += PRESS_GUARD_MS;
  assert.equal(review.key({ key: 'c', meta: true }), 0);
  assert.equal(review.key({ key: 'a', control: true }), 0);
  assert.equal(review.key({ key: 'c', type: 'keyUp' }), 0);
  assert.equal(await review.settled(), 'open');
});

test('a closed window, a dead page and a failed load answer Not now', async () => {
  const closed = openReview();
  closed.show();
  closed.window.emit('closed');
  assert.equal(await closed.settled(), 0);
  assert.deepEqual(closed.events('owner_confirm.answered'), [{ how: 'closed', button: 0 }]);

  const gone = openReview();
  gone.window.webContents.emit('render-process-gone');
  assert.equal(await gone.settled(), 0);
  assert.deepEqual(gone.events('owner_confirm.answered'), [{ how: 'page_gone', button: 0 }]);

  const failed = openReview((window) => void (window.load = Promise.reject(new Error('ERR_FAILED'))));
  assert.equal(await failed.settled(), 0);
  assert.deepEqual(failed.events('owner_confirm.load_failed'), [{ message: 'ERR_FAILED' }]);
  assert.deepEqual(failed.events('owner_confirm.answered'), [{ how: 'load_failed', button: 0 }]);
  assert.equal(failed.pagesClosed(), 1);
});

test('a new window from the page is denied and logged', async () => {
  const review = openReview();
  review.show();
  assert.deepEqual(review.window.webContents.openHandler?.(), { action: 'deny' });
  assert.deepEqual(review.events('owner_confirm.navigation_denied'), [{ how: 'window_open' }]);
  assert.equal(await review.settled(), 'open');
});

test('a review page is served only while its review is open, with the policy header and no caching', async () => {
  const pages = reviewPages();
  pages.open(TOKEN, '<p>review</p>');
  const served = pages.response(ownerConfirmReviewUrl(TOKEN));
  assert.equal(served.status, 200);
  assert.equal(await served.text(), '<p>review</p>');
  assert.equal(served.headers.get('content-security-policy'), OWNER_CONFIRM_CSP);
  assert.equal(served.headers.get('cache-control'), 'no-store');
  assert.equal(served.headers.get('content-type'), 'text/html; charset=utf-8');
  for (const url of [ownerConfirmReviewUrl('d'.repeat(32)), `app://owner-confirm/answer/${TOKEN}`, `app://owner-confirm/review/x/${TOKEN}`, 'app://owner-confirm/review/', 'app://owner-confirm/', `app://binnacle/review/${TOKEN}`, `app://owner-confirm/answer?token=${TOKEN}&button=1`]) assert.equal(pages.response(url).status, 404, url);
  pages.close(TOKEN);
  assert.equal(pages.response(ownerConfirmReviewUrl(TOKEN)).status, 404);
});

test('the review session serves only review pages and cancels every download', () => {
  const pages = reviewPages();
  pages.open(TOKEN, '<p>review</p>');
  const logged: Array<[string, unknown]> = [];
  const handlers = new Map<string, (request: { url: string }) => Response>();
  const downloads = new EventEmitter();
  serveReviews({ protocol: { handle: (scheme, handler) => void handlers.set(scheme, handler) }, on: (event, listener) => downloads.on(event, listener) }, pages, (event, data) => void logged.push([event, data]));
  assert.deepEqual([...handlers.keys()], ['app']);
  assert.equal(handlers.get('app')!({ url: ownerConfirmReviewUrl(TOKEN) }).status, 200);
  assert.equal(handlers.get('app')!({ url: 'app://binnacle/index.html' }).status, 404);
  let prevented = 0;
  downloads.emit('will-download', { preventDefault: () => void (prevented += 1) });
  assert.equal(prevented, 1);
  assert.deepEqual(logged, [['owner_confirm.navigation_denied', { how: 'download' }]]);
});

test('the review page runs no script and stays sandboxed and isolated', () => {
  assert.deepEqual(REVIEW_WEB_PREFERENCES, { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false });
});
