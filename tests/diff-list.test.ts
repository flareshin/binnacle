import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DiffFile } from '../src/shared/diff.ts';
import { DIFF_FILTER_MIN_FILES, filterCountText, filterShown, shownFiles } from '../src/renderer/state/diffList.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const DRAWER = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');
const LIST = readFileSync(new URL('../src/renderer/components/DiffFileList.tsx', import.meta.url), 'utf8');

function file(path: string, stage: DiffFile['stage'] = 'unstaged'): DiffFile {
  return { path, change: stage === 'untracked' ? 'untracked' : 'diffed', stage, deletion: false, added: 2, deleted: 1, binary: false, bodyStamp: null };
}

function manyFiles(count: number): DiffFile[] {
  return Array.from({ length: count }, (_unused, index) => file(`src/part${index}/Module${index}.ts`));
}

test('the filter narrows the listed files by a case-insensitive part of the path, and only once more files are listed than the named number', () => {
  const listed = [...manyFiles(DIFF_FILTER_MIN_FILES), file('docs/README.md'), file('src/Readme.ts')];
  assert.deepEqual(
    shownFiles(listed, 'readme').map((shown) => shown.path),
    ['docs/README.md', 'src/Readme.ts'],
  );
  assert.deepEqual(
    shownFiles(listed, 'PART1/').map((shown) => shown.path),
    ['src/part1/Module1.ts'],
  );
  assert.equal(shownFiles(listed, '').length, listed.length);
  const few = manyFiles(DIFF_FILTER_MIN_FILES);
  assert.equal(shownFiles(few, 'nothing matches this').length, DIFF_FILTER_MIN_FILES);
  assert.equal(filterCountText(2, 192), '2 of 192 files');
  assert.equal(filterCountText(1, 14), '1 of 14 files');
});

test('the filter box is labelled, says how many files match, and Escape clears it', async () => {
  const { DiffFileFilter } = await importTsx<{ DiffFileFilter: Component }>('src/renderer/components/DiffFileList.tsx');
  const html = renderToStaticMarkup(createElement(DiffFileFilter, { query: 'auth', shown: 3, listed: 40, onQuery: () => {} }));
  assert.match(html, /<input type="search" class="diff-filter-input" aria-label="Filter files by path"[^>]*value="auth"/);
  assert.match(html, /<span class="diff-filter-count" aria-live="polite">3 of 40 files<\/span>/);
  assert.match(LIST, /if \(event\.key !== 'Escape' \|\| query === ''\) return;\n\s+event\.preventDefault\(\);\n\s+event\.stopPropagation\(\);\n\s+onQuery\(''\);/);
});

test('[ and ] typed in the filter box are text, not file steps', async () => {
  const { entersText } = await importTsx<{ entersText: (target: unknown) => boolean }>('src/renderer/components/DiffDrawer.tsx');
  assert.equal(entersText({ tagName: 'INPUT' }), true);
  assert.equal(entersText({ tagName: 'TEXTAREA' }), true);
  assert.equal(entersText({ tagName: 'BUTTON' }), false);
  assert.equal(entersText(null), false);
  assert.match(DRAWER, /if \(step === null \|\| !sized \|\| entersText\(event\.target\)\) return;/);
});

test('the drawer filters both views from one list, and the filter shows only past the named number of listed files', () => {
  assert.match(DRAWER, /const shown = useMemo\(\(\) => \(summary\?\.kind === 'read' \? shownFiles\(summary\.files, query\) : \[\]\), \[summary, query\]\);/);
  assert.match(DRAWER, /\{filterVisible && <DiffFileFilter query=\{query\} shown=\{shown\.length\} listed=\{listedCount\} onQuery=\{setQuery\} \/>\}/);
  assert.match(DRAWER, /const filterVisible = sized && filterShown\(listedCount\);/);
  assert.equal(filterShown(DIFF_FILTER_MIN_FILES), false);
  assert.equal(filterShown(DIFF_FILTER_MIN_FILES + 1), true);
  assert.match(DRAWER, /files=\{shown\}/);
  assert.match(DRAWER, /const focusedRow = shown\.find\(\(file\) => rowRefs\.current\.get\(listedFileKey\(file\)\) === document\.activeElement\) \?\? null;\n\s+const next = steppedFile\(shown, expanded \?\? focusedRow, step\);/);
});
