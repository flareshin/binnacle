import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DiffFile, DiffSummary } from '../src/shared/diff.ts';
import { ALL_FILES_FOLD_ROWS, foldAllAction, foldedKeys, foldedText, foldsOf, isFolded, startsFolded, withFolds, withShownFolds, type WorktreeFolds } from '../src/renderer/state/diffFolds.ts';
import { anchoredScrollTop, sectionMinHeight, viewAnchor, wantedSections } from '../src/renderer/state/diffSections.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const ALL_FILES = readFileSync(new URL('../src/renderer/components/DiffAllFiles.tsx', import.meta.url), 'utf8');
const DRAWER = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');

function file(path: string, overrides: Partial<DiffFile> = {}): DiffFile {
  return { path, change: 'diffed', stage: 'unstaged', deletion: false, added: 3, deleted: 1, binary: false, bodyStamp: '10:1:1', ...overrides };
}

function summaryOf(files: DiffFile[]): DiffSummary {
  return { kind: 'read', base: 'refs/heads/main', files, added: 0, deleted: 0 };
}

const BIG = file('big.txt', { added: 2999, deleted: 2999 });
const SMALL = file('src/a.ts');
const ONE_HUNK_FRAME_ROWS = 7;
const ORDER = Array.from({ length: 192 }, (_unused, index) => `f${index}`);

test('a file whose drawn body would pass 400 rows starts folded; an untracked file, whose length is not counted, and a binary file never do', () => {
  assert.equal(ALL_FILES_FOLD_ROWS, 400);
  assert.equal(startsFolded(BIG), true, 'the 1996-line preview of a +2999 −2999 file');
  assert.equal(startsFolded(file('a', { added: ALL_FILES_FOLD_ROWS - ONE_HUNK_FRAME_ROWS, deleted: 0 })), false, 'exactly 400 rows: a hunk header, six context lines and 393 changed lines');
  assert.equal(startsFolded(file('a', { added: ALL_FILES_FOLD_ROWS - ONE_HUNK_FRAME_ROWS + 1, deleted: 0 })), true, '401 rows');
  assert.equal(startsFolded(SMALL), false);
  assert.equal(startsFolded(file('new.log', { change: 'untracked', stage: 'untracked', added: 0, deleted: 0 })), false);
  assert.equal(startsFolded(file('logo.png', { binary: true, added: 0, deleted: 0 })), false);
});

test('a folded header says in words that the file is folded, and names a line count only for the preview of a cut file, whose rows the cut fixes', () => {
  assert.equal(foldedText(BIG), 'folded · 1996-line preview');
  assert.equal(foldedText(file('a', { added: 1, deleted: 0 })), 'folded', 'a one-line change draws 3 rows with git’s default context, not the 8 an estimate would claim');
  assert.equal(foldedText(file('a', { added: 493, deleted: 0 })), 'folded');
  assert.equal(foldedText(file('new.log', { change: 'untracked', stage: 'untracked', added: 0, deleted: 0 })), 'folded');
  assert.equal(foldedText(file('logo.png', { binary: true, added: 0, deleted: 0 })), 'folded');
});

