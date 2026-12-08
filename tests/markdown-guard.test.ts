import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Lexer, Tokenizer } from 'marked';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MARKDOWN_BUDGET_MS, MAX_INLINE_DELIMITERS, MAX_MARKDOWN_CHARS, STEPS_MARKED_COMPARES_BY_IDENTITY, markdownTree, parseMarkdown, tokenizerWithDeadline, type MdNode } from '../src/renderer/chat/markdown.ts';
import { acceptedTree, MAX_TREE_NODES, MAX_TREE_TEXT_CHARS, treeTextLimit } from '../src/renderer/chat/markdownNodes.ts';
import { MarkdownServiceContext } from '../src/renderer/chat/markdownDrawing.ts';
import { settledMarkdownService } from './helpers/fakeMarkdownWorker.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { MarkdownView } = await importTsx<{ MarkdownView: FunctionComponent<{ source: string }> }>('src/renderer/chat/MarkdownView.tsx');

const KIB = 1024;
const GENEROUS_MS = 5000;
const FALLBACK_MS = 2000;
const NO_DEADLINE = () => 0;
const DELIMITER_RUNS = /[*_~`]+|[[!]|<\?/g;

function delimiterRuns(text: string): number {
  return (text.match(DELIMITER_RUNS) ?? []).length;
}

function timed<T>(work: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = work();
  return { value, ms: performance.now() - start };
}

function paragraphAtTheBound(unit: string): string {
  let paragraph = '';
  while (delimiterRuns(paragraph + unit) <= MAX_INLINE_DELIMITERS) paragraph += unit;
  return paragraph;
}

function paragraphsAtTheBound(unit: string, size: number): string {
  const paragraph = paragraphAtTheBound(unit);
  const copies = Math.floor((size + 2) / (paragraph.length + 2));
  return Array.from({ length: copies }, () => paragraph).join('\n\n');
}

function tags(nodes: readonly MdNode[]): string[] {
  return nodes.flatMap((node) => [node.tag, ...('children' in node ? tags(node.children) : [])]);
}

function ordinaryReport(size: number): string {
  const section = (index: number) =>
    [
      `## Section ${index}: findings for \`src/module${index}.ts\``,
      '',
      `The handler in \`src/module${index}.ts\` reads the request, checks the **account** and writes one log line. It keeps *one* sliding window per account id and returns 429 with a Retry-After header.`,
      '',
      '- the limiter runs before the hash',
      `- \`check()\` throws \`RateLimited\` with the wait in seconds`,
      '- an unknown account is refused before the limiter',
      '',
      '1. read the account',
      '2. check the window',
      '3. verify the password',
      '',
      '```ts',
      'export async function check(account_id: string): Promise<void> {',
      '  const recent_attempts = await store.attempts_since(account_id, now() - WINDOW_MS);',
      '  if (recent_attempts >= MAX_ATTEMPTS) throw new RateLimited(retry_after(recent_attempts));',
      '}',
      '```',
      '',
    ].join('\n');
  let report = '# Weekly review report\n\n';
  for (let index = 1; report.length < size; index++) report += section(index);
  return report.slice(0, size);
}

test(`markdown longer than ${MAX_MARKDOWN_CHARS / KIB} KiB is not drawn, and is refused before any parsing`, () => {
  assert.equal(MAX_MARKDOWN_CHARS, 96 * KIB);
  const atTheBound = 'word '.repeat(MAX_MARKDOWN_CHARS).slice(0, MAX_MARKDOWN_CHARS);
  assert.notEqual(markdownTree(atTheBound, NO_DEADLINE), null);
  assert.equal(markdownTree(`${atTheBound}a`), null);
  const { value, ms } = timed(() => markdownTree('_a'.repeat(128 * KIB)));
  assert.equal(value, null);
  assert.ok(ms < FALLBACK_MS, `took ${ms} ms`);
});

