import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import react from '@vitejs/plugin-react';
import { app, BrowserWindow, nativeTheme, type Rectangle } from 'electron';
import { createServer } from 'vite';
import { renderedKindOf, type ArtifactPainter } from '../../src/main/artifactRender.ts';
import { electronArtifactPainter } from '../../src/main/artifactRenderElectron.ts';
import type { ArtifactPicture } from '../../src/shared/artifacts.ts';
import { renderedFixtures, showcaseStamp, SHOWCASE_PANEL_WIDTH, SHOWCASE_PICTURES_GLOBAL, SHOWCASE_WIDE_WIDTH, showcasePictureKey } from './artifactFixtures.ts';
import type { MenuCommand } from '../../src/shared/menu.ts';
import { SHOWCASE_MENU_EVENT } from './showcaseApi.ts';

const USAGE = 'electron scripts/showcase/capture.ts --out <dir> [--set readme|audit]';
const SHOWCASE_ROOT = import.meta.dirname;
const REPO_ROOT = path.join(SHOWCASE_ROOT, '../..');
const THEMES = ['dark', 'light'] as const;
const SCALE_FACTOR = 2;
const SETTLE_MS = 700;
const CLIP_MARGIN_PX = 12;
const ARTIFACTS_TAB = '#panel-tab-artifacts';
const DELIVERY_TAB = '#panel-tab-delivery';
const REPORT_ROW = artifactRow('docs/login-rate-limit-report.md');
const IMAGE_ROW = artifactRow('docs/login-flow.png');
const PAGE_SOURCE_ROW = artifactRow('docs/preview.html');
const RENDERED_REPORT_ROW = artifactRow('out/test-report.html');
const RENDERED_SVG_ROW = artifactRow('docs/rate-limit-flow.svg');
const SOURCE_TOGGLE = '.artifact-view-toggle .view-toggle-btn:last-child';
const LARGER_VIEW = '.artifact-view-row .link-btn';
const ALL_FILES_CONTROL = '.diff-controls .diff-control:first-child';
const FOLD_ALL_CONTROL = '.diff-controls .diff-control:nth-child(2)';
const TALLEST_CONTROL = '.diff-controls .diff-control:last-child';
const CHORE_DEPS_ROW = '.worktree-row[aria-label^="chore-deps, "]';
const ONE_PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

type Theme = (typeof THEMES)[number];

interface Shot {
  name: string;
  scene: string;
  width: number;
  height: number;
  clicks?: string[];
  pasteImageInto?: string;
  focus?: string;
  typed?: string;
  keys?: string[];
  expectText?: { selector: string; text: string };
  menuCommand?: MenuCommand;
  scrollTo?: string;
  clip?: string[];
}

const README_SHOTS: Shot[] = [
  { name: 'hero-workspace', scene: 'workspace', width: 1440, height: 900 },
  { name: 'feature-overview', scene: 'workspace', width: 1440, height: 900, menuCommand: 'show-overview', expectText: { selector: '.ov-need .ov-asks', text: 'Edit src/auth/login.ts' } },
  { name: 'gate-and-approval', scene: 'workspace', width: 1100, height: 640, clicks: ['.diff-toggle'] },
  { name: 'feature-gate', scene: 'workspace', width: 1100, height: 480, clip: ['.gate-panel'] },
  { name: 'feature-session', scene: 'terminal', width: 1100, height: 700, clicks: ['.diff-file-row'], clip: ['.center-pane'] },
  { name: 'feature-artifacts', scene: 'workspace', width: 1100, height: 760, clicks: [ARTIFACTS_TAB, REPORT_ROW], clip: ['.gate-panel'] },
  { name: 'feature-cards', scene: 'cards', width: 1100, height: 900, clicks: ['.diff-toggle'], clip: ['.chat-pane:not([hidden]) .chat-scroll'] },
];

