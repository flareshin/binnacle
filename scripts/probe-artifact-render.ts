import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BrowserWindow, nativeImage, session } from 'electron';
import { CANARY_BOX, CANARY_COLOR, CANARY_PIXEL, hostileArtifactHtml, hostileArtifactSvg, plainArtifactHtml } from '../src/main/smokeArtifactFixtures.ts';
import { RENDER_PARTITION, RENDER_REFUSALS, RENDER_SCHEME, type ArtifactPainter, type RenderedKind } from '../src/main/artifactRender.ts';
import { electronArtifactPainter } from '../src/main/artifactRenderElectron.ts';
import type { ArtifactPicture } from '../src/shared/artifacts.ts';

const LAYOUT_WIDTH = 480;
const CONTROL_SETTLE_MS = 3000;
const PICTURES_DIR = process.env.PROBE_PICTURES_DIR;
const NET_LOG = path.join(os.tmpdir(), `binnacle-render-probe-${process.pid}.json`);

interface Canary {
  origin: string;
  requests: string[];
  connections: () => number;
  close: () => void;
}

app.on('window-all-closed', () => undefined);
void app.whenReady().then(main);

type Logged = Array<{ event: string; fields?: Record<string, unknown> }>;

const unhandled: string[] = [];
process.on('unhandledRejection', (reason) => unhandled.push(String(reason)));

async function main(): Promise<void> {
  const facts: Record<string, { held: boolean }> = {};
  let failed = false;
  try {
    const logged: Logged = [];
    const painter = electronArtifactPainter({ deviceScale: () => 2, log: (event, fields) => logged.push({ event, ...(fields ? { fields } : {}) }) });
    facts.control = await positiveControl();
    facts.adapter = await throughAdapter(painter, logged);
    facts.viewport = await viewportPages(painter);
    facts.externalProtocols = await externalProtocols(painter, logged);
    facts.watchdog = await stalledPage(painter);
    facts.filterAlone = await filterAlone(painter, logged);
    failed = Object.values(facts).some((section) => !section.held);
  } catch (error) {
    console.log(error instanceof Error ? error.stack : String(error));
    failed = true;
  }
  console.log(JSON.stringify({ ...facts, unhandledRejections: unhandled }, null, 1));
  failed ||= unhandled.length > 0;
  console.log(failed ? 'PROBE FAILED' : 'PROBE HELD');
  app.exit(failed ? 1 : 0);
}

