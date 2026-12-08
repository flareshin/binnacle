import { BrowserWindow, session as electronSession, type Session } from 'electron';
import { ArtifactPainter, OneTimeDocuments, RENDER_PARTITION, RENDER_SCHEME, renderedDocumentHeaders, type CaptureClip, type ContentSize, type RenderSurface } from './artifactRender.ts';
import type { Logger } from './log.ts';
import { denyEveryPermission } from './permissions.ts';

const CDP_VERSION = '1.3';
const NOT_FOUND = 404;

interface LayoutMetrics {
  cssContentSize: ContentSize;
}

interface Screenshot {
  data: string;
}

export interface ElectronPainterOptions {
  deviceScale(): number;
  log: Logger;
}

export function electronArtifactPainter({ deviceScale, log }: ElectronPainterOptions): ArtifactPainter {
  const documents = new OneTimeDocuments();
  let renderSession: Session | null = null;
  const sessionForRender = (): Session => {
    renderSession ??= isolatedRenderSession(documents, log);
    return renderSession;
  };
  return new ArtifactPainter({
    documents,
    openSurface: (layoutWidth, viewportHeight) => openRenderSurface(sessionForRender(), layoutWidth, viewportHeight, log),
    deviceScale,
    clearSession: async () => {
      if (renderSession === null) return;
      await renderSession.clearStorageData();
      await renderSession.clearCache();
    },
    setTimer: (run, delayMs) => setTimeout(run, delayMs),
    clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
    now: () => performance.now(),
    log,
  });
}

function isolatedRenderSession(documents: OneTimeDocuments, log: Logger): Session {
  const isolated = electronSession.fromPartition(RENDER_PARTITION, { cache: false });
  denyEveryPermission(isolated, log);
  isolated.setSpellCheckerEnabled(false);
  isolated.webRequest.onBeforeRequest((details, answer) => {
    const allowed = documents.allowsRequest(details.url);
    if (!allowed) log('artifact_render.request_cancelled', { resourceType: details.resourceType });
    answer({ cancel: !allowed });
  });
  isolated.protocol.handle(RENDER_SCHEME, (request) => {
    const body = documents.take(request.url);
    return body === null ? new Response(null, { status: NOT_FOUND }) : new Response(new Uint8Array(body), { headers: renderedDocumentHeaders() });
  });
  isolated.on('will-download', (event, item) => {
    event.preventDefault();
    item.cancel();
    log('artifact_render.download_cancelled');
  });
  return isolated;
}

function openRenderSurface(isolated: Session, layoutWidth: number, viewportHeight: number, log: Logger): RenderSurface {
  const window = new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    width: layoutWidth,
    height: viewportHeight,
    useContentSize: true,
    webPreferences: {
      session: isolated,
      javascript: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
      spellcheck: false,
      offscreen: true,
      backgroundThrottling: false,
      navigateOnDragDrop: false,
      disableDialogs: true,
      autoplayPolicy: 'document-user-activation-required',
    },
  });
  const contents = window.webContents;
  contents.setAudioMuted(true);
  contents.setWindowOpenHandler(() => {
    log('artifact_render.open_denied');
    return { action: 'deny' };
  });
  for (const navigation of ['will-navigate', 'will-frame-navigate', 'will-redirect'] as const) {
    contents.on(navigation as 'will-navigate', (event) => {
      event.preventDefault();
      log('artifact_render.navigation_denied', { kind: navigation });
    });
  }
  const send = <T>(method: string, params?: object): Promise<T> => contents.debugger.sendCommand(method, params) as Promise<T>;
  return {
    load: async (url) => {
      await contents.loadURL(url);
      contents.debugger.attach(CDP_VERSION);
    },
    contentSize: async () => (await send<LayoutMetrics>('Page.getLayoutMetrics')).cssContentSize,
    capture: async (clip: CaptureClip, scale: number) => {
      const shot = await send<Screenshot>('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...clip, scale } });
      return Buffer.from(shot.data, 'base64');
    },
    onGone: (listener) => {
      contents.on('render-process-gone', (_event, details) => listener(details.reason));
      contents.on('unresponsive', () => listener('unresponsive'));
    },
    destroy: () => {
      if (!window.isDestroyed()) window.destroy();
    },
  };
}
