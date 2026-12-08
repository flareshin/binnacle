import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isAppFrame } from '../src/main/appFrame.ts';
import {
  ArtifactPainter,
  deviceScaleFor,
  MAX_PICTURE_CSS_WIDTH,
  MAX_PICTURE_DEVICE_HEIGHT,
  MAX_PICTURE_DEVICE_PIXELS,
  MAX_PICTURE_PNG_BYTES,
  OneTimeDocuments,
  pictureClip,
  RENDER_REFUSALS,
  RENDER_WATCHDOG_MS,
  RENDERED_DOCUMENT_CSP,
  RENDER_SETUP,
  renderedDocument,
  VIEWPORT_HEIGHTS,
  renderedDocumentHeaders,
  renderedKindOf,
  svgWrapperHtml,
  type CaptureClip,
  type ContentSize,
  type PainterDeps,
  type RenderSurface,
} from '../src/main/artifactRender.ts';
import type { ArtifactPicture } from '../src/shared/artifacts.ts';

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

test('the rendered document carries a policy that allows inline styles and data images only, with no script, connection, frame, form or base', () => {
  assert.equal(
    RENDERED_DOCUMENT_CSP,
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; media-src 'none'; manifest-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; sandbox",
  );
  assert.deepEqual(renderedDocumentHeaders(), { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': RENDERED_DOCUMENT_CSP, 'x-dns-prefetch-control': 'off', 'cache-control': 'no-store' });
});

test('HTML is served as the text the Source view shows, encoded as UTF-8 and otherwise unchanged; SVG only ever as a base64 image inside a fixed wrapper', () => {
  const html = '<!doctype html><script>alert(1)</script><p>승인 \ufffd</p>';
  assert.deepEqual(renderedDocument('html', html), Buffer.from(html, 'utf8'));
  const svgText = `<svg xmlns="http://www.w3.org/2000/svg"><text>"quoted" ' </img> ]]> <script>x</script></text></svg>`;
  const svg = Buffer.from(svgText, 'utf8');
  const wrapped = renderedDocument('svg', svgText).toString('utf8');
  const match = /^<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body\{margin:0\}img\{display:block\}<\/style><\/head><body><img alt="" src="data:image\/svg\+xml;charset=utf-8;base64,([A-Za-z0-9+/=]*)"><\/body><\/html>$/.exec(wrapped);
  assert.ok(match, wrapped);
  assert.deepEqual(Buffer.from(match[1]!, 'base64'), svg);
  assert.equal(svgWrapperHtml(svg), wrapped);
  assert.doesNotMatch(wrapped, /<\/img>|<script|]]>|"quoted"/);
});

test('only .html, .htm and .svg in any letter case are rendered', () => {
  assert.equal(renderedKindOf('docs/a.html'), 'html');
  assert.equal(renderedKindOf('docs/a.HTM'), 'html');
  assert.equal(renderedKindOf('a.Svg'), 'svg');
  assert.equal(renderedKindOf('a.md'), null);
  assert.equal(renderedKindOf('a.html.txt'), null);
  assert.equal(renderedKindOf('html'), null);
});

test('the picture is the whole page up to the width, height and pixel caps, which count device pixels, and says when it was cut', () => {
  assert.deepEqual(pictureClip({ width: 300, height: 2000 }, 2), { clip: { x: 0, y: 0, width: 300, height: 2000 }, cut: false });
  assert.deepEqual(pictureClip({ width: 300.4, height: 99.2 }, 1), { clip: { x: 0, y: 0, width: 301, height: 100 }, cut: false });
  assert.deepEqual(pictureClip({ width: 300, height: 20000 }, 2), { clip: { x: 0, y: 0, width: 300, height: MAX_PICTURE_DEVICE_HEIGHT / 2 }, cut: true });
  assert.deepEqual(pictureClip({ width: 300, height: 20000 }, 1), { clip: { x: 0, y: 0, width: 300, height: MAX_PICTURE_DEVICE_HEIGHT }, cut: true });
  assert.deepEqual(pictureClip({ width: 9000, height: 100 }, 2), { clip: { x: 0, y: 0, width: MAX_PICTURE_CSS_WIDTH, height: 100 }, cut: true });
  const wide = pictureClip({ width: 2400, height: 8000 }, 2);
  assert.ok(wide);
  assert.ok(wide.clip.width * 2 * wide.clip.height * 2 <= MAX_PICTURE_DEVICE_PIXELS);
  assert.ok(wide.clip.height * 2 <= MAX_PICTURE_DEVICE_HEIGHT);
  assert.equal(wide.clip.height, Math.floor(MAX_PICTURE_DEVICE_PIXELS / (2400 * 4)));
  assert.equal(wide.cut, true);
  assert.equal(pictureClip({ width: 0, height: 100 }, 2), null);
  assert.equal(pictureClip({ width: 100, height: Number.NaN }, 2), null);
});

