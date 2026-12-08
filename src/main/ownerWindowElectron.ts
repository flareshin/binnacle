import { BrowserWindow } from 'electron';
import type { OwnerWindowHandle, OwnerWindowPage } from './ownerWindow.ts';
import { OWNER_WINDOW_TITLE } from './ownerWindowPage.ts';
import { ownerWindowHandle } from './ownerWindowWiring.ts';

export function openOwnerWindow(parent: BrowserWindow | null, page: OwnerWindowPage): OwnerWindowHandle {
  const window = new BrowserWindow({
    ...(parent ? { parent, modal: true } : {}),
    width: page.width,
    height: page.height,
    useContentSize: true,
    title: OWNER_WINDOW_TITLE,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
  });
  return ownerWindowHandle(window, page);
}
