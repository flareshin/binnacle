import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ISearchOptions } from '@xterm/addon-search';
import { MENU_ITEMS } from '../src/shared/menu.ts';
import { terminalOptions } from '../src/renderer/terminal/theme.ts';
import { findOptions, matchAfterResults, searchTerminal, stepFromLastMatch, stepTerminalSearch, TERMINAL_FIND_LIMIT, terminalHitText, type MatchSelection, type TerminalSearch } from '../src/renderer/terminal/terminalFind.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { TerminalFindBar } = await importTsx<{ TerminalFindBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/terminal/TerminalFindBar.tsx');
const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

function recordingSearch() {
  const calls: Array<[string, string?, ISearchOptions?]> = [];
  const search: TerminalSearch = {
    findNext: (term, options) => calls.push(['next', term, options]) > 0,
    findPrevious: (term, options) => calls.push(['previous', term, options]) > 0,
    clearDecorations: () => void calls.push(['clear']),
  };
  return { search, calls };
}

test('typing searches forward from the current match with highlighted results; clearing the text removes the highlights', () => {
  const { search, calls } = recordingSearch();
  searchTerminal(search, 'error', true);
  searchTerminal(search, '', true);
  assert.deepEqual(calls, [['next', 'error', findOptions(true, true)], ['clear']]);
  assert.equal(findOptions(true, true).incremental, true);
});

test('next and previous step through the matches, and an empty query steps nowhere', () => {
  const { search, calls } = recordingSearch();
  stepTerminalSearch(search, 'error', 1, false);
  stepTerminalSearch(search, 'error', -1, false);
  stepTerminalSearch(search, '', 1, false);
  assert.deepEqual(calls, [['next', 'error', findOptions(false, false)], ['previous', 'error', findOptions(false, false)]]);
});

function terminalWithSelection(selected: { start: { x: number; y: number }; end: { x: number; y: number } } | undefined) {
  const selects: Array<[number, number, number]> = [];
  let current = selected;
  const terminal: MatchSelection = {
    cols: 80,
    hasSelection: () => current !== undefined,
    getSelectionPosition: () => current,
    select: (column, row, length) => {
      selects.push([column, row, length]);
      current = { start: { x: column, y: row }, end: { x: column + length, y: row } };
    },
  };
  return { terminal, selects };
}

test('a step after a click cleared the selection starts from the match found last, on one line or across a wrapped line, and a selection the user made is left alone', () => {
  const lastMatch = { start: { x: 5, y: 12 }, end: { x: 9, y: 12 } };
  const cleared = terminalWithSelection(undefined);
  const stepped = recordingSearch();
  assert.deepEqual(stepFromLastMatch(stepped.search, cleared.terminal, lastMatch, 'zeta', 1, true), { start: { x: 5, y: 12 }, end: { x: 9, y: 12 } });
  assert.deepEqual(cleared.selects, [[5, 12, 4]]);
  assert.deepEqual(stepped.calls, [['next', 'zeta', findOptions(true, false)]]);

  const wrapped = terminalWithSelection(undefined);
  stepFromLastMatch(recordingSearch().search, wrapped.terminal, { start: { x: 78, y: 3 }, end: { x: 2, y: 4 } }, 'zeta', -1, true);
  assert.deepEqual(wrapped.selects, [[78, 3, 4]]);

  const own = { start: { x: 0, y: 40 }, end: { x: 6, y: 40 } };
  const selected = terminalWithSelection(own);
  assert.deepEqual(stepFromLastMatch(recordingSearch().search, selected.terminal, lastMatch, 'zeta', 1, true), own);
  assert.deepEqual(selected.selects, []);

  const first = terminalWithSelection(undefined);
  assert.equal(stepFromLastMatch(recordingSearch().search, first.terminal, undefined, 'zeta', 1, true), undefined);
  assert.deepEqual(first.selects, []);
});

test('when the addon searches again by itself the remembered match becomes the one it selected, and a search that leaves no selection keeps the remembered one', () => {
  const lastMatch = { start: { x: 5, y: 12 }, end: { x: 9, y: 12 } };
  const newest = { start: { x: 0, y: 30 }, end: { x: 4, y: 30 } };
  assert.deepEqual(matchAfterResults(terminalWithSelection(newest).terminal, lastMatch), newest);
  assert.deepEqual(matchAfterResults(terminalWithSelection(undefined).terminal, lastMatch), lastMatch);
  assert.equal(matchAfterResults(terminalWithSelection(undefined).terminal, undefined), undefined);
});