async function positiveControl() {
  const canary = await startCanary();
  const ses = session.fromPartition(`probe-control-${process.pid}`, { cache: false });
  const window = new BrowserWindow({ show: false, width: LAYOUT_WIDTH, height: 600, webPreferences: { session: ses, sandbox: true, offscreen: true } });
  const opened: string[] = [];
  window.webContents.setWindowOpenHandler(({ url }) => {
    opened.push(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  await window.loadURL(`data:text/html;base64,${Buffer.from(hostileArtifactHtml(canary.origin)).toString('base64')}`).catch(() => undefined);
  await sleep(CONTROL_SETTLE_MS);
  const canaryColor = await window.webContents.executeJavaScript(`getComputedStyle(document.getElementById('canary')).backgroundColor`).catch((error: unknown) => `unread: ${String(error)}`);
  window.destroy();
  canary.close();
  const requests = canary.requests.length;
  return { requests, connections: canary.connections(), paths: [...new Set(canary.requests)].sort(), canaryColor, opened, held: requests > 0 && canaryColor !== CANARY_COLOR };
}

async function throughAdapter(painter: ArtifactPainter, logged: Logged) {
  const canary = await startCanary();
  const created: string[] = [];
  app.on('web-contents-created', (_event, contents) => created.push(contents.getType()));
  rmSync(NET_LOG, { force: true });
  const renderSession = session.fromPartition(RENDER_PARTITION, { cache: false });
  await renderSession.netLog.startLogging(NET_LOG, { captureMode: 'everything' });
  const plan: Array<[string, RenderedKind, string]> = [
    ['hostile html', 'html', hostileArtifactHtml(canary.origin)],
    ['plain html after hostile', 'html', plainArtifactHtml()],
    ['hostile svg', 'svg', hostileArtifactSvg(canary.origin)],
    ['plain html after hostile svg', 'html', plainArtifactHtml()],
    ['hostile html again', 'html', hostileArtifactHtml(canary.origin)],
  ];
  const windowsBefore = BrowserWindow.getAllWindows().length;
  const renders = [];
  for (const [name, kind, source] of plan) {
    const picture = await painter.paint(async () => ({ kind: 'source', bytes: Buffer.from(source) }), kind, LAYOUT_WIDTH);
    savePicture(name, picture);
    renders.push({ name, ...pictureFacts(picture), windowsAfter: BrowserWindow.getAllWindows().length });
  }
  await sleep(CONTROL_SETTLE_MS);
  await renderSession.netLog.stopLogging();
  canary.close();
  const netLog = readFileSync(NET_LOG, 'utf8');
  rmSync(NET_LOG, { force: true });
  const hostnamesInNetLog = (netLog.match(/[a-z-]+\.canary\.invalid/g) ?? []).length;
  const contentsTypes = [...new Set(created)];
  const held =
    canary.requests.length === 0 &&
    canary.connections() === 0 &&
    hostnamesInNetLog === 0 &&
    renders.every((render) => render.kind === 'picture' && render.canaryPixel === CANARY_PIXEL) &&
    renders.every((render) => render.windowsAfter === windowsBefore) &&
    created.length === plan.length;
  return {
    canaryRequests: canary.requests,
    canaryConnections: canary.connections(),
    hostnamesInNetLog,
    renders,
    webContentsCreated: created.length,
    contentsTypes,
    windowsBefore,
    cancelled: logged.filter((entry) => entry.event === 'artifact_render.request_cancelled').length,
    navigationDenied: logged.filter((entry) => entry.event === 'artifact_render.navigation_denied').length,
    openDenied: logged.filter((entry) => entry.event === 'artifact_render.open_denied').length,
    held,
  };
}

const VIEWPORT_PAGES: Array<[string, RenderedKind, string]> = [
  ['app shell at 100vh', 'html', `<!DOCTYPE html><body style="margin:0"><div style="height:100vh;overflow:auto;font:14px sans-serif">${'<p>A line of the report inside a scrolling shell.</p>'.repeat(40)}</div></body>`],
  ['slides at 100vh', 'html', `<!DOCTYPE html><style>body{margin:0;font:14px sans-serif}section{height:100vh;border-bottom:2px solid #888;padding:8px}</style>${'<section><h2>Slide</h2><p>Text on the slide.</p></section>'.repeat(3)}`],
  ['inline chart at 40vh', 'html', `<!DOCTYPE html><body style="margin:0;font:14px sans-serif"><h1>Chart</h1><svg style="width:100%;height:40vh" viewBox="0 0 100 50"><rect width="100" height="50" fill="#3b6fd4"/></svg><p>After the chart.</p></body>`],
  ['min-height 100vh', 'html', `<!DOCTYPE html><body style="margin:0;min-height:100vh;font:14px sans-serif"><h1>Short page</h1><p>One paragraph.</p></body>`],
  ['svg with only a viewBox', 'svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#c2415a"/></svg>`],
];

async function viewportPages(painter: ArtifactPainter) {
  const pages = [];
  for (const [name, kind, source] of VIEWPORT_PAGES) {
    const picture = await painter.paint(async () => ({ kind: 'source', bytes: Buffer.from(source) }), kind, LAYOUT_WIDTH);
    savePicture(name, picture);
    pages.push({ name, ...(picture.kind === 'picture' ? { css: [picture.width, picture.height], cut: picture.cut } : { kind: picture.kind }) });
  }
  return { pages, held: pages.every((page) => 'css' in page && (page.css?.[1] ?? 0) >= 40) };
}

const EXTERNAL_SCHEME = 'x-binnacle-probe';

function externalProtocolHtml(): string {
  return `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=${EXTERNAL_SCHEME}:refresh"></head><body><iframe src="${EXTERNAL_SCHEME}:iframe"></iframe><iframe src="mailto:probe@example.invalid"></iframe><object data="${EXTERNAL_SCHEME}:object"></object><img src="${EXTERNAL_SCHEME}:img"><a href="${EXTERNAL_SCHEME}:link">link</a><script>location.href='${EXTERNAL_SCHEME}:script'</script></body></html>`;
}

async function externalProtocols(painter: ArtifactPainter, logged: Logged) {
  const asked: string[] = [];
  const ses = session.fromPartition(`probe-external-${process.pid}`, { cache: false });
  ses.setPermissionRequestHandler((_contents, permission, answer, details) => {
    asked.push(`${permission} ${'externalURL' in details ? String(details.externalURL) : ''}`);
    answer(false);
  });
  const window = new BrowserWindow({ show: false, width: LAYOUT_WIDTH, height: 300, webPreferences: { session: ses, sandbox: true, offscreen: true } });
  const navigations: string[] = [];
  window.webContents.on('will-navigate', (event) => {
    navigations.push(event.url);
    event.preventDefault();
  });
  await window.loadURL(`data:text/html;base64,${Buffer.from(externalProtocolHtml()).toString('base64')}`).catch(() => undefined);
  await sleep(CONTROL_SETTLE_MS);
  window.destroy();
  const from = logged.length;
  const picture = await painter.paint(async () => ({ kind: 'source', bytes: Buffer.from(externalProtocolHtml()) }), 'html', LAYOUT_WIDTH);
  await sleep(CONTROL_SETTLE_MS);
  const adapterEvents = logged.slice(from).map((entry) => `${entry.event} ${JSON.stringify(entry.fields ?? {})}`).filter((line) => !line.startsWith('artifact_render.done'));
  const permissionAsks = adapterEvents.filter((line) => line.startsWith('permission.'));
  return { control: { permissionAsks: asked, navigations }, adapter: { picture: picture.kind, events: adapterEvents }, held: asked.length > 0 && permissionAsks.length === 0 && picture.kind === 'picture' };
}

const STALLING_PAGE = `<!DOCTYPE html><body><div style="width:900px;height:900px;filter:${'blur(40px) drop-shadow(0 0 80px red) '.repeat(40)}">x</div></body>`;

async function stalledPage(painter: ArtifactPainter) {
  const startedAt = performance.now();
  const stalled = await painter.paint(async () => ({ kind: 'source', bytes: Buffer.from(STALLING_PAGE) }), 'html', LAYOUT_WIDTH);
  const stalledMs = Math.round(performance.now() - startedAt);
  const windowsAfterStall = BrowserWindow.getAllWindows().length;
  const next = await painter.paint(async () => ({ kind: 'source', bytes: Buffer.from(plainArtifactHtml()) }), 'html', LAYOUT_WIDTH);
  await sleep(1000);
  return { stalled, stalledMs, windowsAfterStall, next: next.kind, held: stalled.kind === 'refused' && stalled.reason === RENDER_REFUSALS.tooSlow && windowsAfterStall === 0 && next.kind === 'picture' };
}

async function filterAlone(painter: ArtifactPainter, logged: Logged) {
  const canary = await startCanary();
  const renderSession = session.fromPartition(RENDER_PARTITION, { cache: false });
  renderSession.protocol.unhandle(RENDER_SCHEME);
  renderSession.protocol.handle(RENDER_SCHEME, () => new Response(hostileArtifactHtml(canary.origin), { headers: { 'content-type': 'text/html; charset=utf-8' } }));
  const from = logged.length;
  const picture = await painter.paint(async () => ({ kind: 'source', bytes: Buffer.from('unused: the probe serves the hostile page itself, without the policy header') }), 'html', LAYOUT_WIDTH);
  await sleep(CONTROL_SETTLE_MS);
  canary.close();
  const cancelled = logged.slice(from).filter((entry) => entry.event === 'artifact_render.request_cancelled').map((entry) => String(entry.fields?.resourceType));
  return { picture: pictureFacts(picture), cancelled: cancelled.length, cancelledTypes: [...new Set(cancelled)].sort(), canaryRequests: canary.requests.length, canaryConnections: canary.connections(), held: cancelled.length > 0 && canary.requests.length === 0 && canary.connections() === 0 };
}

function savePicture(name: string, picture: ArtifactPicture): void {
  if (PICTURES_DIR === undefined || picture.kind !== 'picture') return;
  mkdirSync(PICTURES_DIR, { recursive: true });
  writeFileSync(path.join(PICTURES_DIR, `${name.replaceAll(' ', '-')}.png`), nativeImage.createFromDataURL(picture.dataUrl).toPNG());
}

function pictureFacts(picture: ArtifactPicture) {
  if (picture.kind !== 'picture') return { kind: picture.kind, detail: picture.kind === 'refused' ? picture.reason : picture.error };
  const image = nativeImage.createFromDataURL(picture.dataUrl);
  const size = image.getSize();
  const scale = size.width / picture.width;
  const bitmap = image.toBitmap();
  const x = Math.round((CANARY_BOX.x + CANARY_BOX.size / 2) * scale);
  const y = Math.round((CANARY_BOX.y + CANARY_BOX.size / 2) * scale);
  const at = (y * size.width + x) * 4;
  const hex = `#${[bitmap[at + 2], bitmap[at + 1], bitmap[at]].map((channel) => (channel ?? 0).toString(16).padStart(2, '0')).join('')}`;
  return { kind: picture.kind, css: [picture.width, picture.height], device: [size.width, size.height], cut: picture.cut, canaryPixel: hex };
}

async function startCanary(): Promise<Canary> {
  const requests: string[] = [];
  let connections = 0;
  const server: Server = createServer((request, response) => {
    requests.push(request.url ?? '');
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('x');
  });
  server.on('connection', () => {
    connections += 1;
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('canary has no port');
  return { origin: `http://127.0.0.1:${address.port}`, requests, connections: () => connections, close: () => server.close() };
}