test(`one paragraph, list item, heading or table cell with more than ${MAX_INLINE_DELIMITERS} delimiter runs is not drawn; at the bound it is`, () => {
  assert.equal(MAX_INLINE_DELIMITERS, 48);
  for (const unit of ['_a', '*a', '~a', '`a', '[a', '!a', '!', 'a__', '*_a']) {
    const atBound = paragraphAtTheBound(unit);
    assert.equal(delimiterRuns(atBound), MAX_INLINE_DELIMITERS, unit);
    assert.notEqual(markdownTree(atBound, NO_DEADLINE), null, `${unit} at the bound`);
    assert.equal(markdownTree(`${atBound}${unit}${unit}`), null, `${unit} over the bound`);
  }
  for (const wrapped of [(line: string) => `- ${line}`, (line: string) => `# ${line}`, (line: string) => `| a |\n|---|\n| ${line} |`, (line: string) => `> ${line}`]) {
    assert.equal(markdownTree(wrapped('_a'.repeat(MAX_INLINE_DELIMITERS + 1))), null);
  }
  assert.equal(markdownTree(Array.from({ length: 30 }, () => '_a_a').join('\n')), null);
  assert.notEqual(markdownTree(Array.from({ length: 30 }, () => '- _a_a').join('\n'), NO_DEADLINE), null);
});

test('the hostile inputs the review measured (8 KiB to 256 KiB of _a, *a or ! on one line: 0.16 s to 38 s in marked) fall back within two seconds even on a loaded machine', () => {
  for (const source of ['_a'.repeat(8 * KIB), '*a'.repeat(8 * KIB), '!'.repeat(32 * KIB), '_a'.repeat(32 * KIB), '*a'.repeat(128 * KIB), Array.from({ length: 2048 }, () => '_a'.repeat(16)).join('\n')]) {
    const { value, ms } = timed(() => markdownTree(source));
    assert.equal(value, null, source.slice(0, 20));
    assert.ok(ms < FALLBACK_MS, `${source.slice(0, 8)}… of ${source.length} took ${ms} ms`);
  }
});

test('the worst input under the size and delimiter limits (measured 140 ms to 170 ms at 96 KiB) is parsed within a few seconds even on a loaded machine; it draws unless it passes the node bound, which only *a and `a do at full size', () => {
  const overTheNodeBound: string[] = [];
  for (const unit of ['*_a', '_a', '*a', '!a', 'a__', '[*a', '`a']) {
    const source = paragraphsAtTheBound(unit, MAX_MARKDOWN_CHARS);
    assert.ok(source.length <= MAX_MARKDOWN_CHARS);
    const { value, ms } = timed(() => markdownTree(source, NO_DEADLINE));
    assert.ok(ms < GENEROUS_MS, `${unit} took ${ms} ms`);
    if (value === null) overTheNodeBound.push(unit);
    assert.notEqual(markdownTree(paragraphsAtTheBound(unit, MAX_MARKDOWN_CHARS / 4), NO_DEADLINE), null, `${unit} at a quarter of the size`);
  }
  assert.deepEqual(overTheNodeBound, ['*a', '`a']);
});

test('an ordinary 64 KiB report with headings, lists, paragraphs and snake_case code blocks draws in full', () => {
  const { value, ms } = timed(() => markdownTree(ordinaryReport(64 * KIB), NO_DEADLINE));
  assert.ok(value !== null);
  assert.ok(ms < GENEROUS_MS, `took ${ms} ms`);
  for (const tag of ['h3', 'p', 'ul', 'ol', 'pre', 'code', 'strong', 'em']) assert.ok(tags(value).includes(tag), tag);
});

test('nesting deeper than the renderer takes falls back instead of overflowing the stack', () => {
  for (const source of ['>'.repeat(32 * KIB), '- '.repeat(5000) + 'x', `${' '.repeat(4000)}- deep`]) assert.equal(markdownTree(source), null);
});

test('a line break written as a lone carriage return does not hide deep nesting from the guard', () => {
  for (const lineBreak of ['\n', '\r\n', '\r']) {
    const { value, ms } = timed(() => markdownTree(`a${lineBreak}${'- '.repeat(1000)}x`));
    assert.equal(value, null, JSON.stringify(lineBreak));
    assert.ok(ms < FALLBACK_MS, `${JSON.stringify(lineBreak)} took ${ms} ms`);
  }
});

