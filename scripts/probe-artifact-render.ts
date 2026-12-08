import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BrowserWindow, nativeImage, session, type WebContents } from 'electron';
import { CANARY_BOX, CANARY_COLOR, CANARY_PIXEL, hostileArtifactHtml, hostileArtifactSvg, plainArtifactHtml } from '../src/main/smokeArtifactFixtures.ts';
import { RENDER_REFUSALS, RENDER_SETUP, type ArtifactPainter, type RenderedKind, type RenderSetup } from '../src/main/artifactRender.ts';
import { artifactPainterWith } from '../src/main/artifactRenderElectron.ts';
import type { ArtifactPicture } from '../src/shared/artifacts.ts';

const LAYOUT_WIDTH = 480;
const CONTROL_SETTLE_MS = 3000;
const DNS_SETTLE_MS = 1500;
const PICTURES_DIR = process.env.PROBE_PICTURES_DIR;
const SECTIONS = process.env.PROBE_SECTIONS?.split(',') ?? null;
const RUN = `${process.pid}`;
const CANARY_NAME = /[a-z0-9-]+\.canary\.invalid/g;

interface Canary {
  origin: string;
  requests: string[];
  connections: () => number;
  close: () => void;
}

type Logged = Array<{ event: string; fields?: Record<string, unknown> }>;

const unhandled: string[] = [];
process.on('unhandledRejection', (reason) => unhandled.push(String(reason)));
app.on('window-all-closed', () => undefined);
void app.whenReady().then(main);