test('a file is folded as it was first shown, kept per worktree and path across refreshes, and forgotten once it is no longer listed', () => {
  const seen = withShownFolds(new Map(), 'w1', [BIG, SMALL], [BIG, SMALL]);
  assert.deepEqual([...foldsOf(seen, 'w1')], [['diffed:big.txt', true], ['diffed:src/a.ts', false]]);
  const opened = withFolds(seen, 'w1', ['diffed:big.txt'], false);
  assert.equal(isFolded(foldsOf(opened, 'w1'), BIG), false, 'the reader unfolded it');

  const grown = file('src/a.ts', { added: 3000, deleted: 0 });
  const lockfile = file('package-lock.json', { added: 5000, deleted: 0 });
  const refreshed = withShownFolds(opened, 'w1', [BIG, grown, lockfile], [BIG, grown, lockfile]);
  assert.deepEqual(
    [...foldsOf(refreshed, 'w1')],
    [['diffed:big.txt', false], ['diffed:src/a.ts', false], ['diffed:package-lock.json', true]],
    'a choice is kept, a file that grew while shown does not fold under the reader, and a new large file starts folded',
  );
  assert.equal(withShownFolds(refreshed, 'w1', [BIG, grown, lockfile], [BIG, grown, lockfile]), refreshed, 'nothing new, nothing changed');

  const filtered = withShownFolds(refreshed, 'w1', [BIG, grown, lockfile, file('later.ts')], [lockfile]);
  assert.deepEqual([...foldsOf(filtered, 'w1').keys()], ['diffed:big.txt', 'diffed:src/a.ts', 'diffed:package-lock.json'], 'a filter neither forgets the files it hides nor decides one it has not shown');
  assert.deepEqual([...foldsOf(withShownFolds(refreshed, 'w1', [lockfile], [lockfile]), 'w1')], [['diffed:package-lock.json', true]]);

  const other = withShownFolds(refreshed, 'w2', [BIG], [BIG]);
  assert.deepEqual([...foldsOf(other, 'w2')], [['diffed:big.txt', true]], 'another worktree starts from its own defaults');
  assert.equal(foldsOf(other, 'w1'), foldsOf(refreshed, 'w1'), 'and coming back finds the first worktree as it was left');
  assert.equal(isFolded(foldsOf(new Map(), 'w3'), BIG), true, 'a file not recorded yet is folded by its size');
});

test('the fold-all control folds every shown file while any is open, and unfolds them all once every one is folded', () => {
  const files = [BIG, SMALL];
  const folds = foldsOf(withShownFolds(new Map(), 'w1', files, files), 'w1');
  assert.equal(foldAllAction(folds, files), 'fold');
  const all: WorktreeFolds = withFolds(new Map([['w1', folds]]), 'w1', ['diffed:big.txt', 'diffed:src/a.ts'], true);
  assert.equal(foldAllAction(foldsOf(all, 'w1'), files), 'unfold');
  assert.deepEqual([...foldedKeys(foldsOf(all, 'w1'), files)], ['diffed:big.txt', 'diffed:src/a.ts']);
  assert.equal(foldAllAction(new Map(), []), 'fold');
});

test('a folded section is not wanted, and the mounted limit counts only open sections, from the first open one at the top of the list', () => {
  assert.deepEqual(wantedSections(ORDER, new Set(['f10', 'f11', 'f12']), new Set(['f11'])), ['f10', 'f12']);
  const ends = (wanted: string[]) => [wanted.length, wanted[0], wanted.at(-1)];
  assert.deepEqual(ends(wantedSections(ORDER, new Set(ORDER.slice(0, 40)), new Set(['f0', 'f1']))), [24, 'f2', 'f25']);
});

test('a folded section holds no height of its body: neither the placeholder nor the height it last had while open', () => {
  assert.equal(sectionMinHeight({ folded: true, loaded: false }, 38_400), undefined);
  assert.equal(sectionMinHeight({ folded: false, loaded: true }, 38_400), undefined);
  assert.equal(sectionMinHeight({ folded: false, loaded: false }, 38_400), 38_400);
  assert.equal(sectionMinHeight({ folded: false, loaded: false }, undefined), undefined);
});

test('before a fold the drawer notes the first file that reaches below the top of the view and how far into it the view starts; after it, that file is put back the same distance in, or at its header when the fold closed it under the reader', () => {
  const boxes = [
    { key: 'a', top: 0, height: 400, folded: false },
    { key: 'b', top: 400, height: 2000, folded: false },
    { key: 'c', top: 2400, height: 300, folded: false },
  ];
  assert.deepEqual(viewAnchor(boxes, 1000), { key: 'b', offset: 600, folded: false });
  assert.deepEqual(viewAnchor(boxes, 400), { key: 'b', offset: 0, folded: false });
  assert.deepEqual(viewAnchor(boxes.map((box) => ({ ...box, top: box.top + 30 })), 10), { key: 'a', offset: -20, folded: false }, 'the view starts at a group heading above the first file: the file below it is the anchor');
  assert.equal(viewAnchor(boxes, 2700), null, 'no file reaches below the top of the view');
  assert.equal(anchoredScrollTop({ key: 'b', offset: 600, folded: false }, { top: 29, folded: false }), 629, 'a fold above: the same line stays at the top');
  assert.equal(anchoredScrollTop({ key: 'b', offset: 600, folded: false }, { top: 29, folded: true }), 29, 'the reader was inside it: its header comes to the top');
  assert.equal(anchoredScrollTop({ key: 'b', offset: 0, folded: false }, { top: 4321, folded: false }), 4321, 'an unfold above, or of the file itself, keeps its header at the top');
});

