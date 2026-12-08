import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactContent, ArtifactMeta, ArtifactPicture } from '../src/shared/artifacts.ts';
import { PictureDrawer, type ArtifactRenderingView } from '../src/renderer/state/artifactRendering.ts';
import { largerPictureWidth, MAX_CACHED_PICTURES, panelPictureWidth, PictureCache, pictureKey, type RenderedState } from '../src/renderer/state/artifactsView.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const { ArtifactsView } = await importTsx<{ ArtifactsView: Component }>('src/renderer/components/ArtifactsPanel.tsx');
const { LargerPictureDialog } = await importTsx<{ LargerPictureDialog: Component }>('src/renderer/components/ArtifactPicture.tsx');

const PAGE: ArtifactMeta = { id: `f${'4'.repeat(24)}`, name: 'out/report.html', type: 'source', bytes: 2048, modifiedAt: new Date(2026, 11, 8, 10, 0).toISOString() };
const SOURCE: ArtifactContent = { kind: 'text', format: 'source', text: '<h1 onclick="x()">Report</h1><script>alert(1)</script>', cut: false, stamp: 'stamp-1' };
const PICTURE: ArtifactPicture = { kind: 'picture', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 257, height: 1200, cut: false, stamp: 'stamp-1' };
const NOTE = 'Drawn with scripts off and every request refused, so a page that needs them can look bare. To select, search or hear the text with VoiceOver, use Source.';

function rendering(rendered: RenderedState | null, view: 'rendered' | 'source' = 'rendered'): ArtifactRenderingView {
  return { rendered, larger: null, view, onView: () => {}, onLarger: () => {}, onCloseLarger: () => {}, detailRef: () => {} };
}

function detail(content: ArtifactContent | null, state: ArtifactRenderingView | undefined, item: ArtifactMeta = PAGE): string {
  return renderToStaticMarkup(
    createElement(ArtifactsView, {
      worktreeId: 'w1',
      worktreeName: 'feat-login',
      list: { kind: 'read', items: [item], more: false },
      openName: item.name,
      content,
      now: new Date(2026, 11, 8, 15, 0),
      focusName: null,
      focusBack: false,
      onOpen: () => {},
      onBack: () => {},
      onRefresh: () => {},
      onFocused: () => {},
      onBackFocused: () => {},
      rendering: state,
    }),
  );
}

test('an HTML or SVG file opens on the rendered picture, with Rendered pressed, the unverified line, the note and a larger view', () => {
  const html = detail(SOURCE, rendering({ status: 'shown', picture: PICTURE }));
  assert.match(html, /<div class="gp-unverified">Unverified file from the worktree<\/div>/);
  assert.match(html, /<div class="artifact-view-toggle" role="group" aria-label="View"><button type="button" class="view-toggle-btn active" aria-pressed="true">Rendered<\/button><button type="button" class="view-toggle-btn" aria-pressed="false">Source<\/button><\/div>/);
  assert.match(html, /<div class="artifact-content artifact-picture-frame" role="region" aria-label="Content of out\/report\.html" tabindex="0"><img class="artifact-picture" src="data:image\/png;base64,iVBORw0KGgo=" width="257" height="1200" alt="Rendered picture of out\/report\.html" draggable="false"\/><\/div>/);
  assert.ok(html.includes(`<div class="gp-detail">${NOTE}</div>`));
  assert.match(html, /<button type="button" class="link-btn">Larger view<\/button>/);
  assert.doesNotMatch(html, /<pre/);
  assert.equal((html.match(/<img /g) ?? []).length, 1);
  assert.doesNotMatch(html, /<script|onclick=|<h1/);
});

test('Source shows the escaped text in the same box and no picture or note', () => {
  const html = detail(SOURCE, rendering({ status: 'shown', picture: PICTURE }, 'source'));
  assert.match(html, /aria-pressed="true">Source</);
  assert.match(html, /<pre class="artifact-content artifact-pre"[^>]*>&lt;h1 onclick=&quot;x\(\)&quot;&gt;Report&lt;\/h1&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/pre>/);
  assert.doesNotMatch(html, /<img |Larger view/);
  assert.ok(!html.includes(NOTE));
});

test('while the picture is drawn the box holds a quiet placeholder, and a picture cut at the cap says so', () => {
  const drawing = detail(SOURCE, rendering({ status: 'drawing' }));
  assert.match(drawing, /<div class="artifact-content artifact-picture-frame"[^>]*><div class="placeholder-note artifact-picture-wait">drawing…<\/div><\/div>/);
  assert.doesNotMatch(drawing, /<img |Larger view/);
  const cut = detail(SOURCE, rendering({ status: 'shown', picture: { ...PICTURE, cut: true } }));
  assert.match(cut, /The picture stops at the size binnacle draws, so the bottom or the right side of the page is not in it; Source shows the text, up to its first 1 MB\./);
});

