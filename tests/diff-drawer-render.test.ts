import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DiffSummary, FileDiff } from '../src/shared/diff.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
type FileStep = 1 | -1 | null;
const drawer = await importTsx<{
  FileLines: Component;
  fileStepForKey: (event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }) => FileStep;
  steppedFilePath: (summary: DiffSummary | null, current: string | null, step: 1 | -1) => string | null;
}>('src/renderer/components/DiffDrawer.tsx');

const SOURCE = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');
const APP = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');

const PATCH = ['diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', '@@ -8,3 +8,3 @@', ' keep', '-const a = 1;', '+const a = 22;', ' end'];

function lines(diff: Partial<Extract<FileDiff, { kind: 'lines' }>> = {}): FileDiff {
  return { kind: 'lines', path: 'a.ts', lines: PATCH, totalLines: PATCH.length, limit: null, notShown: { added: 0, deleted: 0 }, ...diff };
}

function render(diff: FileDiff | null, wrapped = false): string {
  return renderToStaticMarkup(createElement(drawer.FileLines, { expanded: { path: 'a.ts', full: false, diff }, wrapped, onShowFull: () => {} }));
}

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, '').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
}

test('each diff line carries its old and new number as attributes, so the line text and a copy of it hold only the diff line', () => {
  const html = render(lines());
  const rows = [...html.matchAll(/<div class="diff-line line-(\w+)" data-old="(\d*)" data-new="(\d*)"><span class="diff-text">(.*?)<\/span><\/div>/g)].map(([, kind, oldNumber, newNumber, text]) => [kind, oldNumber, newNumber, textOf(text!)]);
  assert.deepEqual(rows, [
    ['hunk', '', '', '@@ -8,3 +8,3 @@'],
    ['context', '8', '8', ' keep'],
    ['deleted', '9', '', '-const a = 1;'],
    ['added', '', '9', '+const a = 22;'],
    ['context', '10', '10', ' end'],
  ]);
  assert.equal(textOf(html), '@@ -8,3 +8,3 @@ keep-const a = 1;+const a = 22; end');
  assert.match(html, /style="--line-number-chars:2"/);
});

test('the changed part of a paired line is its own span, and the wrap choice is a class on the lines', () => {
  const html = render(lines());
  assert.match(html, /-const a = <span class="diff-changed">1<\/span>;/);
  assert.match(html, /\+const a = <span class="diff-changed">22<\/span>;/);
  assert.match(html, /<div class="diff-lines" role="region"/);
  assert.match(render(lines(), true), /<div class="diff-lines wrapped" role="region"/);
});

test('the line numbers are drawn from the attributes by generated content, which a selection never copies, and are not selectable', () => {
  const rule = (selector: string) => {
    const start = CSS.indexOf(`}\n\n${selector} {`);
    assert.notEqual(start, -1, selector);
    return CSS.slice(start + 1, CSS.indexOf('}', start + 1));
  };
  assert.match(rule('.diff-line::before,\n.diff-line::after'), /user-select: none;/);
  assert.match(rule('.diff-line::before'), /content: attr\(data-old\);/);
  assert.match(rule('.diff-line::after'), /content: attr\(data-new\);/);
  assert.match(rule('.diff-lines.wrapped .diff-text'), /white-space: pre-wrap;/);
});

test('a file the guards refuse says why; an empty new file says so', () => {
  assert.match(render({ kind: 'refused', path: 'link.txt', reason: 'The path goes through a symbolic link, so binnacle does not follow it.' }), /<div class="diff-note diff-failed">Not shown: The path goes through a symbolic link, so binnacle does not follow it\.<\/div>/);
  assert.match(render(lines({ lines: [], totalLines: 0 })), /<div class="diff-note">empty file<\/div>/);
  assert.doesNotMatch(SOURCE, /git diff does not list it/);
});

