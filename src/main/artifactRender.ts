import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ArtifactPicture } from '../shared/artifacts.ts';
import type { RenderSource, ReadRefusal } from './artifactFile.ts';
import type { Logger } from './log.ts';

export const RENDER_SCHEME = 'binnacle-render';
export const RENDER_PARTITION = 'binnacle-artifact-render';
export const RENDERED_DOCUMENT_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "font-src 'none'",
  "connect-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "media-src 'none'",
  "manifest-src 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  'sandbox',
].join('; ');
export const RENDER_WATCHDOG_MS = 5000;
export const VIEWPORT_HEIGHTS: Readonly<Record<RenderedKind, number>> = { html: 800, svg: 1 };
export const MAX_PICTURE_CSS_WIDTH = 2400;
export const MAX_PICTURE_DEVICE_HEIGHT = 16384;
export const MAX_PICTURE_DEVICE_PIXELS = 32 * 1024 * 1024;
export const MAX_PICTURE_PNG_BYTES = 16 * 1024 * 1024;
export const MIN_DEVICE_SCALE = 1;
export const MAX_DEVICE_SCALE = 2;
export const DNS_PREFETCH_OFF = '--blink-settings=dnsPrefetchingEnabled=false';

export const RENDER_REFUSALS = {
  notRendered: 'Only HTML and SVG files are rendered.',
  replaced: 'A newer render request replaced this one.',
  stopped: 'Rendering stopped because the window closed.',
  tooSlow: `The page took longer than ${RENDER_WATCHDOG_MS / 1000} s to draw, so binnacle stopped it.`,
  empty: 'The page drew nothing.',
  pictureTooLarge: `The picture is larger than ${MAX_PICTURE_PNG_BYTES / (1024 * 1024)} MB.`,
} as const;

export type RenderedKind = 'html' | 'svg';

export interface RenderWindowPreferences {
  javascript: boolean;
  sandbox: boolean;
  contextIsolation: boolean;
  nodeIntegration: boolean;
  webSecurity: boolean;
  webviewTag: boolean;
  devTools: boolean;
  spellcheck: boolean;
  offscreen: boolean;
  backgroundThrottling: boolean;
  navigateOnDragDrop: boolean;
  disableDialogs: boolean;
  autoplayPolicy: 'document-user-activation-required';
  additionalArguments: string[];
}

export interface RenderSetup {
  partition: string;
  preferences: RenderWindowPreferences;
  headers: Readonly<Record<string, string>>;
  filterRequests: boolean;
}
export type RenderRead = () => Promise<RenderSource | ReadRefusal>;

export interface ContentSize {
  width: number;
  height: number;
}

export interface CaptureClip {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RenderSurface {
  load(url: string): Promise<void>;
  contentSize(): Promise<ContentSize>;
  capture(clip: CaptureClip, scale: number): Promise<Buffer>;
  onGone(listener: (reason: string) => void): void;
  destroy(): void;
}

export interface PainterDeps {
  documents: OneTimeDocuments;
  openSurface(layoutWidth: number, viewportHeight: number): RenderSurface;
  deviceScale(): number;
  clearSession(): Promise<void>;
  setTimer(run: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
  now(): number;
  log: Logger;
}

const KINDS_BY_EXTENSION: Readonly<Record<string, RenderedKind>> = { '.html': 'html', '.htm': 'html', '.svg': 'svg' };

export function renderedKindOf(name: string): RenderedKind | null {
  return KINDS_BY_EXTENSION[path.extname(name).toLowerCase()] ?? null;
}

export function renderedDocument(kind: RenderedKind, sourceText: string): Buffer {
  const utf8 = Buffer.from(sourceText, 'utf8');
  return kind === 'html' ? utf8 : Buffer.from(svgWrapperHtml(utf8), 'utf8');
}

export function svgWrapperHtml(svg: Buffer): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0}img{display:block}</style></head><body><img alt="" src="data:image/svg+xml;charset=utf-8;base64,${svg.toString('base64')}"></body></html>`;
}

export function renderedDocumentHeaders(): Record<string, string> {
  return { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': RENDERED_DOCUMENT_CSP, 'x-dns-prefetch-control': 'off', 'cache-control': 'no-store' };
}

export const RENDER_SETUP: RenderSetup = {
  partition: RENDER_PARTITION,
  preferences: {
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
    additionalArguments: [DNS_PREFETCH_OFF],
  },
  headers: renderedDocumentHeaders(),
  filterRequests: true,
};

export function deviceScaleFor(displayScale: number): number {
  if (!Number.isFinite(displayScale)) return MIN_DEVICE_SCALE;
  return Math.min(MAX_DEVICE_SCALE, Math.max(MIN_DEVICE_SCALE, displayScale));
}

export interface PictureClip {
  clip: CaptureClip;
  cut: boolean;
}

export function pictureClip(content: ContentSize, scale: number): PictureClip | null {
  const contentWidth = Math.ceil(content.width);
  const contentHeight = Math.ceil(content.height);
  if (!(contentWidth > 0 && contentHeight > 0)) return null;
  const width = Math.min(contentWidth, MAX_PICTURE_CSS_WIDTH);
  const heightByPixels = Math.floor(MAX_PICTURE_DEVICE_PIXELS / (width * scale * scale));
  const heightByDevice = Math.floor(MAX_PICTURE_DEVICE_HEIGHT / scale);
  const height = Math.min(contentHeight, heightByDevice, heightByPixels);
  return { clip: { x: 0, y: 0, width, height }, cut: width < contentWidth || height < contentHeight };
}

export class OneTimeDocuments {
  #current: { url: string; body: Buffer; allowed: boolean; served: boolean } | null = null;
  readonly #newId: () => string;

  constructor(newId: () => string = randomUUID) {
    this.#newId = newId;
  }

  add(body: Buffer): string {
    const url = `${RENDER_SCHEME}://document/${this.#newId()}`;
    this.#current = { url, body, allowed: false, served: false };
    return url;
  }

  allowsRequest(url: string): boolean {
    const current = this.#current;
    if (current === null || current.url !== url || current.allowed) return false;
    current.allowed = true;
    return true;
  }

  take(url: string): Buffer | null {
    const current = this.#current;
    if (current === null || current.url !== url || current.served) return null;
    current.served = true;
    return current.body;
  }

  forget(): void {
    this.#current = null;
  }
}