test('beside a picture of a file whose source was cut at 1 MB, one line says the picture is drawn from the whole file and Source is not', () => {
  const line = /The picture is drawn from the whole file; Source shows only its first 1 MB\./;
  assert.match(detail({ ...SOURCE, cut: true }, rendering({ status: 'shown', picture: PICTURE })), line);
  assert.doesNotMatch(detail(SOURCE, rendering({ status: 'shown', picture: PICTURE })), line);
  assert.doesNotMatch(detail({ ...SOURCE, cut: true }, rendering({ status: 'drawing' })), line);
});

test('a refused or failed render shows the source and one line with the reason, keeping Rendered pressed', () => {
  const refused = detail(SOURCE, rendering({ status: 'shown', picture: { kind: 'refused', reason: 'The page took longer than 5 s to draw, so binnacle stopped it.' } }));
  assert.match(refused, /<pre class="artifact-content artifact-pre"/);
  assert.match(refused, /<div class="gp-detail">Not rendered: The page took longer than 5 s to draw, so binnacle stopped it\. Showing the source\.<\/div>/);
  assert.match(refused, /aria-pressed="true">Rendered</);
  assert.doesNotMatch(refused, /<img /);
  const failed = detail(SOURCE, rendering({ status: 'shown', picture: { kind: 'failed', error: 'UnknownVizError' } }));
  assert.match(failed, /Not rendered: UnknownVizError Showing the source\./);
});

test('markdown, text and a panel without the rendered view keep the plain source as before', () => {
  const noRendering = detail(SOURCE, undefined);
  assert.match(noRendering, /<pre class="artifact-content artifact-pre"/);
  assert.doesNotMatch(noRendering, /artifact-view-toggle/);
  const data: ArtifactMeta = { ...PAGE, name: 'data.json', type: 'text' };
  const text = detail({ kind: 'text', format: 'text', text: '{}', cut: false, stamp: 'stamp-1' }, rendering(null), data);
  assert.doesNotMatch(text, /artifact-view-toggle|<img /);
});

test('the larger view is a modal dialog with a Close form and the same plain picture, or the reason', () => {
  const html = renderToStaticMarkup(createElement(LargerPictureDialog, { name: PAGE.name, rendered: { status: 'shown', picture: { ...PICTURE, width: 1100 } }, onClose: () => {} }));
  assert.match(html, /^<dialog class="full-output artifact-larger" aria-label="Rendered out\/report\.html">/);
  assert.match(html, /<form method="dialog"><button type="submit" class="btn-ui">Close<\/button><\/form>/);
  assert.match(html, /<span class="artifact-larger-name">out\/report\.html<\/span><span class="gp-unverified">Unverified file from the worktree<\/span><span class="gp-detail">Drawn with scripts off and every request refused/);
  const source = readFileSync(new URL('../src/renderer/components/ArtifactPicture.tsx', import.meta.url), 'utf8');
  assert.match(source, /function keepEscapeInDialog\(event: KeyboardEvent<HTMLDialogElement>\): void \{\n  if \(event\.key === 'Escape'\) event\.stopPropagation\(\);/);
  assert.match(html, /<img class="artifact-picture" src="data:image\/png;base64,iVBORw0KGgo=" width="1100" height="1200"/);
  const refused = renderToStaticMarkup(createElement(LargerPictureDialog, { name: PAGE.name, rendered: { status: 'shown', picture: { kind: 'refused', reason: 'The page drew nothing.' } }, onClose: () => {} }));
  assert.match(refused, /Not rendered: The page drew nothing\.</);
  assert.doesNotMatch(refused, /Showing the source|<img /);
});

test('the picture width is the content box inside its border, and the larger view fits a 90 % dialog', () => {
  assert.equal(panelPictureWidth(259), 257);
  assert.equal(panelPictureWidth(259.7), 257);
  assert.equal(panelPictureWidth(0), 0);
  assert.equal(largerPictureWidth(1440), 1270);
  assert.equal(largerPictureWidth(1000), 874);
});

function fakeRender(answers: ArtifactPicture[]) {
  const calls: Array<[string, string, number]> = [];
  const render = async (worktreeId: string, artifactId: string, width: number) => {
    calls.push([worktreeId, artifactId, width]);
    return answers.shift() ?? PICTURE;
  };
  return { render, calls };
}

test('a picture is drawn once per file, change time, width and theme; showing it again or toggling needs no new render, Refresh draws again', async () => {
  const { render, calls } = fakeRender([]);
  let dark = false;
  const drawer = new PictureDrawer(render, () => dark);
  const states: RenderedState[] = [];
  const file = { worktreeId: 'w1', item: PAGE, stamp: 'stamp-1' };
  await drawer.draw(file, 257, false, () => true, (state) => states.push(state));
  await drawer.draw(file, 257, false, () => true, (state) => states.push(state));
  assert.equal(calls.length, 1);
  assert.deepEqual(states, [{ status: 'drawing' }, { status: 'shown', picture: PICTURE }, { status: 'shown', picture: PICTURE }]);
  await drawer.draw(file, 300, false, () => true, () => {});
  await drawer.draw({ worktreeId: 'w1', item: { ...PAGE, modifiedAt: new Date(2026, 11, 8, 11, 0).toISOString() }, stamp: 'stamp-1' }, 257, false, () => true, () => {});
  dark = true;
  await drawer.draw(file, 257, false, () => true, () => {});
  assert.equal(calls.length, 4);
  await drawer.draw(file, 257, true, () => true, () => {});
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[0], ['w1', PAGE.id, 257]);
});

