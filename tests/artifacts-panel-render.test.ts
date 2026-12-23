import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactContent, ArtifactList, ArtifactMeta } from '../src/shared/artifacts.ts';
import { markdownNestsTooDeep } from '../src/renderer/chat/markdown.ts';
import { MarkdownServiceContext } from '../src/renderer/chat/markdownDrawing.ts';
import { filterFindingFile, folderAndStem, LatestRequest, listFilterFor, modifiedText, nameParts, sizeText } from '../src/renderer/state/artifactsView.ts';
import { withWorktreeText, worktreeText } from '../src/renderer/state/worktreeTexts.ts';
import { MAX_ARTIFACT_FILTER_CHARS } from '../src/shared/artifacts.ts';
import { settledMarkdownService } from './helpers/fakeMarkdownWorker.ts';
import { importTsx } from './helpers/renderTsx.ts';
import { leftWithFocus } from '../src/renderer/state/focusLoss.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const { ArtifactsView } = await importTsx<{ ArtifactsView: Component }>('src/renderer/components/ArtifactsPanel.tsx');
const { PanelTabs } = await importTsx<{ PanelTabs: Component }>('src/renderer/components/PanelTabs.tsx');

const NOW = new Date(2026, 11, 8, 15, 30);
const TODAY = new Date(2026, 11, 8, 10, 42).toISOString();
const EARLIER = new Date(2026, 11, 7, 9, 5).toISOString();
const REPORT: ArtifactMeta = { id: `f${'1'.repeat(24)}`, name: 'out/reports/2026-12-08-weekly-summary-of-findings.md', type: 'markdown', bytes: 12_595, modifiedAt: TODAY };
const DATA: ArtifactMeta = { id: `f${'2'.repeat(24)}`, name: 'data.json', type: 'text', bytes: 812, modifiedAt: EARLIER };
const SHOT: ArtifactMeta = { id: `f${'3'.repeat(24)}`, name: 'shot.png', type: 'image', bytes: 2_400_000, modifiedAt: EARLIER };
const LIST: ArtifactList = { kind: 'read', items: [REPORT, DATA, SHOT], more: false, filter: '' };

const BASE = {
  worktreeId: 'w1',
  worktreeName: 'feat-login',
  list: LIST,
  filter: '',
  onFilter: () => {},
  openName: null,
  content: null,
  now: NOW,
  focusName: null,
  focusBack: false,
  onOpen: () => {},
  onBack: () => {},
  onRefresh: () => {},
  onFocused: () => {},
  onBackFocused: () => {},
};

function render(props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(ArtifactsView, { ...BASE, ...props }));
}

function detail(content: ArtifactContent | null, name = REPORT.name): string {
  const markdown = content?.kind === 'text' && content.format === 'markdown' ? [content.text] : [];
  const view = createElement(ArtifactsView, { ...BASE, openName: name, content });
  return renderToStaticMarkup(createElement(MarkdownServiceContext.Provider, { value: settledMarkdownService(markdown) }, view));
}