test('tables whose header widths times their rows pass 16384 cells in all are not drawn, in or out of a quote or list, with rows a tab keeps from being blank, or split over many tables; a table under it is', () => {
  const table = (columns: number, rows: number, lead = '') => `${lead}|${'a|'.repeat(columns)}\n${lead}|${'-|'.repeat(columns)}\n${`${lead}a|\n`.repeat(rows)}`;
  for (const source of [table(4000, 10000), table(2000, 5000), table(200, 100), table(200, 100, '> '), table(200, 100, '- '), `intro\n\n${table(200, 100)}\nafter`]) {
    const { value, ms } = timed(() => markdownTree(source));
    assert.equal(value, null, `${source.length} characters`);
    assert.ok(ms < FALLBACK_MS, `${source.length} characters took ${ms} ms`);
  }
  const wide = `|${'a |'.repeat(200)}\n|${'- |'.repeat(200)}\n`;
  for (const almostBlank of ['\t', '   \t', '\u00a0', '\u000b', '\f']) {
    const refused = timed(() => markdownTree(wide + `${almostBlank}\na\n`.repeat(2000)));
    assert.equal(refused.value, null, JSON.stringify(almostBlank));
    assert.ok(refused.ms < FALLBACK_MS, `${JSON.stringify(almostBlank)} took ${refused.ms} ms`);
  }
  const underTheCap = `${'|'.repeat(101)}\n|${'-|'.repeat(100)}\n${'a\n'.repeat(159)}\n`;
  assert.notEqual(markdownTree(underTheCap, NO_DEADLINE), null);
  const manyTables = timed(() => markdownTree(underTheCap.repeat(Math.floor(MAX_MARKDOWN_CHARS / underTheCap.length))));
  assert.equal(manyTables.value, null);
  assert.ok(manyTables.ms < FALLBACK_MS, `many tables took ${manyTables.ms} ms`);
  const { value, ms } = timed(() => markdownTree(`${table(12, 400)}\n${ordinaryReport(8 * KIB)}`, NO_DEADLINE));
  assert.ok(value !== null);
  assert.ok(ms < GENEROUS_MS, `took ${ms} ms`);
  assert.equal(value[0]?.tag, 'pre');
});

test('a run of more than 1024 characters without a space is not drawn, so a bare link with a long tail cannot stall marked; at the bound it draws quickly', () => {
  for (const tail of [')', '?', '.']) {
    for (const head of ['www.example.com', 'http://a.b']) {
      const { value, ms } = timed(() => markdownTree(head + tail.repeat(MAX_MARKDOWN_CHARS - head.length)));
      assert.equal(value, null, head + tail);
      assert.ok(ms < FALLBACK_MS, `${head}${tail} took ${ms} ms`);
    }
    const run = `www.example.com${tail.repeat(1024 - 'www.example.com'.length)}`;
    const atTheBound = Array.from({ length: Math.floor(MAX_MARKDOWN_CHARS / (run.length + 1)) }, () => run).join(' ');
    const drawn = timed(() => markdownTree(atTheBound, NO_DEADLINE));
    assert.notEqual(drawn.value, null, tail);
    assert.equal(markdownTree(`${run}${tail}`), null, tail);
    assert.ok(drawn.ms < GENEROUS_MS, `${tail} at the bound took ${drawn.ms} ms`);
  }
});

test('a processing-instruction start counts as a delimiter, so a paragraph of them is not scanned to its end from every start', () => {
  for (const source of [`a ${`${'<?'.repeat(512)} `.repeat(95)}`, `a ${'<? '.repeat(30000)}`]) {
    const { value, ms } = timed(() => markdownTree(source));
    assert.equal(value, null, source.slice(0, 12));
    assert.ok(ms < FALLBACK_MS, `${source.slice(0, 12)} took ${ms} ms`);
  }
  assert.notEqual(markdownTree(`a ${'<? '.repeat(MAX_INLINE_DELIMITERS)}`, NO_DEADLINE), null);
});

