import { parseMarkdown } from './markdown.ts';
import type { MarkdownReply, MarkdownRequest } from './markdownService.ts';

interface MarkdownWorkerScope {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(reply: MarkdownReply): void;
}

const WARM_UP_SAMPLE = [
  '# Warm-up',
  '',
  'A paragraph with *emphasis*, **strong**, ~~gone~~, `code`, a [link](https://example.com) and a [reference][r].',
  '',
  '> quoted',
  '> - item in a quote',
  '',
  '1. one',
  '   - nested',
  '',
  '| a | b |',
  '|---|---|',
  '| 1 | 2 |',
  '',
  '```',
  'code block',
  '```',
  '',
  '[r]: https://example.com',
].join('\n');
const WARM_UP_ROUNDS = 5;
const NO_DEADLINE = () => 0;

const scope = self as unknown as MarkdownWorkerScope;

for (let round = 0; round < WARM_UP_ROUNDS; round++) parseMarkdown(WARM_UP_SAMPLE, NO_DEADLINE);
scope.onmessage = (event) => {
  const request = markdownRequest(event.data);
  scope.postMessage({ kind: 'parsed', id: request.id, parse: parseMarkdown(request.source) });
};
scope.postMessage({ kind: 'ready' });

function markdownRequest(data: unknown): MarkdownRequest {
  const request = (typeof data === 'object' && data !== null ? data : {}) as Partial<Record<keyof MarkdownRequest, unknown>>;
  if (typeof request.id !== 'number' || typeof request.source !== 'string') throw new TypeError('not a markdown request');
  return { id: request.id, source: request.source };
}
