import { BrowserWindow, screen } from 'electron';
import { fittedToScreen, type OwnerWindowHandle, type OwnerWindowPage } from './ownerWindow.ts';
import { OWNER_WINDOW_TITLE } from './ownerWindowPage.ts';
import { ownerWindowHandle } from './ownerWindowWiring.ts';

export function openOwnerWindow(parent: BrowserWindow | null, requested: OwnerWindowPage): OwnerWindowHandle {
  const page = fittedToScreen(requested, roomBelowTop(parent));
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

function roomBelowTop(parent: BrowserWindow | null): number {
  if (parent === null) return screen.getPrimaryDisplay().workArea.height;
  const top = parent.getContentBounds().y;
  const workArea = screen.getDisplayMatching(parent.getBounds()).workArea;
  return workArea.y + workArea.height - Math.max(top, workArea.y);
}