interface QueuedPaint {
  read: RenderRead;
  kind: RenderedKind;
  layoutWidth: number;
  settle: (picture: ArtifactPicture) => void;
  stopped: boolean;
}

export class ArtifactPainter {
  readonly #deps: PainterDeps;
  #waiting: QueuedPaint | null = null;
  #running: Promise<void> | null = null;
  #current: QueuedPaint | null = null;
  #stopRunning: ((picture: ArtifactPicture) => void) | null = null;

  constructor(deps: PainterDeps) {
    this.#deps = deps;
  }

  paint(read: RenderRead, kind: RenderedKind, layoutWidth: number): Promise<ArtifactPicture> {
    return new Promise((settle) => {
      this.#waiting?.settle({ kind: 'refused', reason: RENDER_REFUSALS.replaced });
      this.#waiting = { read, kind, layoutWidth, settle, stopped: false };
      this.#runNext();
    });
  }

  stop(): void {
    this.#waiting?.settle({ kind: 'refused', reason: RENDER_REFUSALS.stopped });
    this.#waiting = null;
    if (this.#current !== null) this.#current.stopped = true;
    this.#stopRunning?.({ kind: 'refused', reason: RENDER_REFUSALS.stopped });
  }

  #runNext(): void {
    if (this.#running !== null || this.#waiting === null) return;
    const next = this.#waiting;
    this.#waiting = null;
    this.#current = next;
    this.#running = this.#paintOne(next).finally(() => {
      this.#current = null;
      this.#running = null;
      this.#runNext();
    });
  }

  async #paintOne(job: QueuedPaint): Promise<void> {
    const source = await job.read().catch((error: unknown): ReadRefusal => ({ kind: 'failed', error: messageOf(error) }));
    if (job.stopped) {
      job.settle({ kind: 'refused', reason: RENDER_REFUSALS.stopped });
      return;
    }
    if (source.kind !== 'source') {
      job.settle(source);
      return;
    }
    job.settle(await this.#drawWithWatchdog(renderedDocument(job.kind, source.text), source.stamp, job.layoutWidth, VIEWPORT_HEIGHTS[job.kind]));
  }

  async #drawWithWatchdog(document: Buffer, stamp: string, layoutWidth: number, viewportHeight: number): Promise<ArtifactPicture> {
    const { documents, log } = this.#deps;
    const startedAt = this.#deps.now();
    const url = documents.add(document);
    let surface: RenderSurface | null = null;
    let timer: unknown = null;
    const ended = new Promise<ArtifactPicture>((end) => {
      this.#stopRunning = end;
      timer = this.#deps.setTimer(() => end({ kind: 'refused', reason: RENDER_REFUSALS.tooSlow }), RENDER_WATCHDOG_MS);
    });
    try {
      surface = this.#deps.openSurface(layoutWidth, viewportHeight);
      const opened = surface;
      const gone = new Promise<ArtifactPicture>((end) => opened.onGone((reason) => end({ kind: 'failed', error: `The page's process ended (${reason}).` })));
      const drawn = this.#draw(opened, url, stamp);
      drawn.catch(() => undefined);
      const picture = await Promise.race([drawn, gone, ended]);
      log('artifact_render.done', { outcome: picture.kind, ms: Math.round(this.#deps.now() - startedAt), layoutWidth, ...(picture.kind === 'picture' ? { width: picture.width, height: picture.height, cut: picture.cut } : picture.kind === 'refused' ? { reason: picture.reason } : { error: picture.error }) });
      return picture;
    } catch (error) {
      log('artifact_render.failed', { message: messageOf(error) });
      return { kind: 'failed', error: messageOf(error) };
    } finally {
      this.#deps.clearTimer(timer);
      this.#stopRunning = null;
      surface?.destroy();
      documents.forget();
      await this.#deps.clearSession().catch((error: unknown) => log('artifact_render.clear_failed', { message: messageOf(error) }));
    }
  }

  async #draw(surface: RenderSurface, url: string, stamp: string): Promise<ArtifactPicture> {
    await surface.load(url);
    const scale = deviceScaleFor(this.#deps.deviceScale());
    const clip = pictureClip(await surface.contentSize(), scale);
    if (clip === null) return { kind: 'refused', reason: RENDER_REFUSALS.empty };
    const png = await surface.capture(clip.clip, scale);
    if (png.length > MAX_PICTURE_PNG_BYTES) return { kind: 'refused', reason: RENDER_REFUSALS.pictureTooLarge };
    return { kind: 'picture', dataUrl: `data:image/png;base64,${png.toString('base64')}`, width: clip.clip.width, height: clip.clip.height, cut: clip.cut, stamp };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
