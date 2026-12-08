import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactContent, ArtifactList, ArtifactMeta } from '../src/shared/artifacts.ts';
import { markdownNestsTooDeep } from '../src/renderer/chat/markdown.ts';
import { MarkdownServiceContext } from '../src/renderer/chat/markdownDrawing.ts';
import { LatestRequest, modifiedText, nameParts, sizeText } from '../src/renderer/state/artifactsView.ts';
import { settledMarkdownService } from './helpers/fakeMarkdownWorker.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const { ArtifactsView } = await importTsx<{ ArtifactsView: Component }>('src/renderer/components/ArtifactsPanel.tsx');
const { PanelTabs } = await importTsx<{ PanelTabs: Component }>('src/renderer/components/PanelTabs.tsx');

const NOW = new Date(2026, 11, 8, 15, 30);
const TODAY = new Date(2026, 11, 8, 10, 42).toISOString();
const EARLIER = new Date(2026, 11, 7, 9, 5).toISOString();
const REPORT: ArtifactMeta = { id: `f${'1'.repeat(24)}`, name: 'out/reports/2026-12-08-weekly-summary-of-findings.md', type: 'markdown', bytes: 12_595, modifiedAt: TODAY };
const DATA: ArtifactMeta = { id: `f${'2'.repeat(24)}`, name: 'data.json', type: 'text', bytes: 812, modifiedAt: EARLIER };
const SHOT: ArtifactMeta = { id: `f${'3'.repeat(24)}`, name: 'shot.png', type: 'image', bytes: 2_400_000, modifiedAt: EARLIER };
const LIST: ArtifactList = { kind: 'read', items: [REPORT, DATA, SHOT], more: false };

const BASE = {
  worktreeId: 'w1',
  worktreeName: 'feat-login',
  list: LIST,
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

test('the side panel has three tabs, Artifacts last, with one tab stop on the shown one', () => {
  const html = renderToStaticMarkup(createElement(PanelTabs, { active: 'artifacts', onSelect: () => {} }));
  assert.deepEqual([...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((match) => match[1]), ['Gate', 'Delivery', 'Artifacts']);
  assert.match(html, /role="tab" aria-selected="true" id="panel-tab-artifacts" aria-controls="side-panel" tabindex="0"/);
  assert.match(html, /role="tab" aria-selected="false" id="panel-tab-gate" tabindex="-1"/);
});

test('the list shows one row per file: the name split for a middle cut, its type, size and modified time, and the full path in the tip', () => {
  const html = render();
  assert.match(html, /ARTIFACTS · feat-login/);
  assert.match(html, /<div class="placeholder-note artifact-rule">New or changed documents and images in this worktree show here until they are committed\.<\/div><ul class="artifact-list" aria-label="Result files">/);
  assert.equal((html.match(/class="artifact-row"/g) ?? []).length, 3);
  assert.match(html, /data-tip="out\/reports\/2026-12-08-weekly-summary-of-findings\.md\nmodified 2026-12-08 10:42"/);
  assert.match(html, /<span class="artifact-name-head">out\/reports\/2026-12-08-weekly-summary-of<\/span><span class="artifact-name-tail">-findings\.md<\/span>/);
  assert.match(html, /<span class="artifact-meta">markdown · 12\.3 KB · 10:42<\/span>/);
  assert.match(html, /<span class="artifact-meta">text · 812 B · 2026-12-07<\/span>/);
  assert.match(html, /<span class="artifact-meta">image · 2\.3 MB · 2026-12-07<\/span>/);
  assert.equal((html.match(/tabindex="0"/g) ?? []).length, 1);
  assert.match(html, /class="artifact-row" tabindex="0"[^>]*data-tip="out\/reports/);
  assert.match(html, />Refresh</);
  assert.doesNotMatch(html, /\stitle=/);
});

test('an empty list, a list still reading, a failed list and a list over the cap each say so plainly', () => {
  assert.match(render({ list: { kind: 'read', items: [], more: false } }), /<div class="placeholder-note">No result files yet\. New or changed documents and images in this worktree show here until they are committed\.<\/div>/);
  assert.match(render({ list: null }), /<div class="placeholder-note">reading…<\/div>/);
  assert.match(render({ list: { kind: 'failed', error: 'git status failed: fatal: bad object' } }), /<div class="inline-error artifact-error" role="alert">Files could not be listed: git status failed: fatal: bad object<\/div>/);
  assert.match(render({ list: { ...LIST, more: true } }), /<div class="gp-detail artifact-more">Showing 3 of the changed files, newest first; the rest are not listed\.<\/div>/);
  assert.doesNotMatch(render({ list: { ...LIST, more: true } }), /Showing 200/);
  assert.match(render({ worktreeId: null, worktreeName: null }), /Select a worktree/);
});

test('the detail view has Back, the file name, the unverified line and its own focusable scrolling content', () => {
  const html = detail({ kind: 'text', format: 'text', text: '{"a": 1}', cut: false, stamp: 'stamp-1' }, DATA.name);
  assert.match(html, /<button type="button" class="link-btn artifact-back">Back<\/button>/);
  assert.match(html, /<div class="artifact-detail-name">data\.json<\/div>/);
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
  assert.match(panel, /const rowName = rows\.current\.has\(focusName\) \? focusName : \(rows\.current\.keys\(\)\.next\(\)\.value \?\? null\);\n\s+if \(rowName === null\) refreshButton\.current\?\.focus\(\);/);
  assert.match(panel, /<button type="button" className="link-btn" ref=\{refreshButton\} onClick=\{onRefresh\}>/);
  assert.match(panel, /setFocusName\(openName\);\n\s+onOpenName\(null\);\n\s+setList\(null\);/);
  assert.match(panel, /if \(list === null\) return;\n\s+const rowName/);
});

test('a very long file name scrolls inside its own short box, so the content keeps its room', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.artifact-detail-name \{[^}]*flex: none;[^}]*max-height: 4\.5em;[^}]*overflow-y: auto;/);
});