test('the device scale follows the display between 1 and 2', () => {
  assert.equal(deviceScaleFor(2), 2);
  assert.equal(deviceScaleFor(1), 1);
  assert.equal(deviceScaleFor(3), 2);
  assert.equal(deviceScaleFor(0.5), 1);
  assert.equal(deviceScaleFor(Number.NaN), 1);
  assert.equal(deviceScaleFor(1.5), 1.5);
});

test('a document URL is allowed through the request filter once and served once; any other URL, a repeat and a forgotten document are refused', () => {
  let next = 0;
  const documents = new OneTimeDocuments(() => `id${(next += 1)}`);
  assert.equal(documents.allowsRequest('binnacle-render://document/id1'), false);
  const url = documents.add(Buffer.from('<p>one</p>'));
  assert.equal(url, 'binnacle-render://document/id1');
  assert.equal(documents.allowsRequest('http://127.0.0.1/x'), false);
  assert.equal(documents.allowsRequest(`${url}?again`), false);
  assert.equal(documents.allowsRequest(url), true);
  assert.equal(documents.allowsRequest(url), false);
  assert.equal(documents.take('binnacle-render://document/id2'), null);
  assert.equal(documents.take(url)?.toString(), '<p>one</p>');
  assert.equal(documents.take(url), null);
  const second = documents.add(Buffer.from('<p>two</p>'));
  assert.equal(documents.allowsRequest(url), false);
  assert.equal(documents.take(url), null);
  documents.forget();
  assert.equal(documents.allowsRequest(second), false);
  assert.equal(documents.take(second), null);
});

test('the hidden render window never counts as the app frame', () => {
  assert.equal(isAppFrame({ senderFrame: { url: 'binnacle-render://document/0b5e' } }), false);
});

interface FakeSurface extends RenderSurface {
  width: number;
  viewportHeight: number;
  loaded: string[];
  destroyed: boolean;
  captured: Array<{ clip: CaptureClip; scale: number }>;
  gone(reason: string): void;
}

type Step<T> = () => Promise<T>;