const AUDIT_SHOTS: Shot[] = [
  { name: 'safety-cards', scene: 'cards', width: 1440, height: 900, clicks: ['.diff-toggle'], clip: ['.chat-pane:not([hidden]) .chat-scroll'] },
  { name: 'diff-and-terminal', scene: 'terminal', width: 1440, height: 900, clicks: ['.diff-file-row'] },
  { name: 'tool-expanded', scene: 'workspace', width: 1440, height: 900, clicks: ['.diff-toggle', '.tool-row'] },
  { name: 'gate-rail-1000', scene: 'workspace', width: 1000, height: 760 },
  { name: 'gate-overlay-1000', scene: 'workspace', width: 1000, height: 760, clicks: ['.rail-toggle'] },
  { name: 'delivery-tab', scene: 'workspace', width: 1440, height: 900, clicks: [DELIVERY_TAB] },
  { name: 'artifacts-list', scene: 'workspace', width: 1440, height: 900, clicks: [ARTIFACTS_TAB] },
  { name: 'artifacts-markdown', scene: 'workspace', width: 1440, height: 900, clicks: [ARTIFACTS_TAB, REPORT_ROW] },
  { name: 'artifacts-image', scene: 'workspace', width: 1440, height: 900, clicks: [ARTIFACTS_TAB, IMAGE_ROW] },
  { name: 'artifacts-page-source', scene: 'workspace', width: 1440, height: 900, clicks: [ARTIFACTS_TAB, PAGE_SOURCE_ROW] },
  { name: 'artifacts-rendered-html', scene: 'workspace', width: 1440, height: 900, clicks: [ARTIFACTS_TAB, RENDERED_REPORT_ROW] },
  { name: 'artifacts-rendered-html-source', scene: 'workspace', width: 1440, height: 900, clicks: [ARTIFACTS_TAB, RENDERED_REPORT_ROW, SOURCE_TOGGLE] },
  { name: 'artifacts-rendered-svg', scene: 'workspace', width: 1440, height: 900, clicks: [ARTIFACTS_TAB, RENDERED_SVG_ROW] },
  { name: 'artifacts-rendered-larger', scene: 'workspace', width: 1440, height: 900, clicks: [ARTIFACTS_TAB, RENDERED_REPORT_ROW, LARGER_VIEW] },
  { name: 'compact-850', scene: 'workspace', width: 850, height: 760 },
  { name: 'gate-codes-850', scene: 'workspace', width: 850, height: 760, clicks: ['.sidebar-rail .icon-btn[aria-expanded]'] },
  { name: 'settings-diagnostics', scene: 'workspace', width: 1440, height: 1200, menuCommand: 'open-preferences', scrollTo: '.sheet-section:has(+ .diagnostics-heading)' },
  { name: 'settings-top', scene: 'workspace', width: 1440, height: 900, menuCommand: 'open-preferences' },
  { name: 'settings-update-ready', scene: 'banners', width: 1440, height: 900, menuCommand: 'open-preferences', scrollTo: '.sheet-section:has(+ .sheet-form .update-actions)', expectText: { selector: '.update-notes', text: 'Sidebar rows keep short names whole under the pointer. Settings shows its fields in one column.' } },
  { name: 'setup-needed', scene: 'setup', width: 1440, height: 900, expectText: { selector: '#setup-title', text: 'Setup needed' } },
  { name: 'banners', scene: 'banners', width: 1440, height: 900, expectText: { selector: '.notice-banner:last-child > span', text: 'web-app rv-20261207T101712Z-f58ac8: review PASS. Still needs your approval in Terminal.app.' } },
  { name: 'gate-approved', scene: 'workspace', width: 1440, height: 900, clicks: [CHORE_DEPS_ROW], expectText: { selector: '.gp-push', text: 'Push…Open pull request…' } },
  { name: 'auth-popover', scene: 'workspace', width: 1440, height: 900, clicks: ['.titlebar-right > .auth-chip'] },
  { name: 'new-session-menu', scene: 'workspace', width: 1440, height: 900, clicks: ['.new-tab-btn'] },
  { name: 'new-worktree-sheet', scene: 'workspace', width: 1440, height: 900, clicks: ['[aria-label="New worktree in web-app"]'] },
  { name: 'remove-worktree-sheet', scene: 'workspace', width: 1440, height: 900, clicks: ['[aria-label="Remove worktree feat-login"]'] },
  { name: 'ungated-ended', scene: 'ungated', width: 1440, height: 900 },
  { name: 'restored-chat', scene: 'restored', width: 1440, height: 900 },
  { name: 'tool-group', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'] },
  { name: 'tool-group-open', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle', '.tool-group-row'] },
  { name: 'message-box-focus-640', scene: 'tools', width: 640, height: 760, focus: '.chat-pane:not([hidden]) .chat-input' },
  { name: 'slash-menu', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], focus: '.chat-pane:not([hidden]) .chat-input', typed: '/co' },
  { name: 'file-menu', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], focus: '.chat-pane:not([hidden]) .chat-input', typed: 'look at @src' },
  { name: 'find-in-chat', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], menuCommand: 'find-in-chat', typed: 'test' },
  { name: 'overview-700', scene: 'workspace', width: 700, height: 760, menuCommand: 'show-overview' },
  { name: 'command-palette', scene: 'workspace', width: 1440, height: 900, menuCommand: 'command-palette', typed: 'go web' },
  { name: 'slash-picked', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], focus: '.chat-pane:not([hidden]) .chat-input', typed: '/co', keys: ['Down', 'Enter'], expectText: { selector: '.chat-pane:not([hidden]) .chat-input', text: '/context ' } },
  { name: 'slash-escaped-then-sent', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], focus: '.chat-pane:not([hidden]) .chat-input', typed: '/co', keys: ['Escape', 'Enter'], expectText: { selector: '.chat-pane:not([hidden]) .inline-error', text: 'Not sent: the chat did not take the message.' } },
  { name: 'clear-refused', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], focus: '.chat-pane:not([hidden]) .chat-input', typed: '/clear', keys: ['Enter'], expectText: { selector: '.chat-pane:not([hidden]) .inline-error', text: 'Not sent: /clear, /reset and /new start a new claude conversation inside this tab, which binnacle cannot follow. Open a new chat instead.' } },
  { name: 'file-picked', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], focus: '.chat-pane:not([hidden]) .chat-input', typed: 'look at @rate', keys: ['Tab'], expectText: { selector: '.chat-pane:not([hidden]) .chat-input', text: 'look at @src/auth/rateLimit.ts ' } },
  { name: 'find-second-hit', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], menuCommand: 'find-in-chat', typed: 'test', keys: ['Enter'], expectText: { selector: '.chat-pane:not([hidden]) .chat-find .chat-box-note', text: '2 of 2' } },
  { name: 'palette-ran-toggle-diff', scene: 'workspace', width: 1440, height: 900, menuCommand: 'command-palette', typed: 'toggle diff', keys: ['Enter'], expectText: { selector: '.diff-toggle span[aria-hidden]', text: '▴' } },
  { name: 'file-edits', scene: 'edits', width: 1440, height: 1200, clicks: ['.diff-toggle', '.chat-pane:not([hidden]) .tool-row'] },
  { name: 'sent-by-chat', scene: 'sentByChat', width: 1440, height: 900, clicks: ['.diff-toggle'], expectText: { selector: '.chat-pane:not([hidden]) .chat-author', text: 'Chat 1 (a claude chat, sent with your approval)' } },
  { name: 'pasted-image', scene: 'tools', width: 1440, height: 900, clicks: ['.diff-toggle'], pasteImageInto: '.chat-pane:not([hidden]) .chat-input' },
  { name: 'unseen', scene: 'unseen', width: 1440, height: 900, expectText: { selector: '.session-tab:has(.tab-estimated) .unseen-mark', text: '◆' } },
  { name: 'unseen-rail-850', scene: 'unseen', width: 850, height: 760, expectText: { selector: '.sidebar-rail .rail-project-toggle .unseen-mark', text: '◆' } },
  { name: 'all-files-folded', scene: 'bigDiff', width: 1440, height: 900, clicks: [ALL_FILES_CONTROL], expectText: { selector: '.diff-section.folded .diff-file-mark', text: 'folded · 1996-line preview' } },
  { name: 'all-files-fold-all', scene: 'bigDiff', width: 1440, height: 900, clicks: [ALL_FILES_CONTROL, FOLD_ALL_CONTROL], expectText: { selector: '.diff-section.folded[data-key="diffed:src/auth/login.ts"] .diff-file-mark', text: 'folded' } },
  { name: 'empty-session', scene: 'workspace', width: 1100, height: 700, clicks: [CHORE_DEPS_ROW], clip: ['.center-session'] },
  { name: 'empty-session-tallest-strip', scene: 'workspace', width: 1100, height: 700, clicks: [CHORE_DEPS_ROW, TALLEST_CONTROL], clip: ['.center-session'] },
];