const LIVE_MARKUP = /<(script|img|iframe|a|svg|style|object|embed|link|meta|form|input|button class="allow)[\s>/]/i;
const EVENT_ATTRIBUTE = /<[a-z][^>]*\son[a-z]+=/i;

test('the side panel has four tabs, Artifacts then Progress last, with one tab stop on the shown one', () => {
  const html = renderToStaticMarkup(createElement(PanelTabs, { active: 'artifacts', onSelect: () => {} }));
  assert.deepEqual([...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((match) => match[1]), ['Gate', 'Delivery', 'Artifacts', 'Progress']);
  assert.match(html, /role="tab" aria-selected="false" id="panel-tab-progress" tabindex="-1"/);
  assert.match(html, /role="tab" aria-selected="true" id="panel-tab-artifacts" aria-controls="side-panel" tabindex="0"/);
  assert.match(html, /role="tab" aria-selected="false" id="panel-tab-gate" tabindex="-1"/);
});

test('the list shows one row per file: the name split for a middle cut, its type, size and modified time, and the full path in the tip', () => {
  const html = render();
  assert.match(html, /ARTIFACTS · feat-login/);
  assert.match(html, /<\/div><ul class="artifact-list" aria-label="Result files">/);
  assert.match(html, /<\/ul><div class="artifact-rule">New or changed documents and images in this worktree show here until they are committed\.<\/div>$/);
  assert.equal((html.match(/class="artifact-row"/g) ?? []).length, 3);
  assert.match(html, /data-tip="out\/reports\/2026-12-08-weekly-summary-of-findings\.md\nmodified 2026-12-08 10:42"/);
  assert.match(html, /<span class="artifact-name"><span class="artifact-folder">out\/reports\/<\/span><span class="artifact-name-head">2026-12-08-weekly-summary-of<\/span><span class="artifact-name-tail">-findings\.md<\/span>/);
  assert.match(html, /<span class="artifact-meta">markdown · 12\.3 KB · 10:42<\/span>/);
  assert.match(html, /<span class="artifact-meta">text · 812 B · 2026-12-07<\/span>/);
  assert.match(html, /<span class="artifact-meta">image · 2\.3 MB · 2026-12-07<\/span>/);
  assert.equal((html.match(/tabindex="0"/g) ?? []).length, 1);
  assert.match(html, /class="artifact-row" tabindex="0"[^>]*data-tip="out\/reports/);
  assert.match(html, />Refresh</);
  assert.doesNotMatch(html, /\stitle=/);
});

test('an empty list, a list still reading, a failed list and a list over the cap each say so plainly', () => {
  assert.match(render({ list: { kind: 'read', items: [], more: false, filter: '' } }), /<div class="artifact-empty"><div class="gp-plain">No result files yet<\/div><div class="gp-detail">New or changed documents and images in this worktree show here until they are committed\.<\/div><\/div>$/);
  assert.match(render({ list: null }), /<div class="placeholder-note">reading…<\/div>/);
  assert.match(render({ list: { kind: 'failed', error: 'git status failed: fatal: bad object' } }), /<div class="inline-error artifact-error" role="alert">Files could not be listed: git status failed: fatal: bad object<\/div>/);
  assert.match(render({ list: { ...LIST, more: true } }), /<div class="gp-detail artifact-more">Showing 3 of the changed files, newest first; the rest are not listed\. Type part of a name in the filter to find an older one\.<\/div>/);
  assert.doesNotMatch(render({ list: { ...LIST, more: true } }), /Showing 200/);
  assert.match(render({ worktreeId: null, worktreeName: null }), /Select a worktree/);
});

test('the detail view has Back, the file name, the unverified line and its own focusable scrolling content', () => {
  const html = detail({ kind: 'text', format: 'text', text: '{"a": 1}', cut: false, stamp: 'stamp-1' }, DATA.name);
  assert.match(html, /<div class="artifact-toolbar"><button type="button" class="btn-ui artifact-back">Back<\/button><button type="button" class="btn-ui">Refresh<\/button><\/div>/);
  assert.match(html, /<div class="artifact-detail-name">data\.json<\/div>/);
  assert.match(html, /<div class="artifact-detail-name">data\.json<\/div><div class="artifact-meta">text · 812 B · 2026-12-07<\/div><div class="gp-unverified">/);
  assert.match(detail(null), /<div class="artifact-detail-name"><span class="artifact-detail-folder">out\/reports\/<\/span>2026-12-08-weekly-summary-of-findings\.md<\/div>/);
  assert.match(html, /<div class="gp-unverified">Unverified file from the worktree<\/div><div class="artifact-meta">An agent may have written it\. binnacle shows it and decides nothing from it\.<\/div>/);
  assert.match(html, /<pre class="artifact-content artifact-pre" role="region" aria-label="Content of data\.json" tabindex="0">\{&quot;a&quot;: 1\}<\/pre>/);
  assert.doesNotMatch(html, /class="artifact-list"/);
});

test('page source and SVG are escaped text in a pre, never markup; a cut text says so', () => {
  const html = detail({ kind: 'text', format: 'source', text: '<svg onload="alert(1)"><script>alert(2)</script></svg>', cut: true, stamp: 'stamp-1' }, 'chart.svg');
  assert.match(html, /&lt;svg onload=&quot;alert\(1\)&quot;&gt;&lt;script&gt;alert\(2\)&lt;\/script&gt;&lt;\/svg&gt;/);
  assert.doesNotMatch(html, LIVE_MARKUP);
  assert.doesNotMatch(html, EVENT_ATTRIBUTE);
  assert.match(html, /Showing the first 1 MB; the rest of the file is not shown\./);
});

test('hostile markdown renders as inert text: no script, image, frame or link element and no event attribute', () => {
  const hostile = [
    '<script>alert(1)</script>',
    '<img src="x" onerror="alert(1)">',
    '<iframe src="https://evil.example"></iframe>',
    '[Approve](javascript:alert(1))',
    '![pixel](https://evil.example/p.png)',
    'inline <b onclick="x()">bold</b> html',
    '<a href="https://evil.example">click</a>',
  ].join('\n\n');
  const html = detail({ kind: 'text', format: 'markdown', text: hostile, cut: false, stamp: 'stamp-1' });
  assert.doesNotMatch(html, LIVE_MARKUP);
  assert.doesNotMatch(html, EVENT_ATTRIBUTE);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Approve \(javascript:alert\(1\)\)/);
  assert.match(html, /\[image: pixel\] \(https:\/\/evil\.example\/p\.png\)/);
  assert.match(html, /&lt;b onclick=&quot;x\(\)&quot;&gt;/);
});

test('markdown keeps headings, emphasis, inline and fenced code, quotes, lists and rules as their elements', () => {
  const source = '# Title\n\nSome *em* and **strong** with `code`.\n\n```\nnpm test\n```\n\n> quoted\n\n- one\n- two\n\n1. first\n\n---\n';
  const html = detail({ kind: 'text', format: 'markdown', text: source, cut: false, stamp: 'stamp-1' });
  assert.match(html, /<div class="artifact-content artifact-md" role="region" aria-label="Content of [^"]+" tabindex="0"><div class="md">/);
  for (const element of ['<h3 class="md-h3">Title</h3>', '<em class="md-em">em</em>', '<strong class="md-strong">strong</strong>', '<code class="md-code">code</code>', '<pre class="md-pre">npm test</pre>', '<blockquote class="md-blockquote">', '<ul class="md-ul">', '<ol class="md-ol">', '<hr class="md-hr"/>']) {
    assert.ok(html.includes(element), element);
  }
});

test('markdown that nests deeper than the renderer can take is shown as plain text instead of overflowing the stack', () => {
  for (const hostile of ['- '.repeat(5000) + 'x', '1. '.repeat(5000) + 'x', '> - '.repeat(3000) + 'x', '>'.repeat(100_000), `${' '.repeat(4000)}- deep`]) {
    const html = detail({ kind: 'text', format: 'markdown', text: hostile, cut: false, stamp: 'stamp-1' });
    assert.match(html, /<pre class="artifact-content artifact-pre" role="region"/);
    assert.match(html, /Shown as plain text: this markdown is past a limit binnacle sets for drawing it\./);
    assert.doesNotMatch(html, /class="md"/);
  }
});

test('the nesting check counts quote and list markers and the indent before a line\'s text', () => {
  assert.equal(markdownNestsTooDeep(`${'- '.repeat(32)}x`), false);
  assert.equal(markdownNestsTooDeep(`${'- '.repeat(33)}x`), true);
  assert.equal(markdownNestsTooDeep(`${'> '.repeat(32)}x\n${'>'.repeat(33)} x`), true);
  assert.equal(markdownNestsTooDeep(`${' '.repeat(128)}x`), false);
  assert.equal(markdownNestsTooDeep(`${' '.repeat(129)}x`), true);
  assert.equal(markdownNestsTooDeep(`${'\t'.repeat(33)}x`), true);
  assert.equal(markdownNestsTooDeep('# Report\n\n- a\n  - b\n    1. c\n> quoted\n\n2026-12-08 - 3 * 4'), false);
});

test('an image is an img of the data URL main built, fitted on a neutral checker; nothing else in the panel loads a resource', () => {
  const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
  const html = detail({ kind: 'image', mime: 'image/png', dataUrl }, SHOT.name);
  assert.match(html, /<div class="artifact-content artifact-image-frame" role="region" aria-label="Content of shot\.png" tabindex="0"><img class="artifact-image" src="data:image\/png;base64,iVBORw0KGgo=" alt="shot\.png"\/><\/div>/);
  assert.equal((html.match(/<img /g) ?? []).length, 1);
  assert.doesNotMatch(render(), /<img /);
});

test('a refusal and a failure show the exact reason in the inline error style, and a read in progress says reading', () => {
  assert.match(detail({ kind: 'refused', reason: 'The file has more than one hard link.' }), /<div class="inline-error artifact-error" role="alert">Not shown: The file has more than one hard link\.<\/div>/);
  assert.match(detail({ kind: 'failed', error: 'The file could not be read (EACCES)' }), /<div class="inline-error artifact-error" role="alert">Could not be read: The file could not be read \(EACCES\)<\/div>/);
  assert.match(detail(null), /<div class="placeholder-note">reading…<\/div>/);
});

test('sizes, times and the middle cut follow fixed rules', () => {
  assert.equal(sizeText(0), '0 B');
  assert.equal(sizeText(1023), '1023 B');
  assert.equal(sizeText(1536), '1.5 KB');
  assert.equal(sizeText(5 * 1024 * 1024), '5.0 MB');
  assert.equal(modifiedText(TODAY, NOW), '10:42');
  assert.equal(modifiedText(EARLIER, NOW), '2026-12-07');
  assert.equal(modifiedText('nonsense', NOW), '--:--');
  assert.deepEqual(nameParts('docs/report.md'), { head: 'docs/', tail: 'report.md' });
  assert.deepEqual(nameParts('a-very-long-generated-report-name.md'), { head: 'a-very-long-generated-re', tail: 'port-name.md' });
  assert.deepEqual(nameParts('보고서/결과.md'), { head: '보고서/', tail: '결과.md' });
});

test('only the latest request for the still selected worktree is applied', () => {
  const requests = new LatestRequest();
  const first = requests.start('w1');
  const second = requests.start('w1');
  assert.equal(requests.accepts(first, 'w1'), false);
  assert.equal(requests.accepts(second, 'w1'), true);
  assert.equal(requests.accepts(second, 'w2'), false);
  assert.equal(requests.accepts(second, null), false);
});

test('the artifact content and name are selectable inside the main window, and the panel scrolls its content with the themed scrollbar', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  const scoped = /\n\.app-window\n  :is\(\n((?:    [^\n{}]+,?\n)+)  \) \{\n  user-select: text;\n\}/.exec(css);
  const selectable = scoped![1]!.split('\n').map((line) => line.trim().replace(/,$/, ''));
  for (const selector of ['.artifact-content', '.artifact-detail-name']) assert.ok(selectable.includes(selector), selector);
  assert.match(css, /\n\.artifact-content \{[^}]*overflow: auto;/);
});

test('App shows the Artifacts tab through the panel, polls only while its list is shown, and moves focus to Back only when a row was opened, not when the tab is shown again', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /<ArtifactsPanel\n/);
  const panel = readFileSync(new URL('../src/renderer/components/ArtifactsPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /onOpenName\(name\);\n\s+setFocusBack\(true\);/);
  assert.match(panel, /if \(!focusBack\) return;\n\s+backButton\.current\?\.focus\(\);/);
  assert.match(panel, /if \(worktreeId === null \|\| openName !== null\) return;\n\s+const timer = setInterval\(\(\) => void refresh\(null\), ARTIFACTS_POLL_MS\);/);
});

test('in the detail view a failed list shows the list failure, not a claim that the file left the list', () => {
  const html = render({ openName: REPORT.name, list: { kind: 'failed', error: 'git status failed: fatal: bad object' }, content: { kind: 'refused', reason: 'This file is no longer among the new or changed files of this worktree.' } });
  assert.match(html, /<div class="inline-error artifact-error" role="alert">Files could not be listed: git status failed: fatal: bad object<\/div>/);
  assert.doesNotMatch(html, /no longer among/);
  assert.match(html, />Back</);
});

test('Back from a file that left the list moves focus to the first row, or to Refresh when the list is empty, never to the page body', () => {
  const panel = readFileSync(new URL('../src/renderer/components/ArtifactsPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /const rowName = wantedName !== null && rows\.current\.has\(wantedName\) \? wantedName : \(rows\.current\.keys\(\)\.next\(\)\.value \?\? null\);\n\s+if \(rowName === null\) refreshButton\.current\?\.focus\(\);/);
  assert.match(panel, /useEffect\(\(\) => \{\n\s+if \(focusName === null\) return;\n\s+if \(list === null\) return;\n\s+focusRowOrRefresh\(focusName\);\n\s+onFocused\(\);/);
  assert.match(panel, /<button type="button" className="btn-ui" ref=\{refreshButton\} onClick=\{onRefresh\}>/);
  assert.match(panel, /setFocusName\(openName\);\n\s+onOpenName\(null\);\n\s+setList\(null\);/);
});

test('a very long file name scrolls inside its own short box, so the content keeps its room', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.artifact-detail-name \{[^}]*flex: none;[^}]*max-height: 4\.5em;[^}]*overflow-y: auto;/);
});

test('the list has a filter box above it; a filter that matches nothing says so, and a cut filtered list says how to narrow it', () => {
  const html = render({ filter: 'weekly' });
  assert.match(html, /<div class="artifact-toolbar"><input type="search" class="artifact-filter" aria-label="Filter result files by path" placeholder="Filter by path" maxLength="200" spellCheck="false" autoComplete="off" value="weekly"\/><button type="button" class="btn-ui">Refresh<\/button><\/div>/);
  assert.match(render({ filter: 'zzz', list: { kind: 'read', items: [], more: false, filter: 'zzz' } }), /<div class="placeholder-note">No result file path contains &quot;zzz&quot;\.<\/div>/);
  assert.doesNotMatch(render({ filter: 'zzz', list: { kind: 'read', items: [], more: false, filter: 'zzz' } }), /No result files yet/);
  assert.doesNotMatch(render(), /No result files yet|No result file path contains/);
  assert.doesNotMatch(render({ filter: 'a', list: { ...LIST, filter: 'a' } }), /No result files yet|No result file path contains/);
  assert.match(render({ filter: 'notes', list: { ...LIST, more: true, filter: 'notes' } }), /Showing the 3 newest files whose path contains &quot;notes&quot;; the rest are not listed\. Type more of the name to narrow it\./);
  assert.doesNotMatch(detail({ kind: 'text', format: 'text', text: 'x', cut: false, stamp: 's' }, DATA.name), /artifact-filter/);
});

test('a filtered list says how many files match, and says "or more" when main cut the list; an unfiltered or empty list has no count line', async () => {
  const { MAX_LISTED_ARTIFACTS } = await import('../src/shared/artifacts.ts');
  const one = render({ filter: 'data', list: { kind: 'read', items: [DATA], more: false, filter: 'data' } });
  assert.match(one, /<\/div><div class="gp-detail artifact-count" role="status">1 file matches<\/div>/);
  assert.match(render({ filter: 'a', list: { ...LIST, filter: 'a' } }), /<div class="gp-detail artifact-count" role="status">3 files match<\/div>/);
  const atCut = Array.from({ length: MAX_LISTED_ARTIFACTS }, (_, index): ArtifactMeta => ({ ...DATA, id: `f${String(index).padStart(24, '0')}`, name: `notes/${index}.md` }));
  assert.match(render({ filter: 'notes', list: { kind: 'read', items: atCut, more: true, filter: 'notes' } }), /<div class="gp-detail artifact-count" role="status">200 or more files match<\/div>/);
  assert.match(render({ filter: 'notes', list: { ...LIST, more: true, filter: 'notes' } }), /role="status">3 or more files match</);
  assert.doesNotMatch(render(), /artifact-count/);
  assert.doesNotMatch(render({ filter: 'zzz', list: { kind: 'read', items: [], more: false, filter: 'zzz' } }), /artifact-count/);
  assert.doesNotMatch(render({ filter: 'typed', list: LIST }), /artifact-count/);
});

test('the panel sends the typed filter with every list request, the poll and Back included, after a short pause in typing, and the filter outlives the panel', () => {
  const panel = readFileSync(new URL('../src/renderer/components/ArtifactsPanel.tsx', import.meta.url), 'utf8');
  assert.equal(panel.match(/api\.artifactsList\(/g)?.length, 1);
  assert.match(panel, /const listed = await api\.artifactsList\(worktreeId, listFilterFor\(reopen, requestedFilter\.current\)\);/);
  assert.match(panel, /onFilter\(text\);\n\s+requestedFilter\.current = text;\n\s+clearTimeout\(filterTimer\.current\);\n\s+filterTimer\.current = setTimeout\(\(\) => void refresh\(null\), ARTIFACT_FILTER_DELAY_MS\);/);
  assert.match(panel, /const timer = setInterval\(\(\) => void refresh\(null\), ARTIFACTS_POLL_MS\);/);
  assert.match(panel, /const requestedFilter = useRef\(filter\);/);
  assert.match(panel, /requestedFilter\.current = filter;\n\s+\}, \[worktreeId, openName, filter\]\);/);
  assert.match(panel, /useEffect\(\(\) => \{\n\s+clearTimeout\(filterTimer\.current\);\n\s+setList\(null\);/);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const \[artifactFilters, setArtifactFilters\] = useState<WorktreeTexts>\(new Map\(\)\);/);
  assert.match(app, /<ArtifactsPanel\n[\s\S]*?\n\s+filter=\{worktreeText\(artifactFilters, selectedWorktreeId\)\}\n\s+onFilter=\{\(text\) => setArtifactFilters\(\(filters\) => withWorktreeText\(filters, selectedWorktreeId, text\)\)\}/);
});

test('each worktree keeps its own filter, and an empty filter is forgotten', () => {
  const typedInB = withWorktreeText(new Map(), 'B', 'img');
  assert.equal(worktreeText(typedInB, 'A'), '');
  assert.equal(worktreeText(typedInB, 'B'), 'img');
  assert.equal(worktreeText(typedInB, null), '');
  assert.deepEqual([...withWorktreeText(typedInB, 'B', '')], []);
  assert.equal(withWorktreeText(typedInB, null, 'x'), typedInB);
});

test('an open file is looked up by its own path, never by the typed filter, so a filter that hides it cannot report it gone', () => {
  assert.equal(listFilterFor(null, 'img'), 'img');
  assert.equal(listFilterFor('notes/report.md', 'img'), 'notes/report.md');
  const long = `${'d/'.repeat(150)}\u{1F600}report.md`;
  const tail = filterFindingFile(long);
  assert.ok(tail.length <= MAX_ARTIFACT_FILTER_CHARS);
  assert.ok(long.endsWith(tail));
  assert.ok(tail.endsWith('\u{1F600}report.md'));
  const astralAtTheCut = `${'\u{1F600}'.repeat(150)}`;
  const astralTail = filterFindingFile(astralAtTheCut);
  assert.equal(astralTail, '\u{1F600}'.repeat(MAX_ARTIFACT_FILTER_CHARS / 2));
});

test('a row shows the folders of a path apart from the file name, so the name stands out; a file at the top has no folder part', () => {
  assert.deepEqual(folderAndStem('out/reports/2026-12-08-weekly-summary-of'), { folder: 'out/reports/', stem: '2026-12-08-weekly-summary-of' });
  assert.deepEqual(folderAndStem('docs/'), { folder: 'docs/', stem: '' });
  assert.deepEqual(folderAndStem('a-very-long-generated-re'), { folder: '', stem: 'a-very-long-generated-re' });
  const html = render();
  assert.doesNotMatch(html, /<span class="artifact-folder"><\/span>/);
  assert.match(html, /<span class="artifact-name"><span class="artifact-name-head"><\/span><span class="artifact-name-tail">data\.json<\/span>/);
});

test('the toolbar of the Artifacts tab sits under a rule like the first group of the Gate and Delivery tabs, and its filter box and buttons share one height', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.artifact-toolbar \{[^}]*gap: 6px;[^}]*padding: 10px 0 8px;[^}]*border-top: 1px solid var\(--border\);/);
  assert.match(css, /\n\.artifact-filter \{[^}]*min-height: 26px;[^}]*border-radius: var\(--radius-control\);[^}]*background: var\(--bg-app\);[^}]*font-size: 12px;/);
  assert.match(css, /\n\.btn-ui \{\n  min-height: 26px;/);
  assert.match(css, /\n\.artifact-toolbar \.btn-ui \{[^}]*flex-shrink: 0;[^}]*font-size: 12px;/);
  assert.match(css, /\n\.artifact-folder \{[^}]*color: var\(--text-muted\);\n\}/);
  assert.match(css, /\n\.artifact-rule \{[^}]*border-top: 1px solid var\(--border\);[^}]*font-size: 11px;[^}]*color: var\(--text-muted\);/);
});