function fakePainter(options: { size?: ContentSize; png?: Buffer; load?: Step<void>; capture?: Step<Buffer>; scale?: number } = {}) {
  const surfaces: FakeSurface[] = [];
  const timers: Array<{ run: () => void; delayMs: number; cleared: boolean }> = [];
  const events: string[] = [];
  const documents = new OneTimeDocuments();
  let cleared = 0;
  const deps: PainterDeps = {
    documents,
    openSurface: (width, viewportHeight) => {
      let goneListener: (reason: string) => void = () => undefined;
      const surface: FakeSurface = {
        width,
        viewportHeight,
        loaded: [],
        destroyed: false,
        captured: [],
        load: async (url) => {
          surface.loaded.push(url);
          events.push(`load ${width}`);
          await options.load?.();
        },
        contentSize: async () => options.size ?? { width, height: 500 },
        capture: async (clip, scale) => {
          surface.captured.push({ clip, scale });
          return options.capture ? options.capture() : (options.png ?? PNG_BYTES);
        },
        onGone: (listener) => {
          goneListener = listener;
        },
        destroy: () => {
          surface.destroyed = true;
          events.push(`destroy ${width}`);
        },
        gone: (reason) => goneListener(reason),
      };
      surfaces.push(surface);
      return surface;
    },
    deviceScale: () => options.scale ?? 2,
    clearSession: async () => {
      cleared += 1;
    },
    setTimer: (run, delayMs) => {
      const timer = { run, delayMs, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      if (handle) (handle as { cleared: boolean }).cleared = true;
    },
    now: () => 0,
    log: () => undefined,
  };
  return { painter: new ArtifactPainter(deps), surfaces, timers, events, documents, cleared: () => cleared };
}

const STAMP = '42:13:1765190000000:1765190000000';
const source = (text = '<p>report</p>') => async () => ({ kind: 'source' as const, text, stamp: STAMP });

function never<T>(): Promise<T> {
  return new Promise(() => undefined);
}

async function settled(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
}

test('a render loads the one-time document at the asked width, captures the page at the display scale and returns the PNG as a data URL with its CSS size', async () => {
  const fake = fakePainter({ size: { width: 320, height: 1200 } });
  const picture = await fake.painter.paint(source(), 'html', 320);
  assert.deepEqual(picture, { kind: 'picture', dataUrl: `data:image/png;base64,${PNG_BYTES.toString('base64')}`, width: 320, height: 1200, cut: false, stamp: STAMP });
  const [surface] = fake.surfaces;
  assert.ok(surface);
  assert.equal(surface.width, 320);
  assert.equal(surface.viewportHeight, VIEWPORT_HEIGHTS.html);
  assert.match(surface.loaded[0] ?? '', /^binnacle-render:\/\/document\/[0-9a-f-]{36}$/);
  assert.deepEqual(surface.captured, [{ clip: { x: 0, y: 0, width: 320, height: 1200 }, scale: 2 }]);
  assert.equal(surface.destroyed, true);
  assert.equal(fake.cleared(), 1);
  assert.equal(fake.documents.allowsRequest(surface.loaded[0]!), false);
  assert.equal(fake.timers[0]?.delayMs, RENDER_WATCHDOG_MS);
  assert.equal(fake.timers[0]?.cleared, true);
});

test('HTML gets an 800 px viewport, so pages sized by viewport units keep their height; the SVG wrapper starts at 1 px, so the picture is the image\'s own height', async () => {
  assert.deepEqual(VIEWPORT_HEIGHTS, { html: 800, svg: 1 });
  const fake = fakePainter();
  await fake.painter.paint(source(), 'svg', 300);
  assert.equal(fake.surfaces[0]?.viewportHeight, 1);
});

test('a page that does not finish within the watchdog is refused, its window destroyed and the session cleared, and the next render runs', async () => {
  let hang = true;
  const fake = fakePainter({ capture: () => (hang ? never() : Promise.resolve(PNG_BYTES)) });
  const first = fake.painter.paint(source(), 'html', 300);
  await settled();
  assert.equal(fake.surfaces[0]?.destroyed, false);
  fake.timers[0]!.run();
  assert.deepEqual(await first, { kind: 'refused', reason: RENDER_REFUSALS.tooSlow });
  assert.equal(fake.surfaces[0]?.destroyed, true);
  assert.equal(fake.cleared(), 1);
  hang = false;
  assert.equal((await fake.painter.paint(source(), 'html', 300)).kind, 'picture');
});

test('a load that hangs is covered by the same watchdog', async () => {
  const fake = fakePainter({ load: never });
  const render = fake.painter.paint(source(), 'html', 300);
  await settled();
  fake.timers[0]!.run();
  assert.deepEqual(await render, { kind: 'refused', reason: RENDER_REFUSALS.tooSlow });
  assert.equal(fake.surfaces[0]?.destroyed, true);
});

test('a page whose process ends or stops answering fails with the reason, and its window is destroyed', async () => {
  const fake = fakePainter({ load: never });
  const render = fake.painter.paint(source(), 'html', 300);
  await settled();
  fake.surfaces[0]!.gone('crashed');
  assert.deepEqual(await render, { kind: 'failed', error: "The page's process ended (crashed)." });
  assert.equal(fake.surfaces[0]?.destroyed, true);
});

test('a load or capture that throws fails the render and still destroys the window', async () => {
  const fake = fakePainter({ capture: () => Promise.reject(new Error('UnknownVizError')) });
  assert.deepEqual(await fake.painter.paint(source(), 'html', 300), { kind: 'failed', error: 'UnknownVizError' });
  assert.equal(fake.surfaces[0]?.destroyed, true);
  assert.equal(fake.cleared(), 1);
});

test('a picture over the PNG cap, and a page that drew nothing, are refused', async () => {
  const big = fakePainter({ png: Buffer.alloc(MAX_PICTURE_PNG_BYTES + 1) });
  assert.deepEqual(await big.painter.paint(source(), 'html', 300), { kind: 'refused', reason: RENDER_REFUSALS.pictureTooLarge });
  const empty = fakePainter({ size: { width: 0, height: 0 } });
  assert.deepEqual(await empty.painter.paint(source(), 'html', 300), { kind: 'refused', reason: RENDER_REFUSALS.empty });
  assert.equal(empty.surfaces[0]?.captured.length, 0);
});

test('a tall page is cut at the device height cap and marked cut', async () => {
  const fake = fakePainter({ size: { width: 300, height: 30000 } });
  const picture = await fake.painter.paint(source(), 'html', 300);
  assert.equal(picture.kind === 'picture' && picture.height, MAX_PICTURE_DEVICE_HEIGHT / 2);
  assert.equal(picture.kind === 'picture' && picture.cut, true);
});

test('a refused or failed read is returned as it is and opens no window', async () => {
  const fake = fakePainter();
  const refusal = { kind: 'refused' as const, reason: 'The file is larger than 4 MB; binnacle renders HTML and SVG files up to 4 MB.' };
  assert.deepEqual(await fake.painter.paint(async () => refusal, 'html', 300), refusal);
  assert.deepEqual(await fake.painter.paint(() => Promise.reject(new Error('EIO')), 'svg', 300), { kind: 'failed', error: 'EIO' });
  assert.equal(fake.surfaces.length, 0);
});

test('renders run one at a time; a newer request replaces the one waiting, never the one running', async () => {
  let release: () => void = () => undefined;
  const fake = fakePainter({ load: () => new Promise<void>((resolve) => (release = resolve)) });
  const running = fake.painter.paint(source(), 'html', 300);
  await settled();
  const replaced = fake.painter.paint(source(), 'html', 301);
  const latest = fake.painter.paint(source(), 'html', 302);
  assert.deepEqual(await replaced, { kind: 'refused', reason: RENDER_REFUSALS.replaced });
  assert.equal(fake.surfaces.length, 1);
  release();
  assert.equal((await running).kind, 'picture');
  await settled();
  release();
  assert.equal((await latest).kind, 'picture');
  assert.deepEqual(fake.events, ['load 300', 'destroy 300', 'load 302', 'destroy 302']);
});

test('stop ends the running render, refuses the waiting one and destroys the window, so the app can quit', async () => {
  const fake = fakePainter({ load: never });
  const running = fake.painter.paint(source(), 'html', 300);
  await settled();
  const waiting = fake.painter.paint(source(), 'html', 300);
  fake.painter.stop();
  const stopped: ArtifactPicture = { kind: 'refused', reason: RENDER_REFUSALS.stopped };
  assert.deepEqual(await running, stopped);
  assert.deepEqual(await waiting, stopped);
  assert.equal(fake.surfaces[0]?.destroyed, true);
  assert.equal(fake.surfaces.length, 1);
});

test('the hidden window is built from one pinned set of options: scripts, devtools, node and webviews off, sandboxed, isolated, DNS prefetching off, every request filtered, the policy header sent', () => {
  assert.deepEqual(RENDER_SETUP, {
    partition: 'binnacle-artifact-render',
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
      additionalArguments: ['--blink-settings=dnsPrefetchingEnabled=false'],
    },
    headers: renderedDocumentHeaders(),
    filterRequests: true,
  });
  assert.doesNotMatch(RENDER_SETUP.partition, /^persist:/);
});