const SHOT_SETS: Readonly<Record<string, Shot[]>> = { readme: README_SHOTS, audit: [...README_SHOTS, ...AUDIT_SHOTS] };

const options = parseOptions(process.argv);
app.commandLine.appendSwitch('force-device-scale-factor', String(SCALE_FACTOR));
app.on('window-all-closed', keepRunningBetweenShots);
void app.whenReady().then(captureAll);

function keepRunningBetweenShots(): void {}

function artifactRow(name: string): string {
  return `.artifact-row[data-tip^="${name}\\a "]`;
}

async function captureAll(): Promise<void> {
  const server = await createServer({
    configFile: false,
    root: SHOWCASE_ROOT,
    plugins: [react()],
    logLevel: 'warn',
    server: { port: 0, host: '127.0.0.1', fs: { allow: [REPO_ROOT] } },
  });
  try {
    await server.listen();
    const origin = server.resolvedUrls?.local[0];
    if (origin === undefined) throw new Error('the showcase server reported no local URL');
    mkdirSync(options.out, { recursive: true });
    const painter = electronArtifactPainter({ deviceScale: () => SCALE_FACTOR, log: () => undefined });
    for (const theme of THEMES) {
      nativeTheme.themeSource = theme;
      const pictures = await renderFixturePictures(painter);
      for (const shot of options.shots) await capture(origin, shot, theme, pictures);
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await server.close();
    app.quit();
  }
}

async function renderFixturePictures(painter: ArtifactPainter): Promise<Record<string, ArtifactPicture>> {
  const pictures: Record<string, ArtifactPicture> = {};
  for (const fixture of renderedFixtures()) {
    const kind = renderedKindOf(fixture.name);
    if (kind === null) continue;
    for (const width of [SHOWCASE_PANEL_WIDTH, SHOWCASE_WIDE_WIDTH]) {
      pictures[showcasePictureKey(fixture.id, width)] = await painter.paint(async () => ({ kind: 'source', text: fixture.source, stamp: showcaseStamp(fixture.id) }), kind, width);
    }
  }
  return pictures;
}

async function capture(origin: string, shot: Shot, theme: Theme, pictures: Record<string, ArtifactPicture>): Promise<void> {
  const window = new BrowserWindow({ width: shot.width, height: shot.height, useContentSize: true, show: false, enableLargerThanScreen: true });
  try {
    await window.loadURL(`${origin}?scene=${shot.scene}`);
    await window.webContents.executeJavaScript(`window[${JSON.stringify(SHOWCASE_PICTURES_GLOBAL)}] = ${JSON.stringify(pictures)}; true`);
    await sleep(SETTLE_MS);
    for (const selector of shot.clicks ?? []) {
      await click(window, selector);
      await sleep(SETTLE_MS);
    }
    if (shot.pasteImageInto) {
      await pasteImage(window, shot.pasteImageInto);
      await sleep(SETTLE_MS);
    }
    if (shot.focus) {
      await focus(window, shot.focus);
      await sleep(SETTLE_MS);
    }
    if (shot.menuCommand) {
      await window.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(SHOWCASE_MENU_EVENT)}, { detail: ${JSON.stringify(shot.menuCommand)} }))`);
      await sleep(SETTLE_MS);
    }
    if (shot.scrollTo) {
      await scrollTo(window, shot.scrollTo);
      await sleep(SETTLE_MS);
    }
    if (shot.typed) {
      window.webContents.focus();
      await window.webContents.insertText(shot.typed);
      await sleep(SETTLE_MS);
    }
    for (const keyCode of shot.keys ?? []) {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
      await sleep(SETTLE_MS);
    }
    if (shot.expectText) await expectText(window, shot.expectText.selector, shot.expectText.text);
    const clip = shot.clip ? await unionRect(window, shot.clip) : undefined;
    const image = await window.webContents.capturePage(clip);
    const size = image.getSize();
    if (image.isEmpty() || size.width === 0) throw new Error(`${shot.name} (${theme}) captured an empty image`);
    const file = path.join(options.out, theme === 'dark' ? `${shot.name}.png` : `${shot.name}-light.png`);
    writeFileSync(file, image.toPNG());
    console.log(`${file} ${size.width}x${size.height}`);
  } finally {
    window.destroy();
  }
}

async function click(window: BrowserWindow, selector: string): Promise<void> {
  const script = `(() => { const target = document.querySelector(${JSON.stringify(selector)}); target?.click(); return target !== null; })()`;
  const clicked: unknown = await window.webContents.executeJavaScript(script);
  if (clicked !== true) throw new Error(`no element matches ${selector}`);
}

async function scrollTo(window: BrowserWindow, selector: string): Promise<void> {
  const script = `(() => { const target = document.querySelector(${JSON.stringify(selector)}); target?.scrollIntoView({ block: 'start' }); return target !== null; })()`;
  const found: unknown = await window.webContents.executeJavaScript(script);
  if (found !== true) throw new Error(`no element matches ${selector}`);
}

async function focus(window: BrowserWindow, selector: string): Promise<void> {
  window.webContents.focus();
  const script = `(() => { const target = document.querySelector(${JSON.stringify(selector)}); target?.focus(); return document.activeElement === target && target !== null; })()`;
  const focused: unknown = await window.webContents.executeJavaScript(script);
  if (focused !== true) throw new Error(`could not focus ${selector}`);
}

async function expectText(window: BrowserWindow, selector: string, text: string): Promise<void> {
  const script = `(() => { const target = document.querySelector(${JSON.stringify(selector)}); return target === null ? null : 'value' in target ? target.value : target.textContent; })()`;
  const found: unknown = await window.webContents.executeJavaScript(script);
  if (found !== text) throw new Error(`${selector} holds ${JSON.stringify(found)}, expected ${JSON.stringify(text)}`);
}

async function pasteImage(window: BrowserWindow, selector: string): Promise<void> {
  const script = `(() => {
    const target = document.querySelector(${JSON.stringify(selector)});
    if (!target) return false;
    const bytes = Uint8Array.from(atob(${JSON.stringify(ONE_PIXEL_PNG)}), (char) => char.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'pixel.png', { type: 'image/png' }));
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
    return true;
  })()`;
  const pasted: unknown = await window.webContents.executeJavaScript(script);
  if (pasted !== true) throw new Error(`no element matches ${selector}`);
}

async function unionRect(window: BrowserWindow, selectors: string[]): Promise<Rectangle> {
  const script = `(${JSON.stringify(selectors)}).map((selector) => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box ? [box.left, box.top, box.right, box.bottom] : null; })`;
  const boxes = (await window.webContents.executeJavaScript(script)) as Array<[number, number, number, number] | null>;
  const found = boxes.filter((box) => box !== null);
  if (found.length !== selectors.length) throw new Error(`a clip selector matched nothing: ${selectors.join(', ')}`);
  const [viewWidth, viewHeight] = window.getContentSize() as [number, number];
  const left = Math.max(0, Math.min(...found.map((box) => box[0])) - CLIP_MARGIN_PX);
  const top = Math.max(0, Math.min(...found.map((box) => box[1])) - CLIP_MARGIN_PX);
  const right = Math.min(viewWidth, Math.max(...found.map((box) => box[2])) + CLIP_MARGIN_PX);
  const bottom = Math.min(viewHeight, Math.max(...found.map((box) => box[3])) + CLIP_MARGIN_PX);
  return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
}

function parseOptions(argv: string[]): { out: string; shots: Shot[] } {
  const value = (flag: string) => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };
  const out = value('--out');
  const shots = SHOT_SETS[value('--set') ?? 'readme'];
  if (out === undefined || shots === undefined) {
    console.error(USAGE);
    process.exit(2);
  }
  return { out: path.resolve(out), shots };
}
