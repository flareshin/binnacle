import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DIFF_LINE_CAP, patchRows, untrackedPatchLines, type DiffFile, type DiffSummary, type FileDiff } from '../src/shared/diff.ts';
import { DIFF_CONCURRENT_READS as ALL_FILES_CONCURRENT_READS, readLimiter } from '../src/renderer/state/diffReads.ts';
import {
  ALL_FILES_MOUNTED_LIMIT,
  ALL_FILES_ROW_BUDGET,
  bodiesOnRefresh,
  estimatedBody,
  openFileOnRefresh,
  measuredAfterRedraw,
  readsToStart,
  SAME_HEIGHT_PX,
  scrollTopHolding,
  sectionResize,
  sectionsToDrop,
  steppedSectionIndex,
  wantedSections,
  withReadDone,
  withReadsStarted,
  type SectionBody,
} from '../src/renderer/state/diffSections.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const DRAWER = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');
const ALL_FILES = readFileSync(new URL('../src/renderer/components/DiffAllFiles.tsx', import.meta.url), 'utf8');
const LINES = readFileSync(new URL('../src/renderer/components/DiffFileLines.tsx', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');

function cssRule(selector: string): string {
  const start = CSS.indexOf(`\n${selector} {\n`);
  assert.notEqual(start, -1, selector);
  return CSS.slice(start, CSS.indexOf('}', start));
}

function file(path: string, overrides: Partial<DiffFile> = {}): DiffFile {
  return { path, change: 'diffed', stage: 'unstaged', deletion: false, added: 3, deleted: 1, binary: false, bodyStamp: '10:1:1', ...overrides };
}

function summaryOf(files: DiffFile[]): DiffSummary {
  return { kind: 'read', base: 'refs/heads/main', files, added: 0, deleted: 0 };
}

function lines(path: string, count: number): FileDiff {
  return { kind: 'lines', path, lines: Array.from({ length: count }, () => '+x'), totalLines: count, limit: null, notShown: { added: 0, deleted: 0 } };
}

function read(path: string, rows = 10, full = false): SectionBody {
  return { full, diff: lines(path, rows), read: 'done', readId: 1 };
}

const ORDER = Array.from({ length: 192 }, (_unused, index) => `f${index}`);

test('the named limits are small: at most three reads at once, two dozen mounted bodies and a row budget under the 20000-line ceiling twice over', () => {
  assert.equal(ALL_FILES_CONCURRENT_READS, 3);
  assert.equal(ALL_FILES_MOUNTED_LIMIT, 24);
  assert.equal(ALL_FILES_ROW_BUDGET, 40_000);
});

test('only sections near the viewport are wanted, in list order, and past the limit the middle of the near run is kept, or its end at either end of the list', () => {
  assert.deepEqual(wantedSections(ORDER, new Set(['f12', 'f10', 'f11'])), ['f10', 'f11', 'f12']);
  assert.deepEqual(wantedSections(ORDER, new Set(['gone', 'f3'])), ['f3']);
  const ends = (wanted: string[]) => [wanted.length, wanted[0], wanted.at(-1)];
  assert.deepEqual(ends(wantedSections(ORDER, new Set(ORDER.slice(10, 50)))), [ALL_FILES_MOUNTED_LIMIT, 'f18', 'f41']);
  assert.deepEqual(ends(wantedSections(ORDER, new Set(ORDER.slice(0, 40)))), [ALL_FILES_MOUNTED_LIMIT, 'f0', 'f23']);
  assert.deepEqual(ends(wantedSections(ORDER, new Set(ORDER.slice(-40)))), [ALL_FILES_MOUNTED_LIMIT, 'f168', 'f191']);
});

test('every diff read of the renderer waits its turn, so no more than three are asked of main at once', async () => {
  const limited = readLimiter(ALL_FILES_CONCURRENT_READS);
  const answers: Array<() => void> = [];
  let started = 0;
  const read = () =>
    limited(() => {
      started += 1;
      return new Promise<void>((resolve) => answers.push(resolve));
    });
  const reads = Array.from({ length: 5 }, read);
  await Promise.resolve();
  assert.equal(started, 3);
  answers.shift()!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(started, 4);
  while (answers.length > 0) {
    answers.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  await Promise.all(reads);
  assert.equal(started, 5);
  const failing = limited(() => Promise.reject(new Error('main refused')));
  await assert.rejects(failing, /main refused/);
  let afterFailure = false;
  await limited(async () => {
    afterFailure = true;
  });
  assert.equal(afterFailure, true);
});

test('reads start only for wanted sections not read yet or due again, and never past the concurrent limit', () => {
  const bodies = new Map<string, SectionBody>([
    ['f1', read('f1')],
    ['f2', { ...read('f2'), read: 'due' }],
    ['f3', { full: false, diff: null, read: 'reading', readId: 4 }],
  ]);
  assert.deepEqual(readsToStart(['f0', 'f1', 'f2', 'f3', 'f4', 'f5'], bodies, 1), ['f0', 'f2']);
  assert.deepEqual(readsToStart(['f0', 'f2', 'f4'], bodies, ALL_FILES_CONCURRENT_READS), []);
  assert.deepEqual(readsToStart(ORDER.slice(0, 10), new Map(), 0), ['f0', 'f1', 'f2']);
});

test('a read that comes back after its section was dropped, marked due again or read anew changes nothing', () => {
  const started = withReadsStarted(new Map([['f1', read('f1', 5, true)]]), new Map([['f0', 7], ['f1', 8]]));
  assert.deepEqual(started.get('f0'), { full: false, diff: null, read: 'reading', readId: 7 });
  assert.deepEqual(started.get('f1'), { ...read('f1', 5, true), read: 'reading', readId: 8 });
  const done = withReadDone(started, 'f0', 7, lines('f0', 3));
  assert.deepEqual(done.get('f0'), { full: false, diff: lines('f0', 3), read: 'done', readId: 7 });
  assert.equal(withReadDone(started, 'f0', 6, lines('f0', 3)), started);
  assert.equal(withReadDone(started, 'gone', 7, lines('gone', 3)), started);
  const due = new Map([['f0', { ...started.get('f0')!, read: 'due' as const }]]);
  assert.equal(withReadDone(due, 'f0', 7, lines('f0', 3)), due);
});

test('past the mounted limit or the row budget, the bodies farthest from the wanted run go first and a wanted body is never dropped', () => {
  const bodies = new Map(ORDER.slice(0, ALL_FILES_MOUNTED_LIMIT + 2).map((path) => [path, read(path)]));
  assert.deepEqual(sectionsToDrop(ORDER, ['f2', 'f3'], bodies), ['f25', 'f24']);
  assert.deepEqual(sectionsToDrop(ORDER, ['f0'], new Map([['f0', read('f0')], ['f1', read('f1')]])), []);
  const heavy = new Map([
    ['f0', read('f0', 20_000, true)],
    ['f5', read('f5', 19_950, true)],
    ['f9', read('f9', 100)],
  ]);
  assert.deepEqual(sectionsToDrop(ORDER, ['f9'], heavy), ['f0']);
  assert.deepEqual(sectionsToDrop(ORDER, ['f0', 'f5'], new Map([...heavy, ['f6', read('f6', 1)]])), ['f9']);
  assert.deepEqual(sectionsToDrop(['f1'], ['f1'], new Map([['f1', read('f1')], ['filtered', read('filtered')]])), []);
});

test('on refresh a loaded body is kept while its file is unchanged, read again when wanted and changed, dropped when changed off screen or unlisted', () => {
  const before = summaryOf([file('a'), file('b'), file('c'), file('d')]);
  const after = summaryOf([file('a'), file('b', { bodyStamp: '11:2:2' }), file('c', { added: 9 })]);
  const bodies = new Map([
    ['diffed:a', read('a')],
    ['diffed:b', read('b')],
    ['diffed:c', read('c')],
    ['diffed:d', read('d')],
  ]);
  const next = bodiesOnRefresh(bodies, new Set(['diffed:a', 'diffed:b']), before, after);
  assert.deepEqual([...next.keys()], ['diffed:a', 'diffed:b']);
  assert.equal(next.get('diffed:a'), bodies.get('diffed:a'));
  assert.deepEqual(next.get('diffed:b'), { ...read('b'), read: 'due' });
  assert.deepEqual([...bodiesOnRefresh(bodies, new Set(['diffed:a', 'diffed:d']), before, after).keys()], ['diffed:a'], 'a wanted section whose entry is listed no more is dropped');
  assert.equal(bodiesOnRefresh(bodies, new Set(ORDER), before, before).size, 4);
  assert.deepEqual(
    [...bodiesOnRefresh(bodies, new Set(['diffed:a', 'diffed:b', 'diffed:c', 'diffed:d']), before, before).values()].map((body) => body.read),
    ['done', 'done', 'done', 'done'],
  );
});

test('an open preview is kept on refresh when its file is unchanged, like a fully shown one', () => {
  const listed = summaryOf([file('a')]);
  assert.equal(openFileOnRefresh({ key: 'diffed:a', diff: lines('a', 3) }, listed, summaryOf([file('a')])), 'keep');
  assert.equal(openFileOnRefresh({ key: 'diffed:a', diff: null }, listed, summaryOf([file('a')])), 'read');
  assert.equal(openFileOnRefresh({ key: 'diffed:a', diff: lines('a', 3) }, listed, summaryOf([file('a', { deleted: 2 })])), 'read');
  assert.equal(openFileOnRefresh({ key: 'diffed:a', diff: lines('a', 3) }, listed, summaryOf([])), 'close');
});

test('a moved merge base reads an open preview and every loaded section again, even when the counts and stamp of a file stay the same', () => {
  const onMain = summaryOf([file('a'), file('b')]);
  const onRelease: DiffSummary = { ...summaryOf([file('a'), file('b')]), base: 'refs/remotes/origin/release' };
  assert.equal(openFileOnRefresh({ key: 'diffed:a', diff: lines('a', 3) }, onMain, onRelease), 'read');
  const bodies = new Map([
    ['diffed:a', read('a')],
    ['diffed:b', read('b')],
  ]);
  const next = bodiesOnRefresh(bodies, new Set(['diffed:a']), onMain, onRelease);
  assert.deepEqual([...next.entries()], [['diffed:a', { ...read('a'), read: 'due' }]]);
});

test('[ and ] go to the next and previous file header, back to the current header from inside a file, wrapping, and on from a short last file', () => {
  const tops = [0, 300, 900, 1000];
  assert.equal(steppedSectionIndex(tops, 0, 1, null), 1);
  assert.equal(steppedSectionIndex(tops, 450, 1, null), 2);
  assert.equal(steppedSectionIndex(tops, 450, -1, null), 1);
  assert.equal(steppedSectionIndex(tops, 300, -1, null), 0);
  assert.equal(steppedSectionIndex(tops, 0, -1, null), 3);
  assert.equal(steppedSectionIndex(tops, 1000, 1, null), 0);
  assert.equal(steppedSectionIndex(tops, 820, 1, { index: 2, scrollTop: 820 }), 3);
  assert.equal(steppedSectionIndex(tops, 820, -1, { index: 3, scrollTop: 820 }), 2);
  assert.equal(steppedSectionIndex(tops, 500, 1, { index: 3, scrollTop: 820 }), 2);
  assert.equal(steppedSectionIndex([], 0, 1, null), null);
});

test('a section not read yet predicts the rows it will draw: one hunk of counted lines, the 2000-line cut less the four hidden header lines and with its cut note, an untracked file its hunk header and one line, a binary file one note', () => {
  const HIDDEN_HEADER_LINES = 4;
  const oneHunk = ['diff --git a/a b/a', 'index 1..2 100644', '--- a/a', '+++ b/a', '@@ -1,7 +1,9 @@', ' 1', ' 2', ' 3', '-old', '+new', '+new', '+new', ' 4', ' 5', ' 6'];
  assert.deepEqual(estimatedBody(file('a', { added: 3, deleted: 1 })), { kind: 'rows', rows: patchRows(oneHunk).rows.length, cut: false });
  assert.deepEqual(estimatedBody(file('a', { change: 'untracked', stage: 'untracked', added: 0, deleted: 0 })), { kind: 'rows', rows: patchRows(untrackedPatchLines('one line\n')).rows.length, cut: false });
  const lastUncut = DIFF_LINE_CAP - oneHunk.length + 4;
  assert.deepEqual(estimatedBody(file('a', { added: lastUncut, deleted: 0 })), { kind: 'rows', rows: DIFF_LINE_CAP - HIDDEN_HEADER_LINES, cut: false });
  assert.deepEqual(estimatedBody(file('a', { added: lastUncut + 1, deleted: 0 })), { kind: 'rows', rows: DIFF_LINE_CAP - HIDDEN_HEADER_LINES, cut: true });
  assert.deepEqual(estimatedBody(file('a', { added: 30_000, deleted: 0 })), { kind: 'rows', rows: DIFF_LINE_CAP - HIDDEN_HEADER_LINES, cut: true });
  assert.deepEqual(estimatedBody(file('a', { binary: true, added: 0, deleted: 0 })), { kind: 'note' });
});

test('the scroll follows a section that lay wholly above the view, or that crossed the top edge and was filled from its placeholder; a section starting in the view moves nothing', () => {
  const resize = (top: number, before: number, after: number, filled: boolean) => ({ top, before, after, filled });
  assert.equal(scrollTopHolding(1000, []), 1000);
  assert.equal(scrollTopHolding(1000, [resize(200, 100, 177, true)]), 1077, 'wholly above, filled and grown');
  assert.equal(scrollTopHolding(1000, [resize(200, 300, 204, true)]), 904, 'wholly above, filled and shrunk');
  assert.equal(scrollTopHolding(1000, [resize(200, 300, 400, false)]), 1100, 'wholly above, re-read in place');
  assert.equal(scrollTopHolding(1000, [resize(700, 300, 377, false)]), 1077, 'its old bottom at the top edge: nothing of it was on screen, so it was wholly above');
  assert.equal(scrollTopHolding(1000, [resize(701, 300, 377, false)]), 1000, 'its old bottom 1 px into the view: it crossed the edge, and it changed in place');
  assert.equal(scrollTopHolding(1000, [resize(993, 30, 107, true)]), 1077, 'crossing the top edge, filled from its placeholder');
  assert.equal(scrollTopHolding(1000, [resize(993, 30, 107, false)]), 1000, 'crossing the top edge, re-read in place');
  assert.equal(scrollTopHolding(1000, [resize(1000, 30, 107, true)]), 1000, 'starting at the top edge');
  assert.equal(scrollTopHolding(1000, [resize(1300, 30, 107, true)]), 1000, 'in the view');
  assert.equal(scrollTopHolding(1000, [resize(1060, 30, 107, true), resize(200, 100, 150, true)]), 1050, 'tops are read after layout: one that started at 1010, in the view, and was pushed to 1060 by the growth above it is not counted');
  assert.equal(scrollTopHolding(1000, [resize(1040, 30, 50, true), resize(200, 100, 150, true)]), 1070, 'one that started at 990, across the edge, and was pushed to 1040 is counted');
  assert.equal(scrollTopHolding(1000, [resize(950, 100, 300, false), resize(1250, 30, 107, true)]), 1000, 'one pushed into the view by a section re-read in place above it is not counted');
  assert.match(ALL_FILES, /new ResizeObserver\(/);
  assert.match(cssRule('.diff-all-files'), /\n  overflow-anchor: none;/, 'the browser does not adjust the scroll a second time');
});

test('a section drawn at exactly the height its placeholder held is no longer counted as filled when it later grows in place across the top edge', () => {
  const previewHeight = (DIFF_LINE_CAP - 4 + 1) * 19.2 + 24 + 13 + 30;
  const asPlaceholder = { height: previewHeight, placeholder: true };
  const drawnAtSameHeight = measuredAfterRedraw(asPlaceholder, { height: previewHeight, placeholder: false });
  const fullRead = sectionResize(drawnAtSameHeight, { height: 30_000 * 19.2 + 54, placeholder: false }, 0);
  assert.ok(fullRead !== null);
  assert.equal(fullRead.filled, false);
  const atTheCutNote = previewHeight - 300;
  assert.equal(scrollTopHolding(atTheCutNote, [fullRead]), atTheCutNote, 'Show full leaves the reader at the cut note');

  const drawnTaller = measuredAfterRedraw(asPlaceholder, { height: previewHeight + 40, placeholder: false });
  assert.deepEqual(sectionResize(drawnTaller, { height: previewHeight + 40, placeholder: false }, 0), { top: 0, before: previewHeight, after: previewHeight + 40, filled: true }, 'a fill that changes the height is reported by the resize that follows');
  assert.equal(measuredAfterRedraw(undefined, { height: 10, placeholder: false }), undefined, 'a section not measured yet waits for its first measure');
  assert.match(ALL_FILES, /measuredAfterRedraw\(/);
  assert.match(ALL_FILES, /sectionResize\(/);
});

test('Show full file diff in All files leaves the reader at the button, where the newly read lines begin', () => {
  const previewHeight = (DIFF_LINE_CAP - 4) * 19.2 + 24 + 30;
  const atTheButton = previewHeight - 400;
  const fullHeight = 30_000 * 19.2 + 24;
  assert.equal(scrollTopHolding(atTheButton, [{ top: 0, before: previewHeight, after: fullHeight, filled: false }]), atTheButton);
  assert.match(ALL_FILES, /diff-section-placeholder/, 'the hook tells a filled section by its placeholder');
});

test('a cut file and a binary file draw the placeholder shapes of their cut note and their one note', async () => {
  const { DiffAllFiles } = await importTsx<{ DiffAllFiles: Component }>('src/renderer/components/DiffAllFiles.tsx');
  const files = [file('big.ts', { added: 30_000, deleted: 0 }), file('logo.png', { binary: true, added: 0, deleted: 0 })];
  const unfolded = new Map([['diffed:big.ts', false]]);
  const html = renderToStaticMarkup(createElement(DiffAllFiles, { api: { diffFile: async () => null }, worktreeId: 'w1', summary: summaryOf(files), files, folds: unfolded, wrapped: false, finderNote: null, onFold: () => {}, onShowInFinder: () => {} }));
  assert.match(html, new RegExp(`<div class="diff-section-placeholder cut" style="--estimated-rows:${DIFF_LINE_CAP - 4}"></div>`));
  assert.match(html, /<div class="diff-section-placeholder note"><\/div>/);
});

test('a placeholder has the box of what replaces it: the margin, padding, border and row height of the drawn lines, the cut note under a cut file, and one note line for a binary file', () => {
  const lines = cssRule('.diff-lines');
  const placeholder = cssRule('.diff-section-placeholder');
  for (const box of ['margin: 4px 0 10px;', 'border: 1px solid']) {
    assert.ok(lines.includes(box), `.diff-lines ${box}`);
    assert.ok(placeholder.includes(box), `placeholder ${box}`);
  }
  assert.match(lines, /\n  padding: 4px 0;[\s\S]*\n  font-size: 12px;\n  line-height: 1\.6;/);
  assert.match(placeholder, /\n  height: calc\(var\(--estimated-rows\) \* 1\.6 \* 12px \+ 10px\);\n  padding: 4px 6px;/, 'rows of 1.6 × 12px, plus 4px padding and 1px border above and below');
  assert.match(cssRule('.diff-truncated'), /\n  padding: 6px 12px;[\s\S]*\n  border-top: 1px solid/);
  assert.match(cssRule('.diff-section-placeholder.cut'), /\n  height: calc\(\(var\(--estimated-rows\) \+ 1\) \* 1\.6 \* 12px \+ 10px \+ 13px\);/, 'the cut note: one line, 6px padding above and below and a 1px rule');
  assert.ok(CSS.includes('\n.diff-note {\n  color: var(--text-muted);\n  padding: 4px 30px;\n}'));
  assert.match(cssRule('.diff-section-placeholder.note'), /\n  height: calc\(1lh \+ 8px\);\n  margin: 0;\n  padding: 4px 30px;\n  border: 0;/);
});

test('All files draws every listed file under a sticky header with its path, counts and Show in Finder, grouped, and reads no body until it comes near', async () => {
  const { DiffAllFiles } = await importTsx<{ DiffAllFiles: Component }>('src/renderer/components/DiffAllFiles.tsx');
  let reads = 0;
  const api = { diffFile: async () => (reads++, null) };
  const files = [file('src/a.ts', { stage: 'staged' }), file('src/b.ts', { stage: 'partly-staged' }), file('new.txt', { change: 'untracked', stage: 'untracked', added: 0, deleted: 0 })];
  const html = renderToStaticMarkup(createElement(DiffAllFiles, { api, worktreeId: 'w1', summary: summaryOf(files), files, folds: new Map(), wrapped: false, finderNote: null, onFold: () => {}, onShowInFinder: () => {} }));
  assert.equal(reads, 0);
  assert.deepEqual([...html.matchAll(/<h3 class="diff-group-heading">(.*?)<\/h3>/g)].map(([, heading]) => heading!.replace(/<[^>]+>/g, '')), ['Staged 1', 'Unstaged 1 · 1 partly staged', 'Untracked 1']);
  assert.deepEqual([...html.matchAll(/<section class="diff-section" data-key="([^"]+)"/g)].map(([, key]) => key), ['diffed:src/a.ts', 'diffed:src/b.ts', 'untracked:new.txt']);
  assert.match(html, /<header class="diff-section-header"><button type="button" class="diff-section-toggle" aria-expanded="true"><span aria-hidden="true">▾<\/span><span class="diff-file-path"><span class="diff-directory">src\/<\/span>b\.ts<\/span><span class="diff-file-mark">partly staged<\/span><span class="diff-file-count">\+3 −1<\/span><\/button><button type="button" class="link-btn" aria-label="Show in Finder: src\/b\.ts">Show in Finder<\/button><\/header>/);
  assert.match(html, /<div class="diff-section-placeholder" style="--estimated-rows:11"><\/div>/);
  assert.match(html, /<section class="diff-section" data-key="untracked:new\.txt"[^>]*><header[\s\S]*?<\/header><div class="diff-section-placeholder" style="--estimated-rows:2"><\/div><\/section>/);
  assert.doesNotMatch(html, /diff-lines/);
});

test('the Unstaged heading says how many of its files are partly staged, in the list and in All files, so it adds up with the Gate panel staged count; a group with none says only its count', async () => {
  const { DiffAllFiles } = await importTsx<{ DiffAllFiles: Component }>('src/renderer/components/DiffAllFiles.tsx');
  const { DiffFileList } = await importTsx<{ DiffFileList: Component }>('src/renderer/components/DiffFileList.tsx');
  const files = [file('s.ts', { stage: 'staged' }), file('p1.ts', { stage: 'partly-staged' }), file('u.ts', { stage: 'unstaged' }), file('p2.ts', { stage: 'partly-staged' })];
  const headings = (html: string) => [...html.matchAll(/<h3 class="diff-group-heading">(.*?)<\/h3>/g)].map(([, heading]) => heading!.replace(/<[^>]+>/g, ''));
  const list = renderToStaticMarkup(createElement(DiffFileList, { files, expanded: null, wrapped: false, finderNote: null, rowRefs: new Map(), onToggleFile: () => {}, onShowFull: () => {}, onShowInFinder: () => {} }));
  const allFiles = renderToStaticMarkup(createElement(DiffAllFiles, { api: { diffFile: async () => null }, worktreeId: 'w1', summary: summaryOf(files), files, folds: new Map(), wrapped: false, finderNote: null, onFold: () => {}, onShowInFinder: () => {} }));
  for (const html of [list, allFiles]) assert.deepEqual(headings(html), ['Staged 1', 'Unstaged 3 · 2 partly staged']);
  assert.match(cssRule('.diff-group-count'), /\n  text-transform: none;/, 'the count keeps its lower case under the upper-case heading');
});

test('All files reads bodies through one planned call, watches sections with one observer and drops bodies past the limits', () => {
  for (const source of [ALL_FILES, DRAWER]) {
    assert.equal(source.split('api.diffFile(').length - 1, 1);
    assert.match(source, /const diff = await limitedDiffRead\(\(\) => api\.diffFile\(worktreeId, file\.path, file\.change, full\)\);/);
  }
  assert.match(LINES, /export const FileLines = memo\(function FileLines\(/);
  assert.match(cssRule('.diff-section-header'), /\n  position: sticky;\n  top: 0;/);
  assert.match(cssRule('.diff-all-files'), /\n  position: relative;/);
  assert.match(ALL_FILES, /new IntersectionObserver\([\s\S]*?\{ root, rootMargin: ALL_FILES_NEAR_MARGIN \},\n\s+\);/);
  assert.match(ALL_FILES, /const starts = readsToStart\(wanted, bodies, inFlight\.current\);/);
  assert.match(ALL_FILES, /const dropped = sectionsToDrop\(order, wanted, bodies\);/);
  assert.match(ALL_FILES, /bodiesOnRefresh\(current, wantedRef\.current, previous, summary\)/);
});

test('the All files toggle announces its state, and [ and ] scroll between file headers in that view', () => {
  assert.match(DRAWER, /aria-pressed=\{allFiles\}[^>]*onClick=\{\(\) => setAllFiles\(\(current\) => !current\)\}>\n\s+All files\n/);
  assert.match(DRAWER, /if \(allFiles\) \{\n\s+allFilesView\.current\?\.step\(step\);\n\s+return;\n\s+\}/);
});

test('a deleted line has a solid bar like an added line, in its own colour, so a run of deleted lines reads as one unbroken bar', () => {
  assert.match(cssRule('.diff-line'), /\n  border-left: 4px solid transparent;/);
  assert.match(cssRule('.line-added'), /\n  border-left-color: var\(--diff-added-bar\);/);
  assert.match(cssRule('.line-deleted'), /\n  border-left-color: var\(--crimson\);/);
  assert.doesNotMatch(cssRule('.line-deleted'), /dotted|background-image/, 'a dotted bar breaks at each line edge and looks unlike the added bar');
});

test('two measures of one section that differ by less than half a pixel are one height, so a zoomed window reports no resize and a fill at the held height stays told', () => {
  const held = { height: 1000, placeholder: true };
  assert.equal(SAME_HEIGHT_PX, 0.5);
  assert.equal(sectionResize(held, { height: 1000.4, placeholder: false }, 0), null, 'the observer and the layout read round a fractional height differently');
  assert.equal(sectionResize(held, { height: 999.6, placeholder: false }, 0), null);
  assert.deepEqual(sectionResize(held, { height: 1000.6, placeholder: false }, 0), { top: 0, before: 1000, after: 1000.6, filled: true });
  assert.deepEqual(measuredAfterRedraw(held, { height: 1000.4, placeholder: false }), { height: 1000.4, placeholder: false }, 'drawn at the held height: no longer counted as a placeholder');
  assert.equal(measuredAfterRedraw(held, { height: 1000.6, placeholder: false }), held, 'a real change waits for the resize that reports it');
});
