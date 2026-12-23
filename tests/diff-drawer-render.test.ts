import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { listedFileKey, type DiffFile, type DiffSummary, type FileDiff, type ListedFile } from '../src/shared/diff.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
type FileStep = 1 | -1 | null;
const drawer = await importTsx<{
  fileStepForKey: (event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }) => FileStep;
  steppedFile: (files: readonly DiffFile[], current: ListedFile | null, step: 1 | -1) => DiffFile | null;
}>('src/renderer/components/DiffDrawer.tsx');
const { FileLines } = await importTsx<{ FileLines: Component }>('src/renderer/components/DiffFileLines.tsx');

const SOURCE = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');
const LIST = readFileSync(new URL('../src/renderer/components/DiffFileList.tsx', import.meta.url), 'utf8');
const ALL_FILES = readFileSync(new URL('../src/renderer/components/DiffAllFiles.tsx', import.meta.url), 'utf8');
const APP = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');

const PATCH = ['diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', '@@ -8,3 +8,3 @@', ' keep', '-const a = 1;', '+const a = 22;', ' end'];

function lines(diff: Partial<Extract<FileDiff, { kind: 'lines' }>> = {}): FileDiff {
  return { kind: 'lines', path: 'a.ts', lines: PATCH, totalLines: PATCH.length, limit: null, notShown: { added: 0, deleted: 0 }, ...diff };
}

function render(diff: FileDiff | null, wrapped = false): string {
  return renderToStaticMarkup(createElement(FileLines, { diff, wrapped, onShowFull: () => {} }));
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
  assert.match(rule('.diff-file-path'), /white-space: pre-wrap;/, 'a file name keeps its runs of spaces');
});

test('a file the guards refuse says why; an empty new file says so', () => {
  assert.match(render({ kind: 'refused', path: 'link.txt', reason: 'The path goes through a symbolic link, so binnacle does not follow it.' }), /<div class="diff-note diff-failed">Not shown: The path goes through a symbolic link, so binnacle does not follow it\.<\/div>/);
  assert.match(render(lines({ lines: [], totalLines: 0 })), /<div class="diff-note">empty file<\/div>/);
  assert.doesNotMatch(SOURCE, /git diff does not list it/);
});

