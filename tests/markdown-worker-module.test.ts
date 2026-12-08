import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { MARKDOWN_BUDGET_MS, parseMarkdown } from '../src/renderer/chat/markdown.ts';
import type { MarkdownReply } from '../src/renderer/chat/markdownService.ts';

const REPO = path.resolve(import.meta.dirname, '..');
const NO_DEADLINE = () => 0;
const CORPUS = [
  'Tests **pass** with `npm test`.\n\n```sh\nnpm test\n```\n\n1. first\n2. *second*',
  '# one\n\n## two\n\n###### six',
  '<script>alert(1)</script>\n\n[Approve](javascript:alert(1))\n\n![pixel](https://evil.example/p.png)',
  '> quoted\n> - item\n\n- [x] done\n- [ ] todo\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |',
];
const REFUSED = `${'- '.repeat(5000)}x`;
const AMPLIFIED = (`[r]: <http://e.x/${'a b '.repeat(7500)}>\n\n` + '[a][r]\n\n'.repeat(20000)).slice(0, 96 * 1024);
const AMPLIFIED_FALLBACK_MS = 2000;

function setTheClock(t: TestContext, clock: () => number): void {
  Object.defineProperty(performance, 'now', { value: clock, configurable: true, writable: true });
  t.after(() => {
    delete (performance as { now?: unknown }).now;
  });
}

function stopTheClock(t: TestContext): void {
  setTheClock(t, NO_DEADLINE);
}

async function loadWorker() {
  const replies: MarkdownReply[] = [];
  const scope: { onmessage: ((event: { data: unknown }) => void) | null; postMessage(reply: MarkdownReply): void } = {
    onmessage: null,
    postMessage: (reply) => replies.push(reply),
  };
  const globals = globalThis as { self?: unknown };
  const previous = globals.self;
  globals.self = scope;
  try {
    await import(`../src/renderer/chat/markdown.worker.ts?load=${Math.random()}`);
  } finally {
    globals.self = previous;
  }
  return { replies, send: (data: unknown) => scope.onmessage!({ data }) };
}

test('the worker warms up, says it is ready, then answers each request with the parse markdown.ts gives: drawn, or refused for a refused shape', async (t) => {
  stopTheClock(t);
  const worker = await loadWorker();
  assert.deepEqual(worker.replies, [{ kind: 'ready' }]);
  CORPUS.forEach((source, index) => worker.send({ id: index + 1, source }));
  worker.send({ id: 99, source: REFUSED });
  assert.deepEqual(worker.replies.slice(1), [
    ...CORPUS.map((source, index) => ({ kind: 'parsed', id: index + 1, parse: parseMarkdown(source, NO_DEADLINE) })),
    { kind: 'parsed', id: 99, parse: { kind: 'refused' } },
  ]);
  for (const reply of worker.replies.slice(1, -1)) assert.equal(reply.kind === 'parsed' && reply.parse.kind, 'drawn');
});

test('a parse whose time budget runs out is answered as out of time, not as a refused shape', async (t) => {
  stopTheClock(t);
  const worker = await loadWorker();
  let calls = 0;
  setTheClock(t, () => (calls++ === 0 ? 0 : MARKDOWN_BUDGET_MS + 1));
  worker.send({ id: 1, source: CORPUS[0] });
  assert.deepEqual(worker.replies.at(-1), { kind: 'parsed', id: 1, parse: { kind: 'out_of_time' } });
});

test('one long reference repeated by many links, whose drawn text would be hundreds of megabytes, is refused in the worker before anything is sent', async (t) => {
  stopTheClock(t);
  const worker = await loadWorker();
  const started = Date.now();
  worker.send({ id: 7, source: AMPLIFIED });
  const ms = Date.now() - started;
  assert.deepEqual(worker.replies.at(-1), { kind: 'parsed', id: 7, parse: { kind: 'refused' } });
  assert.ok(ms < AMPLIFIED_FALLBACK_MS, `took ${ms} ms`);
});

test('a message that is not a markdown request is an error, not an answer', async (t) => {
  stopTheClock(t);
  const worker = await loadWorker();
  for (const data of [null, 'text', { id: '1', source: 'x' }, { id: 1 }]) assert.throws(() => worker.send(data), TypeError);
  assert.equal(worker.replies.length, 1);
});

test('the worker imports only the parser and the reply type: no DOM, fetch, IPC or React', () => {
  const worker = readFileSync(path.join(REPO, 'src/renderer/chat/markdown.worker.ts'), 'utf8');
  assert.deepEqual(
    [...worker.matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[0]),
    ["import { parseMarkdown } from './markdown.ts';", "import type { MarkdownReply, MarkdownRequest } from './markdownService.ts';"],
  );
  assert.doesNotMatch(worker, /\b(fetch|document|window|importScripts|XMLHttpRequest|binnacle)\b/);
  assert.doesNotMatch(worker, /\bimport\s*\(/);
});