test('a file that was already folded at the top of the view stays where it was when another file is unfolded', () => {
  const HEADER = 29;
  const folded = [
    { key: 'f', top: 100, height: HEADER, folded: true },
    { key: 'g', top: 129, height: HEADER, folded: true },
  ];
  const twelveIntoF = viewAnchor(folded, 112)!;
  assert.deepEqual(twelveIntoF, { key: 'f', offset: 12, folded: true });
  assert.equal(anchoredScrollTop(twelveIntoF, { top: 100, folded: true }), 112, 'g unfolds below: the view does not move');
  assert.equal(anchoredScrollTop(twelveIntoF, { top: 100, folded: false }), 112, 'f itself unfolds: its header stays as far in as it was');
});

test('a view that starts on a group heading keeps the heading at the top when the file under it unfolds', () => {
  const HEADING = 35;
  const sections = [
    { key: 'r', top: 0, height: 30, folded: true },
    { key: 's', top: 30 + HEADING, height: 29, folded: true },
  ];
  const atTheHeading = viewAnchor(sections, 30)!;
  assert.deepEqual(atTheHeading, { key: 's', offset: -HEADING, folded: true });
  assert.equal(anchoredScrollTop(atTheHeading, { top: 65, folded: false }), 30, 'Unfold all: s grows below the heading, the heading stays');
  assert.equal(anchoredScrollTop({ key: 's', offset: -HEADING, folded: false }, { top: 65, folded: true }), 30, 'Fold all from a heading above an open file: the heading stays too');
});

test('Fold all and Unfold all over 192 files keep the file at the top of the view at the top', () => {
  const HEADER = 29;
  const open = Array.from({ length: 192 }, (_unused, index) => HEADER + 200 + (index % 7) * 150);
  const topsOf = (heights: readonly number[]) => heights.map((_height, index) => heights.slice(0, index).reduce((sum, height) => sum + height, 0));
  const boxesOf = (heights: readonly number[], folded: boolean) => topsOf(heights).map((top, index) => ({ key: `f${index}`, top, height: heights[index]!, folded }));
  const openTops = topsOf(open);
  const allFolded = open.map(() => HEADER);
  const foldedTops = topsOf(allFolded);
  const insideF149 = openTops[149]! + open[149]! - 60;
  const beforeFold = viewAnchor(boxesOf(open, false), insideF149)!;
  assert.equal(beforeFold.key, 'f149');
  assert.equal(anchoredScrollTop(beforeFold, { top: foldedTops[149]!, folded: true }), foldedTops[149], 'Fold all: f149 has its header at the top');
  const beforeUnfold = viewAnchor(boxesOf(allFolded, true), foldedTops[149]!)!;
  assert.equal(anchoredScrollTop(beforeUnfold, { top: openTops[149]!, folded: false }), openTops[149], 'Unfold all: and keeps it there');
});

