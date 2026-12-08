import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { markdownTree } from '../src/renderer/chat/markdown.ts';
import type { MarkdownReply } from '../src/renderer/chat/markdownService.ts';

const REPO = path.resolve(import.meta.dirname, '..');
const CORPUS = [
  'Tests **pass** with `npm test`.\n\n```sh\nnpm test\n```\n\n1. first\n2. *second*',
  '# one\n\n## two\n\n###### six',
  '<script>alert(1)</script>\n\n[Approve](javascript:alert(1))\n\n![pixel](https://evil.example/p.png)',
  '> quoted\n> - item\n\n- [x] done\n- [ ] todo\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |',
];
const REFUSED = `${'- '.repeat(5000)}x`;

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

test('the worker says it is ready, then answers each request with the same tree markdownTree gives, or null for refused markdown', async () => {
  const worker = await loadWorker();
  assert.deepEqual(worker.replies, [{ kind: 'ready' }]);
  CORPUS.forEach((source, index) => worker.send({ id: index + 1, source }));
  worker.send({ id: 99, source: REFUSED });
  assert.deepEqual(worker.replies.slice(1), [
    ...CORPUS.map((source, index) => ({ kind: 'parsed', id: index + 1, tree: markdownTree(source, () => 0) })),
    { kind: 'parsed', id: 99, tree: null },
  ]);
  for (const reply of worker.replies.slice(1, -1)) assert.notEqual(reply.kind === 'parsed' && reply.tree, null);
});

test('a message that is not a markdown request is an error, not an answer', async () => {
  const worker = await loadWorker();
  for (const data of [null, 'text', { id: '1', source: 'x' }, { id: 1 }]) assert.throws(() => worker.send(data), TypeError);
  assert.equal(worker.replies.length, 1);
});

test('the worker imports only the parser and the reply type: no DOM, fetch, IPC or React', () => {
  const worker = readFileSync(path.join(REPO, 'src/renderer/chat/markdown.worker.ts'), 'utf8');
  assert.deepEqual(
    [...worker.matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[0]),
    ["import { markdownTree } from './markdown.ts';", "import type { MarkdownReply, MarkdownRequest } from './markdownService.ts';"],
  );
  assert.doesNotMatch(worker, /\b(fetch|document|window|importScripts|XMLHttpRequest|binnacle)\b/);
});