test('a refusal is not kept, and an answer for a file no longer shown is dropped', async () => {
  const refused: ArtifactPicture = { kind: 'refused', reason: 'A newer render request replaced this one.' };
  const { render, calls } = fakeRender([refused]);
  const drawer = new PictureDrawer(render, () => false);
  const states: RenderedState[] = [];
  const file = { worktreeId: 'w1', item: PAGE, stamp: 'stamp-1' };
  await drawer.draw(file, 257, false, () => true, (state) => states.push(state));
  await drawer.draw(file, 257, false, () => false, (state) => states.push(state));
  assert.equal(calls.length, 2);
  assert.deepEqual(states, [{ status: 'drawing' }, { status: 'shown', picture: refused }, { status: 'drawing' }]);
});

test('a picture of another version of the file than the Source read is never shown beside it: a kept one is drawn again, a new one says the file changed', async () => {
  const newer: ArtifactPicture = { ...PICTURE, stamp: 'stamp-2' };
  const { render, calls } = fakeRender([PICTURE, newer]);
  const drawer = new PictureDrawer(render, () => false);
  const states: RenderedState[] = [];
  await drawer.draw({ worktreeId: 'w1', item: PAGE, stamp: 'stamp-1' }, 257, false, () => true, () => {});
  await drawer.draw({ worktreeId: 'w1', item: PAGE, stamp: 'stamp-3' }, 257, false, () => true, (state) => states.push(state));
  assert.equal(calls.length, 2);
  assert.deepEqual(states, [{ status: 'drawing' }, { status: 'shown', picture: { kind: 'refused', reason: 'The file changed between reading its source and drawing it; Refresh shows both from one version.' } }]);
  const html = detail(SOURCE, rendering(states[1]!));
  assert.match(html, /Not rendered: The file changed between reading its source and drawing it; Refresh shows both from one version\. Showing the source\./);
  assert.match(html, /<pre class="artifact-content artifact-pre"/);
});

test('the picture cache keeps the six most recently used pictures', () => {
  const cache = new PictureCache();
  const keys = Array.from({ length: MAX_CACHED_PICTURES + 1 }, (_, index) => pictureKey({ ...PAGE, id: `f${String(index).repeat(24).slice(0, 24)}` }, 257, false));
  for (const key of keys.slice(0, MAX_CACHED_PICTURES)) cache.keep(key, PICTURE);
  assert.equal(cache.get(keys[0]!), PICTURE);
  cache.keep(keys[MAX_CACHED_PICTURES]!, PICTURE);
  assert.equal(cache.get(keys[1]!), undefined);
  assert.equal(cache.get(keys[0]!), PICTURE);
  assert.equal(pictureKey(PAGE, 257, true), `${PAGE.id}|${PAGE.modifiedAt}|257|dark`);
});

test('the panel renders on open and on Refresh only: the list poll reads no file, Refresh asks for a new picture, opening a row may reuse one', () => {
  const panel = readFileSync(new URL('../src/renderer/components/ArtifactsPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /const timer = setInterval\(\(\) => void refresh\(null\), ARTIFACTS_POLL_MS\);/);
  assert.match(panel, /onRefresh=\{\(\) => void refresh\(openName, true\)\}/);
  assert.match(panel, /void readListed\(list, name, requests\.current\.start\(worktreeId\), false\);/);
  assert.match(panel, /if \(read\.kind === 'text'\) await rendering\.show\(\{ worktreeId: ticket\.worktreeId, item, stamp: read\.stamp \}, stillWanted, redraw\);/);
});

test('the page CSP is unchanged: the picture is a data URL image, which img-src already allows', () => {
  const html = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  assert.match(html, /content="default-src 'self'; img-src 'self' data:; worker-src 'self'; base-uri 'none'"/);
});