test('a fold is kept in place from what was on screen before it, not from resize events after it, so the clamp of a large fold cannot move the place', () => {
  assert.match(DRAWER, /const foldAll = \(folded: boolean\) => \{\n\s+if \(worktreeId === null\) return;\n\s+allFilesView\.current\?\.keepPlace\(\);/);
  assert.match(ALL_FILES, /const foldKeepingPlace = useCallback\(\n\s+\(key: string, folded: boolean\) => \{\n\s+keepPlace\(\);\n\s+onFold\(key, folded\);/);
  assert.match(ALL_FILES, /root\.scrollTop = anchoredScrollTop\(/);
  assert.doesNotMatch(ALL_FILES, /viewTop/);
});

test('a section holds the bottom margin of its drawn lines or placeholder inside its own box, so the height a ResizeObserver reports is all a fold or an unfold moves', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  const start = css.indexOf('\n.diff-section {\n');
  assert.notEqual(start, -1, '.diff-section has a rule');
  assert.match(css.slice(start, css.indexOf('}', start)), /\n  display: flow-root;/, 'without it the 10px bottom margin collapses out of the section and each fold above shifts the view by 10px');
});


test('All files draws a large file folded to its header, says so, reads nothing for it, and offers a button that unfolds it', async () => {
  const { DiffAllFiles } = await importTsx<{ DiffAllFiles: Component }>('src/renderer/components/DiffAllFiles.tsx');
  let reads = 0;
  const render = (folds: Map<string, boolean>) =>
    renderToStaticMarkup(createElement(DiffAllFiles, { api: { diffFile: async () => (reads++, null) }, worktreeId: 'w1', summary: summaryOf([BIG, SMALL]), files: [BIG, SMALL], folds, wrapped: false, finderNote: null, onFold: () => {}, onShowInFinder: () => {} }));
  const html = render(new Map());
  assert.equal(reads, 0);
  assert.match(
    html,
    /<section class="diff-section folded" data-key="diffed:big\.txt" aria-label="big\.txt"><header class="diff-section-header"><button type="button" class="diff-section-toggle" aria-expanded="false"><span aria-hidden="true">▸<\/span><span class="diff-file-path">big\.txt<\/span><span class="diff-file-count">\+2999 −2999<\/span><span class="diff-file-mark">folded · 1996-line preview<\/span><\/button><button type="button" class="link-btn" aria-label="Show in Finder: big\.txt">Show in Finder<\/button><\/header><\/section>/,
  );
  assert.match(html, /<section class="diff-section" data-key="diffed:src\/a\.ts" aria-label="src\/a\.ts"><header class="diff-section-header"><button type="button" class="diff-section-toggle" aria-expanded="true"><span aria-hidden="true">▾<\/span><span class="diff-file-path"><span class="diff-directory">src\/<\/span>a\.ts<\/span><span class="diff-file-count">\+3 −1<\/span><\/button><button type="button" class="link-btn" aria-label="Show in Finder: src\/a\.ts">Show in Finder<\/button><\/header><div class="diff-section-placeholder" style="--estimated-rows:11"><\/div><\/section>/);
  const flipped = render(new Map([['diffed:big.txt', false], ['diffed:src/a.ts', true]]));
  assert.match(flipped, /<section class="diff-section" data-key="diffed:big\.txt"[^>]*><header[\s\S]*?aria-expanded="true"[\s\S]*?<\/header><div class="diff-section-placeholder cut"/);
  assert.match(flipped, /<section class="diff-section folded" data-key="diffed:src\/a\.ts"[^>]*><header[\s\S]*?aria-expanded="false"[\s\S]*?<span class="diff-file-mark">folded<\/span><\/button>[\s\S]*?<\/header><\/section>/);
});

test('the drawer header offers Fold all or Unfold all in All files only, saying what it will do', async () => {
  const { FoldAllControl } = await importTsx<{ FoldAllControl: Component }>('src/renderer/components/DiffAllFiles.tsx');
  const control = (folds: Map<string, boolean>) => renderToStaticMarkup(createElement(FoldAllControl, { files: [BIG, SMALL], folds, onFoldAll: () => {} }));
  assert.match(control(new Map()), /^<button type="button" class="diff-control" data-tip="Fold every shown file to its header\." aria-description="Fold every shown file to its header\.">Fold all<\/button>$/);
  assert.match(control(new Map([['diffed:big.txt', true], ['diffed:src/a.ts', true]])), />Unfold all<\/button>$/);
  assert.match(DRAWER, /\{allFiles && shown\.length > 0 && <FoldAllControl files=\{shown\} folds=\{shownFolds\} onFoldAll=\{foldAll\} \/>\}/, 'no button when the filter matches no file');
  assert.match(DRAWER, /folds=\{shownFolds\}/);
});