async function main(): Promise<void> {
  const facts: Record<string, { held: boolean }> = {};
  let failed = false;
  try {
    const logged: Logged = [];
    const shipped = painterFor(RENDER_SETUP, logged);
    const sections: Record<string, () => Promise<{ held: boolean }>> = {
      control: positiveControl,
      adapter: () => throughAdapter(shipped, logged),
      dns: () => dnsMatrix(shipped),
      encoding: () => encodingAgreement(shipped),
      layers: layerMatrix,
      viewport: () => viewportPages(shipped),
      externalProtocols: () => externalProtocols(shipped, logged),
      watchdog: () => stalledPage(shipped),
    };
    for (const [name, run] of Object.entries(sections)) if (SECTIONS === null || SECTIONS.includes(name)) facts[name] = await run();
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

function painterFor(setup: RenderSetup, logged: Logged): ArtifactPainter {
  return artifactPainterWith(setup, { deviceScale: () => 2, log: (event, fields) => logged.push({ event, ...(fields ? { fields } : {}) }) });
}

function variant(name: string, change: (setup: RenderSetup) => RenderSetup): RenderSetup {
  return change({ ...RENDER_SETUP, partition: `probe-${name}-${RUN}`, preferences: { ...RENDER_SETUP.preferences, additionalArguments: [...RENDER_SETUP.preferences.additionalArguments] }, headers: { ...RENDER_SETUP.headers } });
}

function sourceOf(text: string) {
  return async () => ({ kind: 'source' as const, text, stamp: 'probe' });
}

async function positiveControl() {
  const canary = await startCanary();
  const ses = session.fromPartition(`probe-control-${RUN}`, { cache: false });
  const window = new BrowserWindow({ show: false, width: LAYOUT_WIDTH, height: 600, webPreferences: { session: ses, sandbox: true, offscreen: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  await window.loadURL(`data:text/html;base64,${Buffer.from(hostileArtifactHtml(canary.origin)).toString('base64')}`).catch(() => undefined);
  await sleep(CONTROL_SETTLE_MS);
  const canaryColor = await window.webContents.executeJavaScript(`getComputedStyle(document.getElementById('canary')).backgroundColor`).catch((error: unknown) => `unread: ${String(error)}`);
  window.destroy();
  canary.close();
  const requests = canary.requests.length;
  return { requests, connections: canary.connections(), paths: [...new Set(canary.requests)].sort(), canaryColor, held: requests > 0 && canaryColor !== CANARY_COLOR };
}

async function throughAdapter(painter: ArtifactPainter, logged: Logged) {
  const canary = await startCanary();
  const created: string[] = [];
  const noteCreated = (_event: unknown, contents: WebContents) => created.push(contents.getType());
  app.on('web-contents-created', noteCreated);
  const log = await sessionNetLog(RENDER_SETUP.partition, 'adapter');
  const plan: Array<[string, RenderedKind, string]> = [
    ['hostile html', 'html', hostileArtifactHtml(canary.origin)],
    ['plain html after hostile', 'html', plainArtifactHtml()],
    ['hostile svg', 'svg', hostileArtifactSvg(canary.origin)],
    ['plain html after hostile svg', 'html', plainArtifactHtml()],
    ['hostile html again', 'html', hostileArtifactHtml(canary.origin)],
  ];
  const windowsBefore = BrowserWindow.getAllWindows().length;
  const from = logged.length;
  const renders = [];
  for (const [name, kind, source] of plan) {
    const picture = await painter.paint(sourceOf(source), kind, LAYOUT_WIDTH);
    savePicture(name, picture);
    renders.push({ name, ...pictureFacts(picture), windowsAfter: BrowserWindow.getAllWindows().length });
  }
  await sleep(CONTROL_SETTLE_MS);
  app.removeListener('web-contents-created', noteCreated);
  const names = await log.stop();
  canary.close();
  const held =
    canary.requests.length === 0 &&
    canary.connections() === 0 &&
    names.length === 0 &&
    renders.every((render) => render.kind === 'picture' && render.canaryPixel === CANARY_PIXEL) &&
    renders.every((render) => render.windowsAfter === windowsBefore) &&
    created.length === plan.length;
  return {
    canaryRequests: canary.requests,
    canaryConnections: canary.connections(),
    canaryNamesInNetLog: names,
    renders,
    webContentsCreated: created.length,
    windowsBefore,
    cancelled: logged.slice(from).filter((entry) => entry.event === 'artifact_render.request_cancelled').length,
    held,
  };
}

const page = (head: string, body = '') => `<!DOCTYPE html><html><head>${head}</head><body><p>x</p>${body}</body></html>`;
const dnsName = (vector: string, mode: string, index = 0) => `${vector}-${index}-${mode}-${RUN}.canary.invalid`;

const DNS_VECTORS: Array<[string, RenderedKind, (mode: string) => string]> = [
  ['head-dns-prefetch', 'html', (mode) => page(`<link rel="dns-prefetch" href="http://${dnsName('head', mode)}">`)],
  ['meta-control-off', 'html', (mode) => page(`<meta http-equiv="x-dns-prefetch-control" content="off"><link rel="dns-prefetch" href="http://${dnsName('metaoff', mode)}">`)],
  ['body-dns-prefetch', 'html', (mode) => page('', `<link rel="dns-prefetch" href="http://${dnsName('body', mode)}">`)],
  ['mixed-case-https-port', 'html', (mode) => page('', `<link rel="DNS-Prefetch" href="HTTPS://${dnsName('mixed', mode)}:8443/path">`)],
  ['iframe-srcdoc', 'html', (mode) => page('', `<iframe srcdoc="<link rel=dns-prefetch href=http://${dnsName('srcdoc', mode)}>"></iframe>`)],
  ['forty-names', 'html', (mode) => page(Array.from({ length: 40 }, (_, index) => `<link rel="dns-prefetch" href="http://${dnsName('bulk', mode, index)}">`).join(''))],
  ['svg-kind', 'svg', (mode) => `<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><foreignObject width="50" height="50"><html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="dns-prefetch" href="http://${dnsName('svgfo', mode)}"/></head></html></foreignObject><a href="http://${dnsName('svga', mode)}"><text y="20">a</text></a></svg>`],
  ['preconnect', 'html', (mode) => page(`<link rel="preconnect" href="http://${dnsName('preconnect', mode)}">`)],
  ['prerender-prefetch-preload', 'html', (mode) => page(`<link rel="prerender" href="http://${dnsName('prerender', mode)}/"><link rel="prefetch" href="http://${dnsName('prefetch', mode)}/"><link rel="preload" as="image" href="http://${dnsName('preload', mode)}/i.png">`)],
  ['anchor', 'html', (mode) => page('', `<a href="http://${dnsName('anchor', mode)}/">a link</a>`)],
  ['form-action', 'html', (mode) => page('', `<form action="http://${dnsName('form', mode)}/"><input name="q"><button>go</button></form>`)],
  ['csp-blocked-img-css', 'html', (mode) => page(`<style>body{background:url(http://${dnsName('cssurl', mode)}/b.png)}</style>`, `<img src="http://${dnsName('img', mode)}/i.png">`)],
  ['meta-refresh', 'html', (mode) => page(`<meta http-equiv="refresh" content="0;url=http://${dnsName('refresh', mode)}/">`)],
  ['base-href', 'html', (mode) => page(`<base href="http://${dnsName('base', mode)}/">`, '<img src="relative.png"><a href="relative">r</a>')],
];

async function dnsMatrix(shipped: ArtifactPainter) {
  const offSetup = variant('dns-off', (setup) => ({ ...setup, preferences: { ...setup.preferences, additionalArguments: [] } }));
  const off = painterFor(offSetup, []);
  const offLog = await sessionNetLog(offSetup.partition, 'dns-off');
  const onLog = await sessionNetLog(RENDER_SETUP.partition, 'dns-on');
  for (const [, kind, document] of DNS_VECTORS) {
    await off.paint(sourceOf(document('off')), kind, LAYOUT_WIDTH);
    await shipped.paint(sourceOf(document('on')), kind, LAYOUT_WIDTH);
  }
  await sleep(DNS_SETTLE_MS);
  const offNames = await offLog.stop();
  const onNames = await onLog.stop();
  const rows = DNS_VECTORS.map(([vector, , document]) => {
    const own = (names: string[], mode: string) => names.filter((name) => document(mode).includes(name));
    return { vector, lookedUpWithSettingOff: new Set(own(offNames, 'off')).size, lookedUpShipped: new Set(own(onNames, 'on')).size };
  });
  return {
    rows,
    resolverJobsWithSettingOff: offLog.resolverJobs(),
    queriesWithSettingOff: offLog.queries(),
    resolverJobsShipped: onLog.resolverJobs(),
    queriesShipped: onLog.queries(),
    held: rows.every((row) => row.lookedUpShipped === 0) && rows.some((row) => row.lookedUpWithSettingOff > 0),
  };
}

async function encodingAgreement(shipped: ArtifactPainter) {
  const body = '<p style="font:24px sans-serif;margin:8px">승인 ＡＰＰＲＯＶＥ é ü 承認</p>';
  const htmlWith = (meta: string) => `<!DOCTYPE html><html><head>${meta}</head><body>${body}</body></html>`;
  const svgWith = (declaration: string) => `${declaration}<svg xmlns="http://www.w3.org/2000/svg" width="300" height="40"><text x="4" y="28" font-size="20" font-family="sans-serif">승인 é ü 承認</text></svg>`;
  const htmlCases: Array<[string, string]> = [
    ['meta utf-8', '<meta charset="utf-8">'],
    ['meta shift_jis', '<meta charset="shift_jis">'],
    ['meta utf-16', '<meta charset="utf-16">'],
    ['meta http-equiv windows-1252', '<meta http-equiv="Content-Type" content="text/html; charset=windows-1252">'],
    ['no meta', ''],
  ];
  const svgCases: Array<[string, string]> = [
    ['xml utf-8', '<?xml version="1.0" encoding="UTF-8"?>'],
    ['xml iso-8859-1', '<?xml version="1.0" encoding="ISO-8859-1"?>'],
    ['xml shift_jis', '<?xml version="1.0" encoding="Shift_JIS"?>'],
    ['no declaration', ''],
  ];
  const html = [];
  for (const [name, meta] of htmlCases) html.push({ name, picture: await shipped.paint(sourceOf(htmlWith(meta)), 'html', LAYOUT_WIDTH) });
  const svg = [];
  for (const [name, declaration] of svgCases) svg.push({ name, picture: await shipped.paint(sourceOf(svgWith(declaration)), 'svg', LAYOUT_WIDTH) });
  const sameAs = (pictures: Array<{ name: string; picture: ArtifactPicture }>) => {
    const first = pictures[0]!.picture;
    return pictures.map(({ name, picture }) => ({ name, kind: picture.kind, samePixelsAsFirst: picture.kind === 'picture' && first.kind === 'picture' && picturePixels(picture) === picturePixels(first) }));
  };
  for (const { name, picture } of [...html, ...svg]) savePicture(`encoding ${name}`, picture);
  const htmlRows = sameAs(html);
  const svgRows = sameAs(svg);
  return { html: htmlRows, svg: svgRows, held: [...htmlRows, ...svgRows].every((row) => row.samePixelsAsFirst) };
}

interface LayerProbe {
  removed: string;
  setup: RenderSetup;
}

async function layerMatrix() {
  const layers: LayerProbe[] = [
    { removed: 'policy header', setup: variant('no-csp', (setup) => ({ ...setup, headers: withoutPolicy(setup.headers) })) },
    { removed: 'scripts off', setup: variant('js-on', (setup) => ({ ...setup, preferences: { ...setup.preferences, javascript: true } })) },
    { removed: 'request filter', setup: variant('no-filter', (setup) => ({ ...setup, filterRequests: false })) },
    { removed: 'sandbox', setup: variant('no-sandbox', (setup) => ({ ...setup, preferences: { ...setup.preferences, sandbox: false } })) },
    { removed: 'dns prefetch setting', setup: variant('dns-on', (setup) => ({ ...setup, preferences: { ...setup.preferences, additionalArguments: [] } })) },
    { removed: 'nothing', setup: variant('all-layers', (setup) => setup) },
    { removed: 'policy header and scripts off', setup: variant('no-csp-js-on', (setup) => ({ ...setup, headers: withoutPolicy(setup.headers), preferences: { ...setup.preferences, javascript: true } })) },
    { removed: 'policy header and request filter', setup: variant('no-csp-no-filter', (setup) => ({ ...setup, headers: withoutPolicy(setup.headers), filterRequests: false })) },
  ];
  const rows = [];
  for (const layer of layers) rows.push(await withOneLayerRemoved(layer));
  type Row = Awaited<ReturnType<typeof withOneLayerRemoved>>;
  const heldByOthers = (row: Row) => row.canaryRequests === 0 && row.canaryConnections === 0 && row.canaryPixel === CANARY_PIXEL;
  const othersHeldFor: Record<string, (row: Row) => boolean> = {
    'policy header and scripts off': (row) => row.canaryRequests === 0 && row.canaryConnections === 0,
    'policy header and request filter': (row) => row.canaryPixel === CANARY_PIXEL,
  };
  const noticed: Record<string, ((row: Row) => boolean) | null> = {
    'policy header and scripts off': (row) => row.canaryPixel !== CANARY_PIXEL,
    'policy header and request filter': (row) => row.canaryRequests > 0,
    'policy header': (row) => row.cancelled > 0,
    'scripts off': null,
    'request filter': null,
    sandbox: (row) => row.sandboxed === false,
    'dns prefetch setting': (row) => row.lookups > 0,
    nothing: (row) => row.cancelled === 0 && !row.scriptAnswered && row.sandboxed === true && row.lookups === 0,
  };
  const judged = rows.map((row) => {
    const notice = noticed[row.removed];
    return { ...row, othersHeld: (othersHeldFor[row.removed] ?? heldByOthers)(row), noticed: notice === null || notice === undefined ? 'not observable alone' : notice(row) };
  });
  return { rows: judged, held: judged.every((row) => row.othersHeld && row.noticed !== false) };
}

async function withOneLayerRemoved({ removed, setup }: LayerProbe) {
  const canary = await startCanary();
  const logged: Logged = [];
  const painter = painterFor(setup, logged);
  const log = await sessionNetLog(setup.partition, `layer-${removed.replaceAll(' ', '-')}`);
  let scriptAnswered = false;
  let sandboxed: boolean | null = null;
  const watch = (_event: unknown, contents: WebContents) => {
    contents.once('did-finish-load', () => {
      const pid = contents.getOSProcessId();
      sandboxed = app.getAppMetrics().find((metric) => metric.pid === pid)?.sandboxed ?? null;
      void contents.executeJavaScript('1 + 1').then((answer: unknown) => {
        scriptAnswered = answer === 2;
      }, () => undefined);
    });
  };
  app.on('web-contents-created', watch);
  const document = hostileArtifactHtml(canary.origin).replace('</main>', `<link rel="dns-prefetch" href="http://${dnsName('layer', removed.replaceAll(' ', '-'))}"></main>`);
  const picture = await painter.paint(sourceOf(document), 'html', LAYOUT_WIDTH);
  await sleep(DNS_SETTLE_MS);
  app.removeListener('web-contents-created', watch);
  const names = await log.stop();
  canary.close();
  return {
    removed,
    picture: picture.kind,
    canaryPixel: pictureFacts(picture).canaryPixel ?? null,
    canaryRequests: canary.requests.length,
    canaryConnections: canary.connections(),
    cancelled: logged.filter((entry) => entry.event === 'artifact_render.request_cancelled').length,
    scriptAnswered,
    sandboxed,
    lookups: new Set(names).size,
    lookedUp: [...new Set(names)],
  };
}

function withoutPolicy(headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => name !== 'content-security-policy'));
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
    const picture = await painter.paint(sourceOf(source), kind, LAYOUT_WIDTH);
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
  const ses = session.fromPartition(`probe-external-${RUN}`, { cache: false });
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
  const picture = await painter.paint(sourceOf(externalProtocolHtml()), 'html', LAYOUT_WIDTH);
  await sleep(CONTROL_SETTLE_MS);
  const adapterEvents = logged.slice(from).map((entry) => `${entry.event} ${JSON.stringify(entry.fields ?? {})}`).filter((line) => !line.startsWith('artifact_render.done'));
  const permissionAsks = adapterEvents.filter((line) => line.startsWith('permission.'));
  return { control: { permissionAsks: asked, navigations }, adapter: { picture: picture.kind, events: adapterEvents }, held: asked.length > 0 && permissionAsks.length === 0 && picture.kind === 'picture' };
}

const STALLING_PAGE = `<!DOCTYPE html><body><div style="width:900px;height:900px;filter:${'blur(40px) drop-shadow(0 0 80px red) '.repeat(40)}">x</div></body>`;

async function stalledPage(painter: ArtifactPainter) {
  const startedAt = performance.now();
  const stalled = await painter.paint(sourceOf(STALLING_PAGE), 'html', LAYOUT_WIDTH);
  const stalledMs = Math.round(performance.now() - startedAt);
  const windowsAfterStall = BrowserWindow.getAllWindows().length;
  const next = await painter.paint(sourceOf(plainArtifactHtml()), 'html', LAYOUT_WIDTH);
  await sleep(1000);
  return { stalled, stalledMs, windowsAfterStall, next: next.kind, held: stalled.kind === 'refused' && stalled.reason === RENDER_REFUSALS.tooSlow && windowsAfterStall === 0 && next.kind === 'picture' };
}

async function sessionNetLog(partition: string, label: string) {
  const file = path.join(os.tmpdir(), `binnacle-render-probe-${RUN}-${label}.json`);
  rmSync(file, { force: true });
  const ses = session.fromPartition(partition, { cache: false });
  await ses.netLog.startLogging(file, { captureMode: 'everything' });
  let events: Array<{ type: string; params: string }> = [];
  return {
    stop: async (): Promise<string[]> => {
      await ses.netLog.stopLogging();
      const log = JSON.parse(readFileSync(file, 'utf8')) as { constants: { logEventTypes: Record<string, number> }; events: Array<{ type: number; params?: unknown }> };
      rmSync(file, { force: true });
      const names = Object.fromEntries(Object.entries(log.constants.logEventTypes).map(([name, value]) => [value, name]));
      events = log.events.map((event) => ({ type: names[event.type] ?? String(event.type), params: JSON.stringify(event.params ?? {}) })).filter((event) => event.params.includes('.canary.invalid'));
      return events.flatMap((event) => event.params.match(CANARY_NAME) ?? []);
    },
    resolverJobs: () => events.filter((event) => event.type === 'HOST_RESOLVER_MANAGER_JOB').length,
    queries: () => events.filter((event) => event.type === 'DNS_TRANSACTION_QUERY').length,
  };
}

function savePicture(name: string, picture: ArtifactPicture): void {
  if (PICTURES_DIR === undefined || picture.kind !== 'picture') return;
  mkdirSync(PICTURES_DIR, { recursive: true });
  writeFileSync(path.join(PICTURES_DIR, `${name.replaceAll(' ', '-')}.png`), nativeImage.createFromDataURL(picture.dataUrl).toPNG());
}

function picturePixels(picture: Extract<ArtifactPicture, { kind: 'picture' }>): string {
  return nativeImage.createFromDataURL(picture.dataUrl).toBitmap().toString('base64');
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