test('in a narrow row the folders give way before the file name: the folder part shrinks a hundred times as readily and keeps room for its ellipsis', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.artifact-folder \{\n  flex: 0 100 auto;\n  min-width: 2ch;\n  overflow: hidden;\n  text-overflow: ellipsis;\n/);
  assert.match(css, /\n\.artifact-name-head \{\n  flex: 0 1 auto;\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n\}/);
  assert.match(css, /\n\.artifact-name-tail \{\n  flex: 0 0 auto;\n\}/);
});

test('a row whose file leaves the list while it holds keyboard focus hands focus to the first row, or to Refresh when none is left, instead of the page body', () => {
  assert.equal(leftWithFocus(['a.md', 'b.md'], 'gone.md', true), true);
  assert.equal(leftWithFocus([], 'gone.md', true), true);
  assert.equal(leftWithFocus(['a.md', 'b.md'], 'a.md', true), false);
  assert.equal(leftWithFocus(['a.md'], 'gone.md', false), false);
  assert.equal(leftWithFocus(['a.md'], null, true), false);
  const panel = readFileSync(new URL('../src/renderer/components/ArtifactsPanel.tsx', import.meta.url), 'utf8');
  assert.ok(panel.includes("    if (list?.kind !== 'read') return;\n    const listed = list.items.map((item) => item.name);\n    if (!leftWithFocus(listed, heldRow.current, document.activeElement === document.body)) return;\n    heldRow.current = null;\n    focusRowOrRefresh(null);\n  }, [list, focusRowOrRefresh]);\n"));
  assert.ok(panel.includes('                onFocus={() => {\n                  heldRow.current = item.name;\n                  setStopName(item.name);\n                }}\n                onBlur={(event) => {\n                  if (event.currentTarget.isConnected) heldRow.current = null;\n                }}\n'));
  assert.ok(panel.includes('      onFocus={onFocus}\n      onBlur={onBlur}\n'));
});
