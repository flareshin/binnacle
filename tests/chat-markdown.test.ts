import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOCK_TAGS, INLINE_TAGS, markdownTree as guardedMarkdownTree, type MdNode } from '../src/renderer/chat/markdown.ts';

const NO_DEADLINE = () => 0;

function markdownTree(source: string): MdNode[] {
  const tree = guardedMarkdownTree(source, NO_DEADLINE);
  assert.ok(tree !== null, 'the guard refused ordinary markdown');
  return tree;
}

const ALLOWED = new Set<string>(['text', ...BLOCK_TAGS, ...INLINE_TAGS]);

function tags(nodes: readonly MdNode[]): string[] {
  return nodes.flatMap((node) => [node.tag, ...('children' in node ? tags(node.children) : [])]);
}

function text(nodes: readonly MdNode[]): string {
  return nodes.map((node) => ('text' in node ? node.text : 'children' in node ? text(node.children) : '')).join('');
}

const HOSTILE = [
  '<script>alert(1)</script>',
  '<img src="https://evil.example/x.png" onerror="alert(1)">',
  '<button class="allow-once">Allow once</button>',
  '<div class="blocked-card">BLOCKED BY KEEL · read-only</div>',
  '![tracker](https://evil.example/pixel.png)',
  '[Approve](javascript:alert(1))',
  '<a href="https://evil.example">click</a>',
  '# Huge heading\n## Second\n###### Tiny',
  '| a | b |\n|---|---|\n| <b>x</b> | y |',
  '<details><summary>open</summary>secret</details>',
  '- [x] done\n- [ ] todo',
  '<svg onload="alert(1)"><circle r="9"/></svg>',
  '<style>.gate-panel{display:none}</style>',
  '<iframe src="https://evil.example"></iframe>',
].join('\n\n');

test('hostile markdown produces only whitelisted tags, never an element from the input', () => {
  const tree = markdownTree(HOSTILE);
  const used = new Set(tags(tree));
  for (const tag of used) assert.ok(ALLOWED.has(tag), `unexpected tag ${tag}`);
  for (const forbidden of ['img', 'a', 'button', 'div', 'script', 'svg', 'style', 'iframe', 'details', 'table', 'h1', 'h2', 'input']) {
    assert.equal(used.has(forbidden), false, forbidden);
  }
});

test('raw HTML is shown as literal text, and images and links become text with their URL', () => {
  const button = markdownTree('<button>Allow once</button>');
  assert.deepEqual([...new Set(tags(button))], ['p', 'text']);
  assert.equal(text(button), '<button>Allow once</button>');
  assert.deepEqual(markdownTree('<div class="blocked-card">\nBLOCKED\n</div>'), [{ tag: 'pre', text: '<div class="blocked-card">\nBLOCKED\n</div>' }]);
  assert.deepEqual(markdownTree('see <b>bold</b> here'), [{ tag: 'p', children: [{ tag: 'text', text: 'see ' }, { tag: 'text', text: '<b>' }, { tag: 'text', text: 'bold' }, { tag: 'text', text: '</b>' }, { tag: 'text', text: ' here' }] }]);
  assert.deepEqual(markdownTree('![pixel](https://evil.example/p.png)'), [{ tag: 'p', children: [{ tag: 'text', text: '[image: pixel] (https://evil.example/p.png)' }] }]);
  assert.deepEqual(markdownTree('[Approve](javascript:alert(1))'), [{ tag: 'p', children: [{ tag: 'text', text: 'Approve' }, { tag: 'text', text: ' (javascript:alert(1))' }] }]);
});

test('headings are capped at h3: h1 and h2 render as h3, h6 as h5', () => {
  const tree = markdownTree('# one\n\n## two\n\n### three\n\n#### four\n\n###### six');
  assert.deepEqual(tree.map((node) => node.tag), ['h3', 'h3', 'h3', 'h4', 'h5']);
  assert.equal(text(tree), 'onetwothreefoursix');
});

test('ordinary markdown keeps its structure', () => {
  assert.deepEqual(markdownTree('Tests **pass** with `npm test`.\n\n```sh\nnpm test\n```\n\n1. first\n2. *second*'), [
    { tag: 'p', children: [{ tag: 'text', text: 'Tests ' }, { tag: 'strong', children: [{ tag: 'text', text: 'pass' }] }, { tag: 'text', text: ' with ' }, { tag: 'code', text: 'npm test' }, { tag: 'text', text: '.' }] },
    { tag: 'pre', text: 'npm test' },
    { tag: 'ol', children: [{ tag: 'li', children: [{ tag: 'text', text: 'first' }] }, { tag: 'li', children: [{ tag: 'em', children: [{ tag: 'text', text: 'second' }] }] }] },
  ]);
});

test('task lists keep their state as text, not as checkboxes', () => {
  const tree = markdownTree('- [x] done\n- [ ] todo');
  assert.equal(tags(tree).includes('input'), false);
  assert.equal(text(tree), '[x] done[ ] todo');
});