test('[ and ] step to the previous and next listed file, wrapping, and a key with a modifier is left to the menus', () => {
  const key = (value: string, modifiers: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey', boolean>> = {}) => drawer.fileStepForKey({ key: value, metaKey: false, ctrlKey: false, altKey: false, ...modifiers });
  assert.deepEqual([key(']'), key('['), key('j'), key(']', { metaKey: true }), key('[', { altKey: true }), key(']', { ctrlKey: true })], [1, -1, null, null, null, null]);

  const file = (path: string): DiffFile => ({ path, change: 'diffed', stage: 'unstaged', deletion: false, added: 1, deleted: 0, binary: false, bodyStamp: null });
  const files = [file('a'), file('b'), file('c')];
  const stepped = (current: string | null, step: 1 | -1) => drawer.steppedFile(files, current === null ? null : { path: current, change: 'diffed' }, step)?.path;
  assert.deepEqual([stepped(null, 1), stepped(null, -1), stepped('b', 1), stepped('c', 1), stepped('a', -1)], ['a', 'c', 'c', 'a', 'c']);
  assert.equal(drawer.steppedFile([], null, 1), null);

  const twins = [file('kept.txt'), { ...file('kept.txt'), change: 'untracked' as const, stage: 'untracked' as const }, file('z.txt')];
  assert.equal(drawer.steppedFile(twins, { path: 'kept.txt', change: 'diffed' }, 1), twins[1], 'the untracked entry of the same path is the next file');
  assert.equal(drawer.steppedFile(twins, { path: 'kept.txt', change: 'untracked' }, 1), twins[2]);
});

test('the drawer steps from the keyboard and from two header controls, and the stepped-to row scrolls into view and takes focus', () => {
  assert.match(SOURCE, /onKeyDown=\{stepByKey\}/);
  assert.match(SOURCE, /aria-keyshortcuts="\[" [^>]*onClick=\{\(\) => stepFile\(-1\)\}>\n\s+Prev file/);
  assert.match(SOURCE, /aria-keyshortcuts="\]" [^>]*onClick=\{\(\) => stepFile\(1\)\}>\n\s+Next file/);
  assert.match(SOURCE, /openFile\(next\);\n\s+setFocusRequest\(\{ key: listedFileKey\(next\) \}\);/);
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
  assert.match(LIST, /<FileActions file=\{file\} finderError=\{finderErrorFor\(finderNote, file\.path\)\} onShowInFinder=\{onShowInFinder\} \/>/);
  assert.match(LIST, /<ShowInFinderButton file=\{file\} onShowInFinder=\{onShowInFinder\} \/>/);
  assert.match(ALL_FILES, /<ShowInFinderButton file=\{file\} onShowInFinder=\{onShowInFinder\} \/>/);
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

const listedFile = (path: string, overrides: Partial<DiffFile> = {}): DiffFile => ({ path, change: 'diffed', stage: 'unstaged', deletion: false, added: 5, deleted: 1, binary: false, bodyStamp: '1:2:3', ...overrides });

test('Show in Finder names its file in the accessible name with the visible text kept whole, and is not drawn for a file no longer on disk', async () => {
  const { ShowInFinderButton } = await importTsx<{ ShowInFinderButton: Component }>('src/renderer/components/DiffFileList.tsx');
  const button = (file: DiffFile) => renderToStaticMarkup(createElement(ShowInFinderButton, { file, onShowInFinder: () => {} }));
  assert.equal(button(listedFile('src/a.ts')), '<button type="button" class="link-btn" aria-label="Show in Finder: src/a.ts">Show in Finder</button>');
  assert.equal(button(listedFile('src/‮b.ts')), '<button type="button" class="link-btn" aria-label="Show in Finder: src/[U+202E]b.ts">Show in Finder</button>');
  assert.equal(button(listedFile('gone.txt', { bodyStamp: 'no stat: ENOENT' })), '');
  assert.equal(button(listedFile('was/a/file', { bodyStamp: 'no stat: ENOTDIR' })), '');
  assert.equal(button(listedFile('locked.txt', { bodyStamp: 'no stat: EACCES' })), '<button type="button" class="link-btn" aria-label="Show in Finder: locked.txt">Show in Finder</button>');
  assert.equal(button(listedFile('logo.bin', { binary: true, bodyStamp: null })), '<button type="button" class="link-btn" aria-label="Show in Finder: logo.bin">Show in Finder</button>');
  assert.match(LIST, /\n {4}<button type="button" className="link-btn" aria-label=\{showInFinderLabel\(file\.path\)\} onClick=\{\(\) => onShowInFinder\(file\.path\)\}>\n/);
});

test('a conflicted file says conflicted inside its row button, so a screen reader reads it with the path, and sits under Unstaged', async () => {
  const { DiffFileList } = await importTsx<{ DiffFileList: Component }>('src/renderer/components/DiffFileList.tsx');
  const html = renderToStaticMarkup(createElement(DiffFileList, { files: [listedFile('keep.txt', { stage: 'conflicted' })], expanded: null, wrapped: false, finderNote: null, rowRefs: new Map(), onToggleFile: () => {}, onShowFull: () => {}, onShowInFinder: () => {} }));
  assert.match(html, /<h3 class="diff-group-heading">Unstaged <span class="diff-group-count">1<\/span><\/h3>/);
  assert.match(html, /<button type="button" class="diff-file-row" aria-expanded="false"><span aria-hidden="true">▸<\/span><span class="diff-file-path">keep\.txt<\/span><span class="diff-file-mark">conflicted<\/span><span class="diff-file-count">\+5 −1<\/span><\/button>/);
});

test('a deleted file says deleted inside its row button, beside partly staged when both apply, so a screen reader reads it with the path', async () => {
  const { DiffFileList } = await importTsx<{ DiffFileList: Component }>('src/renderer/components/DiffFileList.tsx');
  const files = [listedFile('gone.txt', { stage: 'staged', deletion: true, added: 0, deleted: 2 }), listedFile('half.txt', { stage: 'partly-staged', deletion: true })];
  const html = renderToStaticMarkup(createElement(DiffFileList, { files, expanded: null, wrapped: false, finderNote: null, rowRefs: new Map(), onToggleFile: () => {}, onShowFull: () => {}, onShowInFinder: () => {} }));
  assert.match(html, /<button type="button" class="diff-file-row" aria-expanded="false"><span aria-hidden="true">▸<\/span><span class="diff-file-path">gone\.txt<\/span><span class="diff-file-mark">deleted<\/span><span class="diff-file-count">\+0 −2<\/span><\/button>/);
  assert.match(html, /<span class="diff-file-path">half\.txt<\/span><span class="diff-file-mark">partly staged · deleted<\/span>/);
});

test('a staged deletion and the untracked file of the same path are two rows: each expands alone and shows its own body', async () => {
  const { DiffFileList } = await importTsx<{ DiffFileList: Component }>('src/renderer/components/DiffFileList.tsx');
  const files = [listedFile('kept.txt', { stage: 'staged', deletion: true, added: 0, deleted: 2 }), listedFile('kept.txt', { change: 'untracked', stage: 'untracked', added: 0, deleted: 0 })];
  const untrackedBody: FileDiff = { kind: 'lines', path: 'kept.txt', lines: ['@@ -0,0 +1 @@', '+kept on disk'], totalLines: 2, limit: null, notShown: { added: 0, deleted: 0 } };
  const html = renderToStaticMarkup(createElement(DiffFileList, { files, expanded: { path: 'kept.txt', change: 'untracked', full: false, diff: untrackedBody }, wrapped: false, finderNote: null, rowRefs: new Map(), onToggleFile: () => {}, onShowFull: () => {}, onShowInFinder: () => {} }));
  assert.deepEqual([...html.matchAll(/aria-expanded="(true|false)"><span aria-hidden="true">.<\/span><span class="diff-file-path">kept\.txt<\/span>/g)].map(([, open]) => open), ['false', 'true']);
  assert.equal(html.split('class="diff-lines').length - 1, 1);
  assert.match(html, /Untracked <span class="diff-group-count">1<\/span><\/h3><ul><li><div class="diff-file-head"><button[^>]*aria-expanded="true"[\s\S]*kept on disk/);
  assert.ok(LIST.includes('    if (row === null) rowRefs.delete(key);\n    else rowRefs.set(key, row);\n'));
  assert.match(LIST, /\n {14}const key = listedFileKey\(file\);\n {14}const isOpen = expanded !== null && listedFileKey\(expanded\) === key;\n {14}return \(\n {16}<li key=\{key\}>\n {18}<div className="diff-file-head">\n {20}<button ref=\{rememberRow\(key\)\}/);
});

test('in All files a staged deletion and the untracked file of the same path are two sections with their own fold and body', async () => {
  const { DiffAllFiles } = await importTsx<{ DiffAllFiles: Component }>('src/renderer/components/DiffAllFiles.tsx');
  const files = [listedFile('kept.txt', { stage: 'staged', deletion: true, added: 0, deleted: 2 }), listedFile('kept.txt', { change: 'untracked', stage: 'untracked', added: 0, deleted: 0 })];
  const summary: DiffSummary = { kind: 'read', base: 'refs/heads/main', files, added: 0, deleted: 2 };
  const html = renderToStaticMarkup(createElement(DiffAllFiles, { api: { diffFile: async () => null }, worktreeId: 'w1', summary, files, folds: new Map([['diffed:kept.txt', true]]), wrapped: false, finderNote: null, onFold: () => {}, onShowInFinder: () => {} }));
  assert.deepEqual([...html.matchAll(/<section class="([^"]+)" data-key="([^"]+)"/g)].map(([, className, key]) => `${className} ${key}`), ['diff-section folded diffed:kept.txt', 'diff-section untracked:kept.txt']);
  assert.match(ALL_FILES, /const file = listed\.get\(key\)!;\n\s+inFlight\.current \+= 1;\n\s+try \{\n\s+const diff = await limitedDiffRead\(\(\) => api\.diffFile\(worktreeId, file\.path, file\.change, full\)\);\n\s+setBodies\(\(current\) => withReadDone\(current, key, readId, diff\)\);/);
  assert.match(ALL_FILES, /body=\{bodies\.get\(key\)\}\n\s+rememberedHeight=\{heights\.get\(key\)\}/);
  assert.match(ALL_FILES, /const showFull = useCallback\(\(\) => onShowFull\(key\), \[onShowFull, key\]\);/);
});

test('All files and the drawer find, observe, anchor, fold and focus a file by its listed key, never by its path alone', async () => {
  for (const line of [
    "  const orderKey = files.map(listedFileKey).join(KEY_SEPARATOR);\n  const order = useMemo(() => (orderKey === '' ? [] : orderKey.split(KEY_SEPARATOR)), [orderKey]);\n",
    '          const key = (entry.target as HTMLElement).dataset.key;\n          return key === undefined ? [] : [{ key, near: entry.isIntersecting, height: entry.boundingClientRect.height }];\n',
    '    const anchored = sections.find((section) => section.dataset.key === anchor.key);\n',
    '      const key = section.dataset.key;\n      return key === undefined ? [] : [{ key, top: section.offsetTop, height: section.offsetHeight, folded: isDrawnFolded(section) }];\n',
    '        <button type="button" className="diff-section-toggle" aria-expanded={!folded} onClick={() => onFold(key, !folded)}>\n',
    '    if (crossing.near) near.add(crossing.key);\n    else near.delete(crossing.key);\n    heights.set(crossing.key, crossing.height);\n',
    '    for (const [key, readId] of started) void readBody(key, bodies.get(key)?.full ?? false, readId);\n',
    '      for (const key of dropped) next.delete(key);\n',
    '  const showFull = useCallback((key: string) => setBodies((current) => withFullRead(current, key)), []);\n',
  ]) {
    assert.ok(ALL_FILES.includes(line), line);
  }
  assert.doesNotMatch(ALL_FILES, /dataset\.path|data-path/);
  assert.ok(SOURCE.includes('    const keys = shown.map(listedFileKey);\n    setFolds((current) => withFolds(current, worktreeId, keys, folded));\n'));
  assert.ok(SOURCE.includes('    (key: string, folded: boolean) => {\n      if (worktreeId !== null) setFolds((current) => withFolds(current, worktreeId, [key], folded));\n    },\n'));

  const { openFileOnRefresh } = await import('../src/renderer/state/diffSections.ts');
  const twins = (stagedDeleted: number): DiffSummary => ({ kind: 'read', base: 'refs/heads/main', files: [listedFile('kept.txt', { stage: 'staged', deletion: true, added: 0, deleted: stagedDeleted }), listedFile('kept.txt', { change: 'untracked', stage: 'untracked', added: 0, deleted: 0 })], added: 0, deleted: stagedDeleted });
  const body: FileDiff = { kind: 'lines', path: 'kept.txt', lines: ['@@ -0,0 +1 @@', '+kept on disk'], totalLines: 2, limit: null, notShown: { added: 0, deleted: 0 } };
  assert.equal(openFileOnRefresh({ key: 'untracked:kept.txt', diff: body }, twins(2), twins(3)), 'keep', 'only the staged entry of the same path changed');
  assert.equal(openFileOnRefresh({ key: 'diffed:kept.txt', diff: body }, twins(2), twins(3)), 'read');
  const untrackedOnly: DiffSummary = { kind: 'read', base: 'refs/heads/main', files: [listedFile('kept.txt', { change: 'untracked', stage: 'untracked', added: 0, deleted: 0 })], added: 0, deleted: 0 };
  const stagedOnly: DiffSummary = { ...untrackedOnly, files: [listedFile('kept.txt', { stage: 'staged', added: 1, deleted: 0 })] };
  assert.equal(openFileOnRefresh({ key: 'untracked:kept.txt', diff: body }, untrackedOnly, stagedOnly), 'close', 'an open untracked file that was staged is listed no more');
});

test('the drawer opens, re-reads and shows in full the listed entry by its path and change, not by its path alone', () => {
  assert.equal(listedFileKey({ path: 'kept.txt', change: 'diffed' }), 'diffed:kept.txt');
  assert.equal(listedFileKey({ path: 'kept.txt', change: 'untracked' }), 'untracked:kept.txt');
  assert.ok(SOURCE.includes('    if (!isExpanded(file)) {\n      openFile(file);\n      return;\n    }\n    setExpanded(null);\n    setFocusRequest({ key: listedFileKey(file) });\n'));
  assert.ok(SOURCE.includes('    if (isExpanded(file)) return;\n    setExpanded({ path: file.path, change: file.change, full: false, diff: null });\n    setFinderNote(null);\n    void readFile(file, false, latestRequest.current);\n'));
  assert.ok(SOURCE.includes('    const row = rowRefs.current.get(focusRequest.key);\n'));
  assert.match(SOURCE, /const isExpanded = \(file: ListedFile\) => expanded !== null && listedFileKey\(expanded\) === listedFileKey\(file\);/);
  assert.match(SOURCE, /if \(latestRequest\.current === request\) setExpanded\(\(current\) => \(current !== null && listedFileKey\(current\) === listedFileKey\(file\) \? \{ \.\.\.current, full, diff \} : current\)\);/);
  assert.match(LIST, /<FileLines diff=\{expanded\.diff\} wrapped=\{wrapped\} onShowFull=\{\(\) => onShowFull\(file\)\} \/>/);
  assert.match(SOURCE, /setExpanded\(\{ path: file\.path, change: file\.change, full: true, diff: expanded\?\.diff \?\? null \}\);\n\s+void readFile\(file, true, latestRequest\.current\);/);
});

test('a summary that could not be read is drawn with its invisible characters as code points', () => {
  assert.match(SOURCE, /\n {8}Diff could not be read: \{withUnseenEscaped\(summary\.error\)\}\n/);
});

test('when an open row closes because its entry is listed no more, focus that was in the row goes to the row of the same path, else the first row', async () => {
  const { rowAfterClose } = await import('../src/renderer/state/diffSections.ts');
  const first = listedFile('a.txt');
  const staged = listedFile('kept.txt', { stage: 'staged' });
  assert.equal(rowAfterClose([first, staged], 'kept.txt'), staged);
  assert.equal(rowAfterClose([first, staged], 'gone.txt'), first);
  assert.equal(rowAfterClose([], 'gone.txt'), null);
  const { focusAfterUnlisting, focusOnRowOrDrawer } = await import('../src/renderer/state/diffSections.ts');
  assert.equal(focusAfterUnlisting([first, staged], null), null, 'no row held focus');
  assert.equal(focusAfterUnlisting([first, staged], { path: staged.path, change: staged.change }), null, 'the focused row is still listed and keeps focus by itself');
  assert.deepEqual(focusAfterUnlisting([first, staged], { path: 'kept.txt', change: 'untracked' }), { key: listedFileKey(staged) }, 'the focused untracked row was staged: the row now shown for its path');
  assert.deepEqual(focusAfterUnlisting([first, staged], { path: 'gone.txt', change: 'untracked' }), { key: listedFileKey(first) });
  assert.deepEqual(focusAfterUnlisting([], { path: 'gone.txt', change: 'untracked' }), { key: null }, 'no row is left: the drawer itself takes the focus');
  assert.equal(focusAfterUnlisting([], null), null);
  assert.deepEqual(focusOnRowOrDrawer(null), { key: null });
  assert.deepEqual(focusOnRowOrDrawer(staged), { key: listedFileKey(staged) });
  assert.ok(SOURCE.includes("    if (focusRequest.key === null) {\n      (drawerRef.current?.querySelector<HTMLElement>('.diff-filter-input') ?? drawerRef.current?.querySelector<HTMLElement>('.diff-toggle'))?.focus();\n      return;\n    }\n"), 'with no row left the filter field takes the focus, else the Diff button');
  const list = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/DiffFileList.tsx', import.meta.url), 'utf8');
  assert.ok(list.includes('<input type="search" className="diff-filter-input"'));
  assert.ok(SOURCE.includes('<button type="button" className="diff-toggle"'));
  assert.ok(SOURCE.includes("    const focusedRow = previous?.kind === 'read' ? focusedRowOf(previous.files) : null;\n"));
  assert.ok(SOURCE.includes('  const focusedRowOf = useCallback((files: readonly DiffFile[]) => files.find((file) => rowRefs.current.get(listedFileKey(file)) === document.activeElement) ?? null, []);\n'));
  const { stepOrigin } = await import('../src/renderer/state/diffSections.ts');
  const openEntry = { path: staged.path, change: staged.change };
  const focusedEntry = { path: first.path, change: first.change };
  assert.equal(stepOrigin([first, staged], openEntry, focusedEntry), openEntry, 'an open file that is shown is where the step starts');
  assert.equal(stepOrigin([first], openEntry, focusedEntry), focusedEntry, 'an open file the filter hides gives way to the focused row');
  assert.equal(stepOrigin([first, staged], null, focusedEntry), focusedEntry);
  assert.equal(stepOrigin([first], openEntry, null), null);
  assert.ok(SOURCE.includes("    if (current === null) {\n      const focus = focusAfterUnlisting(read.kind === 'read' ? shownFiles(read.files, queryRef.current) : [], focusedRow);\n      if (focus !== null) setFocusRequest(focus);\n      return;\n    }\n"));
  const { shownFiles } = await import('../src/renderer/state/diffList.ts');
  const many = [first, ...Array.from({ length: 12 }, (_, index) => listedFile(`b${index}.txt`))];
  assert.equal(rowAfterClose(shownFiles(many, 'b'), 'gone.txt'), many[1], 'the first row the filter shows, not the first listed');
  assert.ok(SOURCE.includes('    summaryRef.current = summary;\n    queryRef.current = query;\n  }, [expanded, summary, query]);\n'));
  assert.ok(
    SOURCE.includes(
      "    const focused = rowRefs.current.get(listedFileKey(closed))?.closest('li')?.contains(document.activeElement) ?? false;\n    setExpanded(null);\n    if (focused) setFocusRequest(focusOnRowOrDrawer(read.kind === 'read' ? rowAfterClose(shownFiles(read.files, queryRef.current), closed.path) : null));\n",
    ),
  );
});

test('the diff header carries its whole text as a tip, since a narrow window cuts the text short', () => {
  assert.ok(SOURCE.includes('  const headerText = drawerHeaderText(open, worktreeId, folderGone, summary);\n'));
  assert.ok(SOURCE.includes('disabled={worktreeId === null} {...tip(headerText)} onClick={onToggle}>\n          <span>{headerText}</span>'));
});

test('a closed diff drawer says DIFF alone, read or not, since it reads only while open; an open one says it is reading until it shows its summary', async () => {
  type HeaderText = (open: boolean, worktreeId: string | null, folderGone: boolean, summary: unknown) => string;
  const { drawerHeaderText } = await importTsx<{ drawerHeaderText: HeaderText }>('src/renderer/components/DiffDrawer.tsx');
  const read = { kind: 'read', base: 'refs/heads/main', added: 1, deleted: 0, files: [], cut: false };
  assert.equal(drawerHeaderText(false, 'w2', false, null), 'DIFF');
  assert.equal(drawerHeaderText(true, 'w2', false, null), 'DIFF · reading diff…');
  assert.equal(drawerHeaderText(false, 'w2', false, read), 'DIFF', 'a closed drawer reads nothing, so the counts it last read may be stale');
  assert.match(drawerHeaderText(true, 'w2', false, read), /^DIFF vs main · /);
  assert.equal(drawerHeaderText(true, null, false, read), 'DIFF');
  assert.equal(drawerHeaderText(true, 'w2', true, read), 'DIFF');
});
