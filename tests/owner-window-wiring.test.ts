import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { BrowserWindow } from 'electron';
import type { KeyHandling, OwnerWindowKey } from '../src/main/ownerWindow.ts';
import { ownerWindowHandle } from '../src/main/ownerWindowWiring.ts';

const PAGE = { html: '<p>a b</p>', width: 520, height: 300 };

class FakeContents extends EventEmitter {
  loaded: string[] = [];
  loadFails = false;
  openHandler: (() => { action: string }) | null = null;
  setWindowOpenHandler(handler: () => { action: string }) {
    this.openHandler = handler;
  }
  loadURL(url: string): Promise<void> {
    this.loaded.push(url);
    return this.loadFails ? Promise.reject(new Error('load failed')) : Promise.resolve();
  }
}

class FakeWindow extends EventEmitter {
  webContents = new FakeContents();
  calls: string[] = [];
  destroyed = false;
  show() {
    this.calls.push('show');
  }
  setContentSize(width: number, height: number) {
    this.calls.push(`size ${width}x${height}`);
  }
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    this.calls.push('destroy');
    this.destroyed = true;
  }
}

function wired() {
  const window = new FakeWindow();
  const handle = ownerWindowHandle(window as unknown as BrowserWindow, PAGE);
  return { window, contents: window.webContents, handle };
}

function inputEvent() {
  const event = { prevented: 0, preventDefault: () => void event.prevented++ };
  return event;
}

test('a key going down reaches the listener with its modifiers, is prevented only when the listener swallows it, and a key going up is not reported', () => {
  const { contents, handle } = wired();
  const seen: OwnerWindowKey[] = [];
  let answer: KeyHandling = 'swallow';
  handle.onKeyDown((key) => {
    seen.push(key);
    return answer;
  });
  const swallowed = inputEvent();
  contents.emit('before-input-event', swallowed, { type: 'keyDown', key: 'Tab', code: 'Tab', control: false, meta: true, alt: false });
  assert.equal(swallowed.prevented, 1);
  answer = 'pass';
  const passed = inputEvent();
  contents.emit('before-input-event', passed, { type: 'keyDown', key: 'Enter', code: 'Enter', control: true, meta: false, alt: true });
  assert.equal(passed.prevented, 0);
  const keyUp = inputEvent();
  contents.emit('before-input-event', keyUp, { type: 'keyUp', key: 'Enter', control: false, meta: false, alt: false });
  assert.equal(keyUp.prevented, 0);
  assert.deepEqual(seen, [
    { key: 'Tab', code: 'Tab', control: false, meta: true, alt: false },
    { key: 'Enter', code: 'Enter', control: true, meta: false, alt: true },
  ]);
});

test('a mouse button, a touch, a tap or a pointer going down is a press; a release, a move and a wheel are not', () => {
  const { contents, handle } = wired();
  let presses = 0;
  handle.onPress(() => presses++);
  for (const type of ['mouseDown', 'touchStart', 'gestureTapDown', 'pointerDown']) contents.emit('input-event', {}, { type });
  assert.equal(presses, 4);
  for (const type of ['mouseUp', 'mouseMove', 'mouseWheel', 'touchEnd', 'gestureScrollBegin', 'rawKeyDown', 'char']) contents.emit('input-event', {}, { type });
  assert.equal(presses, 4);
});

test('the window is shown and sized when it is ready, and only then are the shown listeners told; focus is passed on each time', () => {
  const { window, handle } = wired();
  const events: string[] = [];
  handle.onShown(() => events.push(`shown after ${window.calls.join(', ')}`));
  handle.onFocus(() => events.push('focus'));
  assert.deepEqual(events, []);
  window.emit('ready-to-show');
  window.emit('ready-to-show');
  window.emit('focus');
  window.emit('focus');
  assert.deepEqual(events, ['shown after show, size 520x300', 'focus', 'focus']);
});

test('every navigation is prevented and its URL handed to the listener, and the page may open no window', () => {
  const { contents, handle } = wired();
  const urls: string[] = [];
  handle.onNavigate((url) => urls.push(url));
  const event = Object.assign(inputEvent(), { url: 'app://binnacle/owner-window-answer/t?answer=1' });
  contents.emit('will-navigate', event);
  assert.equal(event.prevented, 1);
  assert.deepEqual(urls, [event.url]);
  assert.deepEqual(contents.openHandler?.(), { action: 'deny' });
});

test('a closed window, a failed load and a dead renderer are each reported as gone; the page loads as a data URL and a rejected load destroys the window', async () => {
  const { window, contents, handle } = wired();
  const reasons: string[] = [];
  handle.onGone((reason) => reasons.push(reason));
  window.emit('closed');
  contents.emit('did-fail-load');
  contents.emit('render-process-gone');
  assert.deepEqual(reasons, ['closed', 'load_failed', 'renderer_gone']);
  handle.load();
  assert.deepEqual(contents.loaded, [`data:text/html;charset=utf-8,${encodeURIComponent(PAGE.html)}`]);
  handle.close();
  handle.close();
  assert.deepEqual(window.calls, ['destroy']);

  const failing = wired();
  failing.contents.loadFails = true;
  failing.handle.load();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(failing.window.calls, ['destroy']);
});