test('a quote or list that makes marked lex the rest of the document again and again is given up on when the time budget is spent', () => {
  const filled = (head: string, unit: string) => (head + unit.repeat(Math.ceil(MAX_MARKDOWN_CHARS / unit.length))).slice(0, MAX_MARKDOWN_CHARS);
  const deepQuoteThenHeading = `a\n${'> '.repeat(31)}# h\n`;
  const hostile = [
    filled('', '> > a\nb\n>\n'),
    filled('', '> > > a\n> b\n> >\n'),
    filled('', '> > a\n    > > b\n>\n'),
    filled('', '> - a\nb\n'),
    filled('', '> - a\n    > > b\n'),
    filled('', `${'> '.repeat(31)}\n    >\n`),
    filled(deepQuoteThenHeading.repeat(16), 'a\n'),
    filled(deepQuoteThenHeading.repeat(255), 'a\n'),
    filled(`${'- '.repeat(31)}x\n`, 'a\n'),
    filled(`${'- '.repeat(16)}x\n`, 'a\n'),
  ];
  for (const source of hostile) {
    const { value, ms } = timed(() => markdownTree(source));
    assert.equal(value, null, JSON.stringify(source.slice(0, 24)));
    assert.ok(ms < MARKDOWN_BUDGET_MS + GENEROUS_MS, `${JSON.stringify(source.slice(0, 24))} took ${ms} ms`);
  }
});

test('quotes as people write them draw: replies under quoted lines, an outline inside a quote, a long quoted text', () => {
  const outline = `${Array.from({ length: 100 }, (_, index) => `> ${'  '.repeat(index % 4)}- item ${index}`).join('\n')}\n`;
  const ordinary = ['> quoted\nreply\n\n'.repeat(100), '> quoted line\nmy answer\n'.repeat(2000), outline, `> ${'A quoted paragraph of plain words.\n> '.repeat(500)}end`];
  for (const source of ordinary) {
    const { value, ms } = timed(() => markdownTree(source, NO_DEADLINE));
    assert.notEqual(value, null, JSON.stringify(source.slice(0, 24)));
    assert.ok(ms < GENEROUS_MS, `${JSON.stringify(source.slice(0, 24))} took ${ms} ms`);
  }
});

test('the budget is checked before every step of the lexer, in blocks and inside a line, and a spent budget at any of them gives plain text', () => {
  const source = ['# Title', '', 'A **bold** _word_, `code`, a [link](https://example.com), <b>tag</b>, www.example.com and a\\* escape.', '', '> quoted', '> - item in a quote', 'lazy line', '', '1. one', '   - nested ~~gone~~', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '```', 'code', '```', '', 'Setext', '------', '', '[ref]: https://example.com', '', '***'].join('\n');
  let checks = 0;
  assert.notEqual(
    markdownTree(source, () => {
      checks++;
      return 0;
    }),
    null,
  );
  const stepsChecked = checks - 1;
  assert.ok(stepsChecked > 100, `${stepsChecked} checks`);
  for (let spentAt = 1; spentAt <= stepsChecked; spentAt++) {
    let calls = 0;
    const clock = () => (calls++ < spentAt ? 0 : MARKDOWN_BUDGET_MS + 1);
    assert.equal(markdownTree(source, clock), null, `budget spent at check ${spentAt}`);
  }
  let atTheDeadline = 0;
  assert.notEqual(markdownTree(source, () => (atTheDeadline++ === 0 ? 0 : MARKDOWN_BUDGET_MS)), null);
});