test('match colours are plain #RRGGBB, as the addon requires, in both schemes, and the active match differs from the others', () => {
  for (const dark of [true, false]) {
    const decorations = findOptions(dark, false).decorations!;
    for (const color of [decorations.matchBackground, decorations.matchOverviewRuler, decorations.activeMatchBorder, decorations.activeMatchColorOverviewRuler]) assert.match(color ?? '', /^#[0-9A-F]{6}$/);
    assert.notEqual(decorations.matchBackground, decorations.activeMatchBorder);
  }
});

test('the result count reads like the chat find bar, and never claims an exact total once the addon stops counting at its limit', () => {
  assert.equal(terminalHitText('', { resultIndex: 0, resultCount: 3 }), '');
  assert.equal(terminalHitText('err', null), '');
  assert.equal(terminalHitText('err', { resultIndex: 1, resultCount: 3 }), '2 of 3');
  assert.equal(terminalHitText('err', { resultIndex: -1, resultCount: 0 }), 'No results');
  assert.equal(terminalHitText('err', { resultIndex: -1, resultCount: 3 }), '3 results', 'no match is selected');
  assert.equal(terminalHitText('err', { resultIndex: -1, resultCount: 1 }), '1 result');
  assert.equal(terminalHitText('err', { resultIndex: 0, resultCount: TERMINAL_FIND_LIMIT }), `1 of ${TERMINAL_FIND_LIMIT} or more`, 'the addon caps resultCount at its highlight limit');
  assert.equal(terminalHitText('err', { resultIndex: -1, resultCount: TERMINAL_FIND_LIMIT }), `${TERMINAL_FIND_LIMIT} or more results`, 'the active match lies past the counted ones');
  const addon = readFileSync(new URL('../node_modules/@xterm/addon-search/lib/addon-search.mjs', import.meta.url), 'utf8');
  assert.match(addon, /updateResults\(t,n\)\{this\._searchResults=t\.slice\(0,n\)\}/);
  assert.match(addon, /let n=-1;this\._selectedDecoration&&\(n=this\.findResultIndex\(this\._selectedDecoration\.match\)\),this\._onDidChangeResults\.fire\(\{resultIndex:n,resultCount:this\._searchResults\.length\}\)/);
});

test('the terminal find bar looks like the chat one, named for the terminal, with previous, next and close', () => {
  const html = renderToStaticMarkup(createElement(TerminalFindBar, { query: 'err', hitText: '2 of 3', canStep: true, focusSignal: 1, onQuery: () => {}, onStep: () => {}, onClose: () => {} }));
  assert.match(html, /^<div class="chat-find terminal-find" role="search"><input type="search" class="chat-find-input" aria-label="Find in terminal" placeholder="Find in terminal" value="err"\/><span class="chat-box-note" aria-live="polite">2 of 3<\/span>/);
  assert.match(html, /aria-label="Previous result" data-tip="Previous result \(Shift\+Enter in the field\)">↑<\/button><button type="button" class="icon-btn" aria-label="Next result" data-tip="Next result \(Enter in the field\)">↓<\/button><button type="button" class="icon-btn" aria-label="Close find" data-tip="Close find \(Escape\)">×<\/button><\/div>$/);
  assert.match(renderToStaticMarkup(createElement(TerminalFindBar, { query: '', hitText: '', canStep: false, focusSignal: 1, onQuery: () => {}, onStep: () => {}, onClose: () => {} })), /aria-label="Previous result" data-tip="[^"]+" disabled="">↑<\/button><button type="button" class="icon-btn" aria-label="Next result" data-tip="[^"]+" disabled="">/);
  const bar = source('src/renderer/terminal/TerminalFindBar.tsx');
  assert.match(bar, /if \(isImeKey\(\{ isComposing: event\.nativeEvent\.isComposing, keyCode: event\.keyCode \}\)\) return;\n\s+if \(event\.key === 'Enter'\) \{\n\s+event\.preventDefault\(\);\n\s+onStep\(event\.shiftKey \? -1 : 1\);\n\s+\} else if \(event\.key === 'Escape'\) \{\n\s+event\.preventDefault\(\);\n\s+onClose\(\);/);
});

test('the find command opens the bar on the visible terminal and searches the kept text again, and closing it clears the highlights and the count and gives focus back to the terminal', () => {
  assert.deepEqual(MENU_ITEMS['find-in-chat'], { label: 'Find…', accelerator: 'CmdOrCtrl+F' });
  const view = source('src/renderer/terminal/TerminalView.tsx');
  assert.match(view, /const openFind = \(\) => \{\n\s+setFindOpen\(true\);\n\s+if \(searchRef\.current\) searchTerminal\(searchRef\.current, findQuery, prefersDark\(\)\);\n\s+rememberMatch\(\);\n\s+\};\n\s+useFocusOnSignal\(findSignal, visible, openFind\);/);
  assert.ok(view.includes("  const rememberMatch = () => {\n    lastMatchRef.current = terminalRef.current?.getSelectionPosition();\n  };"));
  assert.ok(view.includes("    if (searchRef.current) searchTerminal(searchRef.current, query, prefersDark());\n    rememberMatch();\n  };"));
  assert.ok(view.includes("    if (!searchRef.current || !terminalRef.current) return;\n    lastMatchRef.current = stepFromLastMatch(searchRef.current, terminalRef.current, lastMatchRef.current, findQuery, step, prefersDark());"));
  assert.match(view, /const closeFind = \(\) => \{\n\s+setFindOpen\(false\);\n\s+searchRef\.current\?\.clearDecorations\(\);\n\s+lastMatchRef\.current = undefined;\n\s+setFindResults\(null\);\n\s+terminalRef\.current\?\.focus\(\);\n\s+\};/);
  assert.ok(view.includes("    const results = search.onDidChangeResults((changed) => {\n      setFindResults(changed);\n      lastMatchRef.current = matchAfterResults(terminal, lastMatchRef.current);\n    });"));
  assert.match(view, /results\.dispose\(\);/);
  assert.match(source('src/renderer/components/SessionArea.tsx'), /<TerminalView [^\n]*findSignal=\{props\.findSignal\}/);
});

test('every terminal loads the search addon with the highlight limit the count text names, and the measuring terminal does not', () => {
  const opener = source('src/renderer/terminal/openTerminal.ts');
  assert.match(opener, /const search = new SearchAddon\(\{ highlightLimit: TERMINAL_FIND_LIMIT \}\);\n\s+opened\.terminal\.loadAddon\(search\);/);
  const measure = opener.slice(opener.indexOf('export function measureTerminalSize'), opener.indexOf('\n}\n', opener.indexOf('export function measureTerminalSize')));
  assert.doesNotMatch(measure, /Search/);
});

test('the search addon is pinned exactly to the release built with the pinned xterm', () => {
  const manifest = JSON.parse(source('package.json')) as { devDependencies: Record<string, string> };
  assert.equal(manifest.devDependencies['@xterm/addon-search'], '0.16.0');
  assert.equal(manifest.devDependencies['@xterm/xterm'], '6.0.0');
});

test('terminals allow the decoration API, since xterm 6 throws on a highlighted search without it', () => {
  assert.equal(terminalOptions({ fontFamily: 'SF Mono', fontSize: 13, scrollback: 5000, screenReaderMode: false }).allowProposedApi, true);
  const xterm = readFileSync(new URL('../node_modules/@xterm/xterm/lib/xterm.mjs', import.meta.url), 'utf8');
  assert.match(xterm, /registerDecoration\(t\)\{return this\._checkProposedApi\(\)/);
});

test('the chat find bar names its previous, next and close buttons in tooltips, with the same words as the terminal one', async () => {
  const { ChatFindBar } = await importTsx<{ ChatFindBar: FunctionComponent<Record<string, unknown>> }>('src/renderer/chat/ChatFindBar.tsx');
  const html = renderToStaticMarkup(createElement(ChatFindBar, { query: 'err', position: 1, count: 3, focusSignal: 1, onQuery: () => {}, onStep: () => {}, onClose: () => {} }));
  assert.match(html, /aria-label="Previous result" data-tip="Previous result \(Shift\+Enter in the field\)">/);
  assert.match(html, /aria-label="Next result" data-tip="Next result \(Enter in the field\)">/);
  assert.match(html, /aria-label="Close find" data-tip="Close find \(Escape\)">/);
});
