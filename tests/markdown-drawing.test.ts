import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownServiceContext, startMarkdownWorker } from '../src/renderer/chat/markdownDrawing.ts';
import type { MarkdownService } from '../src/renderer/chat/markdownService.ts';
import { markdownHarness, settledMarkdownService } from './helpers/fakeMarkdownWorker.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const { MarkdownView } = await importTsx<{ MarkdownView: Component }>('src/renderer/chat/MarkdownView.tsx');
const { ArtifactsView } = await importTsx<{ ArtifactsView: Component }>('src/renderer/components/ArtifactsPanel.tsx');

const REPO = path.resolve(import.meta.dirname, '..');
const RENDERER_ENTRY = 'src/renderer/main.tsx';
const PARSER = 'src/renderer/chat/markdown.ts';
const WORKER = 'src/renderer/chat/markdown.worker.ts';
const VALUE_IMPORT = /^(?:import|export)\s+(?!type\s)(?:[^'";]*?\s+from\s+)?'([^']+)';/gm;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*([^)]*?)\s*\)/g;
const STRING_LITERAL = /^(['"`])([^'"`$]+)\1$/;
const PLAIN_NOTE = 'Shown as plain text: this markdown is past a limit binnacle sets for drawing it.';
const ORDINARY = '# Title\n\nTests **pass**.\n\n- one\n- two\n';
const REFUSED = `${'- '.repeat(5000)}x`;
const NAME = 'notes.md';

function within(service: MarkdownService, element: ReactNode): string {
  return renderToStaticMarkup(createElement(MarkdownServiceContext.Provider, { value: service }, element));
}

function artifact(service: MarkdownService, text: string): string {
  const content = { kind: 'text', format: 'markdown', text, cut: false, stamp: 'stamp-1' };
  const props = { worktreeId: 'w1', worktreeName: 'main', list: null, openName: NAME, content, now: new Date(), focusName: null, focusBack: false, onOpen() {}, onBack() {}, onRefresh() {}, onFocused() {}, onBackFocused() {} };
  return within(service, createElement(ArtifactsView, props));
}

function importsIn(source: string, file: string): string[] {
  const dynamic = [...source.matchAll(DYNAMIC_IMPORT)].map((match) => STRING_LITERAL.exec(match[1]!)?.[2] ?? `unresolved dynamic import ${match[1]} in ${file}`);
  const specifiers = [...[...source.matchAll(VALUE_IMPORT)].map((match) => match[1]!), ...dynamic];
  return specifiers.map((specifier) => (specifier.startsWith('.') ? path.relative(REPO, path.resolve(REPO, path.dirname(file), specifier)) : specifier));
}

function valueImports(file: string): string[] {
  return importsIn(readFileSync(path.join(REPO, file), 'utf8'), file);
}

test('no module the window loads on its main thread imports the marked lexer: the parser is reached only through the worker URL', () => {
  const reached = new Set<string>();
  const pending = [RENDERER_ENTRY];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (reached.has(file)) continue;
    reached.add(file);
    if (file.startsWith('src/')) pending.push(...valueImports(file).filter((target) => target.startsWith('src/') || target === 'marked' || target.startsWith('unresolved')));
  }
  assert.deepEqual([...reached].filter((file) => file.startsWith('unresolved')), []);
  assert.ok(reached.has('src/renderer/chat/MarkdownView.tsx'));
  assert.ok(reached.has('src/renderer/components/ArtifactsPanel.tsx'));
  assert.ok(reached.has('src/renderer/chat/markdownService.ts'));
  for (const forbidden of [PARSER, WORKER, 'marked']) assert.equal(reached.has(forbidden), false, forbidden);
  const drawing = readFileSync(path.join(REPO, 'src/renderer/chat/markdownDrawing.ts'), 'utf8');
  assert.ok(drawing.includes("new Worker(new URL('./markdown.worker.ts', import.meta.url), { type: 'module' })"));
});

test('the import walk also follows a dynamic import, and a dynamic import it cannot resolve fails the walk', () => {
  const file = 'src/renderer/chat/MarkdownView.tsx';
  assert.deepEqual(importsIn("const parser = await import('./markdown.ts');", file), [PARSER]);
  assert.deepEqual(importsIn('const parser = await import(\n  "marked"\n);', file), ['marked']);
  assert.match(importsIn('const parser = await import(name);', file)[0]!, /^unresolved dynamic import name/);
  assert.deepEqual(importsIn("const url = new URL('./markdown.worker.ts', import.meta.url);", file), []);
});

test('a chat message shows its escaped text at once, and its drawn tree once the worker has answered for that text', () => {
  const waiting = markdownHarness().service;
  assert.equal(within(waiting, createElement(MarkdownView, { source: 'Tests **pass**.' })), '<p class="md-plain">Tests **pass**.</p>');
  const settled = settledMarkdownService(['Tests **pass**.', REFUSED], 'chat');
  assert.equal(within(settled, createElement(MarkdownView, { source: 'Tests **pass**.' })), '<div class="md"><p class="md-p">Tests <strong class="md-strong">pass</strong>.</p></div>');
  assert.equal(within(settled, createElement(MarkdownView, { source: REFUSED })), `<p class="md-plain">${REFUSED}</p>`);
  assert.equal(within(settled, createElement(MarkdownView, { source: '<b>x</b>' })), '<p class="md-plain">&lt;b&gt;x&lt;/b&gt;</p>');
});

test('an artifact shows its text without the plain-text note while it waits, the note only once the markdown is refused, and the drawn tree once it is drawn', () => {
  const waiting = artifact(markdownHarness().service, ORDINARY);
  assert.match(waiting, /<pre class="artifact-content artifact-pre" role="region" aria-label="Content of notes\.md" tabindex="0"># Title/);
  assert.ok(!waiting.includes(PLAIN_NOTE));
  const settled = settledMarkdownService([ORDINARY, REFUSED]);
  const drawn = artifact(settled, ORDINARY);
  assert.match(drawn, /<div class="artifact-content artifact-md" role="region" aria-label="Content of notes\.md" tabindex="0"><div class="md"><h3 class="md-h3">Title<\/h3>/);
  assert.ok(!drawn.includes(PLAIN_NOTE));
  const refused = artifact(settled, REFUSED);
  assert.match(refused, /<pre class="artifact-content artifact-pre"/);
  assert.ok(refused.includes(`<div class="gp-detail">${PLAIN_NOTE}</div>`));
});

test('an artifact is plain with the note when the worker cannot start', () => {
  const broken = markdownHarness(() => {
    throw new Error('no worker');
  }).service;
  broken.watch(ORDINARY, 'artifact', () => {});
  assert.ok(artifact(broken, ORDINARY).includes(PLAIN_NOTE));
});

test('chat messages and artifacts ask the window service through one hook, which subscribes per text and cancels on unmount or a text change', () => {
  const drawing = readFileSync(path.join(REPO, 'src/renderer/chat/markdownDrawing.ts'), 'utf8');
  assert.match(drawing, /const watch = useCallback\(\(onChange: \(\) => void\) => service\.watch\(source, place, onChange\), \[service, source, place\]\);/);
  assert.match(drawing, /return useSyncExternalStore\(watch, snapshot, snapshot\);/);
  const view = readFileSync(path.join(REPO, 'src/renderer/chat/MarkdownView.tsx'), 'utf8');
  assert.ok(view.includes("useMarkdownDrawing(source, 'chat')"));
  const panel = readFileSync(path.join(REPO, 'src/renderer/components/ArtifactsPanel.tsx'), 'utf8');
  assert.ok(panel.includes("useMarkdownDrawing(text, 'artifact', read)"));
  assert.ok(panel.includes('read={content}'));
  assert.match(drawing, /useEffect\(\(\) => \{\n    if \(read !== undefined\) service\.retryNotDrawn\(source, place\);\n  \}, \[service, source, place, read\]\);/);
});

test('the browser adapter starts a module worker from the worker file, passes messages both ways, reports error and message error, and really terminates', (t) => {
  const made: FakeBrowserWorker[] = [];
  class FakeBrowserWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessageerror: (() => void) | null = null;
    readonly posted: unknown[] = [];
    terminated = 0;
    readonly url: URL;
    readonly options: unknown;
    constructor(url: URL, options: unknown) {
      this.url = url;
      this.options = options;
      made.push(this);
    }
    postMessage(message: unknown): void {
      this.posted.push(message);
    }
    terminate(): void {
      this.terminated += 1;
    }
  }
  const globals = globalThis as { Worker?: unknown };
  const previous = globals.Worker;
  globals.Worker = FakeBrowserWorker;
  t.after(() => {
    globals.Worker = previous;
  });
  const messages: unknown[] = [];
  const failures: string[] = [];
  const handle = startMarkdownWorker({ message: (data) => messages.push(data), failed: (reason) => failures.push(reason) });
  const worker = made[0]!;
  assert.equal(made.length, 1);
  assert.ok(worker.url.pathname.endsWith('/src/renderer/chat/markdown.worker.ts'), worker.url.href);
  assert.deepEqual(worker.options, { type: 'module' });
  handle.post({ id: 3, source: 'x' });
  assert.deepEqual(worker.posted, [{ id: 3, source: 'x' }]);
  worker.onmessage!({ data: { kind: 'ready' } });
  assert.deepEqual(messages, [{ kind: 'ready' }]);
  worker.onerror!();
  worker.onmessageerror!();
  assert.deepEqual(failures, ['error', 'messageerror']);
  handle.terminate();
  assert.equal(worker.terminated, 1);
});