test('every tokenizer step refuses to start once the budget is spent, except the three marked compares with its own, which it must find untouched', async () => {
  const names = Object.getOwnPropertyNames(Tokenizer.prototype).filter((name) => name !== 'constructor');
  assert.ok(names.length >= 23, `${names.length} steps`);
  let now = 0;
  const tokenizer = tokenizerWithDeadline(() => now) as unknown as Record<string, (source: string) => unknown>;
  const original = Tokenizer.prototype as unknown as Record<string, unknown>;
  now = MARKDOWN_BUDGET_MS + 1;
  for (const name of names) {
    if (STEPS_MARKED_COMPARES_BY_IDENTITY.includes(name)) assert.equal(tokenizer[name], original[name], name);
    else assert.throws(() => tokenizer[name]!('text'), { name: 'Error', message: '' }, name);
  }
  const marked = await readFile(new URL('../node_modules/marked/lib/marked.esm.js', import.meta.url), 'utf8');
  const compared = [...marked.matchAll(/this\.tokenizer\.(\w+)[!=]==\w+\.prototype\.\1/g)].map((match) => match[1]);
  assert.deepEqual(compared.sort(), [...STEPS_MARKED_COMPARES_BY_IDENTITY].sort());
});

test('a paragraph followed by a line marked takes for a table and then rejects stays one paragraph, as without the budget', () => {
  for (const source of ['a\n| b | c |\n| - |\nd\n', 'para one\n| x | y |\n|---|\nmore\n']) {
    const tree = markdownTree(source, NO_DEADLINE);
    assert.deepEqual(tree?.map((node) => node.tag), ['p'], source);
  }
});

