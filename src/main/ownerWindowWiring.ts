import type { BrowserWindow } from 'electron';
import type { OwnerWindowHandle, OwnerWindowPage } from './ownerWindow.ts';

const PRESS_INPUT_TYPES: ReadonlySet<string> = new Set(['mouseDown', 'touchStart', 'gestureTapDown', 'pointerDown']);

export function ownerWindowHandle(window: BrowserWindow, page: OwnerWindowPage): OwnerWindowHandle {
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const shownListeners: Array<() => void> = [];
  window.once('ready-to-show', () => {
    window.show();
    window.setContentSize(page.width, page.height);
    for (const listener of shownListeners) listener();
  });
  return {
    onNavigate: (listener) =>
      contents.on('will-navigate', (event) => {
        event.preventDefault();
        listener(event.url);
      }),
    onKeyDown: (listener) =>
      contents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return;
        if (listener({ key: input.key, code: input.code, control: input.control, meta: input.meta, alt: input.alt }) === 'swallow') event.preventDefault();
      }),
    onPress: (listener) =>
      contents.on('input-event', (_event, input) => {
        if (PRESS_INPUT_TYPES.has(input.type)) listener();
      }),
    onShown: (listener) => void shownListeners.push(listener),
    onFocus: (listener) => void window.on('focus', listener),
    onGone: (listener) => {
      window.on('closed', () => listener('closed'));
      contents.on('did-fail-load', () => listener('load_failed'));
      contents.on('render-process-gone', () => listener('renderer_gone'));
    },
    load: () => {
      contents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page.html)}`).catch(() => window.destroy());
    },
    close: () => {
      if (!window.isDestroyed()) window.destroy();
    },
  };
}