test('[ and ] step to the previous and next listed file, wrapping, and a key with a modifier is left to the menus', () => {
  const key = (value: string, modifiers: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey', boolean>> = {}) => drawer.fileStepForKey({ key: value, metaKey: false, ctrlKey: false, altKey: false, ...modifiers });
  assert.deepEqual([key(']'), key('['), key('j'), key(']', { metaKey: true }), key('[', { altKey: true }), key(']', { ctrlKey: true })], [1, -1, null, null, null, null]);

  const file = (path: string) => ({ path, change: 'diffed', added: 1, deleted: 0, binary: false, bodyStamp: null });
  const summary = { kind: 'read', base: 'refs/heads/main', files: [file('a'), file('b'), file('c')], added: 3, deleted: 0 } as DiffSummary;
  assert.deepEqual(
    [drawer.steppedFilePath(summary, null, 1), drawer.steppedFilePath(summary, null, -1), drawer.steppedFilePath(summary, 'b', 1), drawer.steppedFilePath(summary, 'c', 1), drawer.steppedFilePath(summary, 'a', -1)],
    ['a', 'c', 'c', 'a', 'c'],
  );
  assert.equal(drawer.steppedFilePath({ kind: 'failed', base: null, error: 'x' }, null, 1), null);
  assert.equal(drawer.steppedFilePath(null, null, 1), null);
});

test('the drawer steps from the keyboard and from two header controls, and the stepped-to row scrolls into view and takes focus', () => {
  assert.match(SOURCE, /onKeyDown=\{stepByKey\}/);
  assert.match(SOURCE, /aria-keyshortcuts="\[" [^>]*onClick=\{\(\) => stepFile\(-1\)\}>\n\s+Prev file/);
  assert.match(SOURCE, /aria-keyshortcuts="\]" [^>]*onClick=\{\(\) => stepFile\(1\)\}>\n\s+Next file/);
  assert.match(SOURCE, /openFile\(next\);\n\s+setFocusRequest\(\{ path: next \}\);/);
  assert.match(SOURCE, /row\?\.focus\(\{ preventScroll: true \}\);\n\s+row\?\.scrollIntoView\(\{ block: 'nearest' \}\);/);
});

test('Wrap and Tallest are toggle buttons that announce their state, and Tallest leaves the dragged height to come back to', () => {
  assert.match(SOURCE, /aria-pressed=\{wrapped\}[^>]*onClick=\{\(\) => setWrapped\(\(current\) => !current\)\}>\n\s+Wrap\n/);
  assert.match(SOURCE, /aria-pressed=\{tallest\}[^>]*onClick=\{\(\) => setTallest\(\(current\) => !current\)\}>\n\s+Tallest\n/);
  assert.match(SOURCE, /const height = shownDrawerHeight\(draggedHeight \?\? storedHeight \?\? DRAWER_MIN_PX, tallest, containerHeight\);/);
  assert.match(SOURCE, /const observer = new ResizeObserver\(measure\);\n\s+observer\.observe\(container\);/);
});

test('the dragged height is saved once a drag ends and after the key delay, and read back from the snapshot', () => {
  assert.match(SOURCE, /handle\.removeEventListener\('pointercancel', stop\);\n\s+if \(dragged !== null\) persistHeight\(dragged\);/);
  assert.match(SOURCE, /keyCommitTimer\.current = setTimeout\(\(\) => persistHeight\(next\), KEY_COMMIT_DELAY_MS\);/);
  assert.match(SOURCE, /const persistHeight = \(px: number\) => void api\.setDiffDrawerHeight\(px\);/);
  assert.match(APP, /<DiffDrawer[^>]*storedHeight=\{snapshot\?\.diffDrawerHeight \?\? null\}/);
});

test('the header is a row of buttons: each keeps the inset focus ring, and the showcase clicks the toggle, not the row', () => {
  const insetRing = /\n((?:[^{}\n]+,\n)*[^{}\n]+) \{\n  outline-offset: -2px;\n\}/.exec(CSS);
  assert.ok(insetRing, 'an inset focus ring rule exists');
  assert.ok(insetRing[1]!.split(',\n').includes('.diff-header :focus-visible'), insetRing[1]);
  assert.match(SOURCE, /<div className="diff-header">\n\s+<button type="button" className="diff-toggle"/);
  const capture = readFileSync(new URL('../scripts/showcase/capture.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(capture, /'\.diff-header/);
  assert.match(capture, /clicks: \['\.diff-toggle'\]/);
});

test('Show in Finder sends the worktree id and the listed path, and its refusal is shown under the file', () => {
  assert.match(SOURCE, /const result = await api\.diffShowInFinder\(worktreeId, path\);\n\s+setFinderNote\(result\.ok \? null : \{ path, error: result\.error \}\);/);
  assert.match(SOURCE, /<FileActions path=\{file\.path\} finderError=\{finderNote\?\.path === file\.path \? finderNote\.error : null\}/);
});

test('on a worktree whose folder is gone the drawer says so in one plain line like the other panels, takes no height and never reads or polls', async () => {
  const { DiffDrawer, drawerReadsDiff } = await importTsx<{ DiffDrawer: Component; drawerReadsDiff: (open: boolean, worktreeId: string | null, folderGone: boolean) => boolean }>('src/renderer/components/DiffDrawer.tsx');
  const api = { diffSummary: async () => null, diffFile: async () => null, setDiffDrawerHeight: async () => true, diffShowInFinder: async () => ({ ok: true }) };
  const html = renderToStaticMarkup(createElement(DiffDrawer, { api, worktreeId: 'w2', open: true, folderGone: true, refreshSignal: 0, storedHeight: null, onToggle: () => {} }));
  assert.match(html, /<span>DIFF<\/span>/);
  assert.match(html, /<div class="diff-body placeholder-note">The folder is not there<\/div>/);
  assert.doesNotMatch(html, /role="alert"|diff-failed|could not be read|reading diff|diff-resize|style="height/);

  assert.equal(drawerReadsDiff(true, 'w2', false), true);
  assert.equal(drawerReadsDiff(true, 'w2', true), false);
  assert.equal(drawerReadsDiff(false, 'w2', false), false);
  assert.equal(drawerReadsDiff(true, null, false), false);
  assert.match(SOURCE, /useEffect\(\(\) => \{\n\s+if \(!drawerReadsDiff\(open, worktreeId, folderGone\)\) return;\n\s+void refresh\(\);\n\s+const timer = setInterval\(\(\) => void refresh\(\), DIFF_POLL_MS\);/);
  assert.match(APP, /<DiffDrawer[^>]*folderGone=\{goneFolder !== null\}/);
});