test('the measurements behind the guard were taken on marked 18.4.0; a different version has to be measured again before this number changes', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as Record<'dependencies' | 'devDependencies', Record<string, string> | undefined>;
  assert.equal(manifest.dependencies?.marked ?? manifest.devDependencies?.marked, '18.4.0');
  const installed = JSON.parse(await readFile(new URL('../node_modules/marked/package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(installed.version, '18.4.0');
});

test('a chat message the guard refuses is shown as plain text, not drawn', () => {
  const hostile = '_a'.repeat(MAX_INLINE_DELIMITERS + 1);
  const service = settledMarkdownService([hostile, 'Tests **pass**.'], 'chat');
  const render = (source: string) => renderToStaticMarkup(createElement(MarkdownServiceContext.Provider, { value: service }, createElement(MarkdownView, { source })));
  assert.equal(render(hostile), `<p class="md-plain">${hostile}</p>`);
  assert.equal(render('Tests **pass**.'), '<div class="md"><p class="md-p">Tests <strong class="md-strong">pass</strong>.</p></div>');
});

test('the drawn markdown tree is a memo component and a result is kept per text, so a parent re-render on each chat event does not rebuild or parse an open document again', async () => {
  const { MarkdownTree } = await importTsx<{ MarkdownTree: { $$typeof?: symbol } }>('src/renderer/chat/MarkdownView.tsx');
  assert.equal(MarkdownTree.$$typeof, Symbol.for('react.memo'));
  const service = settledMarkdownService(['Tests **pass**.']);
  assert.equal(service.drawing('Tests **pass**.'), service.drawing('Tests **pass**.'));
});

test('a stack overflow inside marked falls back to plain text, and any other error is not swallowed', (t) => {
  const blockTokens = t.mock.method(Lexer.prototype, 'blockTokens', () => {
    throw new RangeError('Maximum call stack size exceeded');
  });
  assert.equal(markdownTree('plain words'), null);
  blockTokens.mock.mockImplementation(() => {
    throw new TypeError('broken token');
  });
  assert.throws(() => markdownTree('plain words'), TypeError);
});

function drawnText(nodes: readonly MdNode[]): number {
  return nodes.reduce((sum, node) => sum + ('text' in node ? node.text.length : 0) + ('children' in node ? drawnText(node.children) : 0), 0);
}

test('the drawn text may be at most twice the source plus 16 KiB, 208 KiB at most: a tree past it is refused on either side of the worker', () => {
  assert.equal(treeTextLimit(0), 16 * KIB);
  assert.equal(treeTextLimit(10 * KIB), 36 * KIB);
  assert.equal(treeTextLimit(MAX_MARKDOWN_CHARS), 208 * KIB);
  assert.equal(MAX_TREE_TEXT_CHARS, 208 * KIB);
  const text = (chars: number): MdNode[] => [{ tag: 'p', children: [{ tag: 'text', text: 'x'.repeat(chars) }] }];
  assert.notEqual(acceptedTree(text(treeTextLimit(100)), 100), null);
  assert.equal(acceptedTree(text(treeTextLimit(100) + 1), 100), null);
  const spread: MdNode[] = Array.from({ length: 300 }, () => ({ tag: 'pre', text: 'y'.repeat(100) }));
  assert.equal(acceptedTree(spread, 100), null);
  assert.deepEqual(acceptedTree(spread, 10 * KIB), { tree: spread, nodes: 300, parents: 0, textChars: 30_000 });
});

test('one long link reference used by thousands of links (244 M characters of drawn text from 96 KiB) is refused, without building that text', () => {
  const amplified = (`[r]: <http://e.x/${'a b '.repeat(7500)}>\n\n` + '[a][r]\n\n'.repeat(20000)).slice(0, MAX_MARKDOWN_CHARS);
  const { value, ms } = timed(() => parseMarkdown(amplified, NO_DEADLINE));
  assert.deepEqual(value, { kind: 'refused' });
  assert.ok(ms < FALLBACK_MS, `took ${ms} ms`);
});

test('ordinary documents with many links and reference links still draw: 400 links, 20 definitions used 20 times each', () => {
  const links = Array.from({ length: 400 }, (_, index) => `- see [link ${index}](https://example.com/some/long/path/${index}) and [ref][r${index % 20}]`).join('\n');
  const definitions = Array.from({ length: 20 }, (_, index) => `[r${index}]: https://example.org/a/reference/that/is/quite/long/${index}`).join('\n');
  const source = `${links}\n\n${definitions}\n`;
  const tree = markdownTree(source, NO_DEADLINE);
  assert.ok(tree !== null);
  assert.ok(drawnText(tree) > source.length, 'the links repeat their URLs');
  assert.ok(drawnText(tree) <= treeTextLimit(source.length));
});

function drawnNodes(source: string): number | null {
  const parse = parseMarkdown(source, NO_DEADLINE);
  return parse.kind === 'drawn' ? acceptedTree(parse.tree, source.length)!.nodes : null;
}

function filledTo(unit: string, chars: number): string {
  return unit.repeat(Math.ceil(chars / unit.length)).slice(0, chars);
}

test(`a tree is drawn only up to ${MAX_TREE_NODES} nodes, so the costliest accepted tree (measured 61 ms to 108 ms to copy, check and render in node) stays near 100 ms of the window's time`, () => {
  assert.equal(MAX_TREE_NODES, 24 * KIB);
  const nested = '- '.repeat(31) + 'a\n';
  assert.equal(drawnNodes(filledTo(nested, 25_406)), 24_554);
  assert.equal(drawnNodes(filledTo(nested, 25_407 + nested.length)), null);
  assert.equal(drawnNodes(filledTo(nested, MAX_MARKDOWN_CHARS)), null);
  assert.equal(drawnNodes(filledTo('a\n\n', 36_864)), MAX_TREE_NODES);
  assert.equal(drawnNodes(filledTo('a\n\n', 36_867)), null);
});

test('large reports as agents write them stay well under the node bound: a 96 KiB report of sections, lists and code, and 96 KiB of short bullets', () => {
  const report = drawnNodes(ordinaryReport(MAX_MARKDOWN_CHARS));
  assert.ok(report !== null && report < MAX_TREE_NODES / 2, `${report} nodes`);
  let bullets = '';
  for (let index = 0; bullets.length < MAX_MARKDOWN_CHARS; index++) bullets += `- item ${index} uses \`fn${index}\`\n`;
  const bulletNodes = drawnNodes(bullets.slice(0, MAX_MARKDOWN_CHARS));
  assert.ok(bulletNodes !== null && bulletNodes < MAX_TREE_NODES / 2, `${bulletNodes} nodes`);
});