test('the Electron adapter takes its window options, headers and filter from the pinned setup only', () => {
  const adapter = readFileSync(new URL('../src/main/artifactRenderElectron.ts', import.meta.url), 'utf8');
  assert.match(adapter, /return artifactPainterWith\(RENDER_SETUP, options\);/);
  assert.match(adapter, /webPreferences: \{ \.\.\.setup\.preferences, additionalArguments: \[\.\.\.setup\.preferences\.additionalArguments\], session: isolated \},/);
  assert.match(adapter, /new Response\(new Uint8Array\(body\), \{ headers: \{ \.\.\.setup\.headers \} \}\)/);
  assert.match(adapter, /const allowed = documents\.allowsRequest\(details\.url\) \|\| !setup\.filterRequests;/);
  assert.doesNotMatch(adapter, /javascript:|sandbox:|content-security-policy/);
});

test('stop while the file is still being read ends that render without opening a window', async () => {
  let finishRead: () => void = () => undefined;
  const fake = fakePainter();
  const render = fake.painter.paint(() => new Promise((resolve) => (finishRead = () => resolve({ kind: 'source', text: '<p>x</p>', stamp: STAMP }))), 'html', 300);
  await settled();
  fake.painter.stop();
  finishRead();
  assert.deepEqual(await render, { kind: 'refused', reason: RENDER_REFUSALS.stopped });
  assert.equal(fake.surfaces.length, 0);
});

test('the render measurements were taken on Electron 45.6.1; a different Electron must be measured again before this test changes', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { devDependencies: Record<string, string> };
  const installed = JSON.parse(readFileSync(new URL('../node_modules/electron/package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(manifest.devDependencies.electron, '45.6.1');
  assert.equal(installed.version, '45.6.1');
});
