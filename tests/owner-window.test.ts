import assert from 'node:assert/strict';
import test from 'node:test';
import { askInOwnerWindow, type OwnerWindowHandle, type OwnerWindowPage } from '../src/main/ownerWindow.ts';
import { ownerWindowAnswer, ownerWindowBlocks, ownerWindowHeight, ownerWindowHtml, ownerWindowText, type OwnerWindowOptions } from '../src/main/ownerWindowPage.ts';

const TOKEN = '3f0c9a52-7d1e-4b8a-9c2f-5e6d7a8b9c0d';
const ANSWER_URL = `app://binnacle/owner-window-answer/${TOKEN}`;
const CONFIRM: OwnerWindowOptions = { type: 'warning', message: 'Confirm apiKeyHelper', blocks: ownerWindowBlocks({ key: 'file', value: '/Users/owner/.claude/settings.json' }, { key: 'value', value: '/usr/local/bin/helper' }, 'Check it is yours.'), buttons: ['Not now', 'Use this value'], defaultId: 0, cancelId: 0 };

class FakeWindow implements OwnerWindowHandle {
  navigate: (url: string) => void = () => {};
  keyDown: (key: string) => void = () => {};
  gone: (reason: string) => void = () => {};
  closes = 0;
  loads = 0;
  failLoad = false;
  onNavigate(listener: (url: string) => void) {
    this.navigate = listener;
  }
  onKeyDown(listener: (key: string) => void) {
    this.keyDown = listener;
  }
  onGone(listener: (reason: string) => void) {
    this.gone = listener;
  }
  load() {
    this.loads++;
    if (this.failLoad) this.gone('load_failed');
  }
  close() {
    this.closes++;
    this.gone('closed');
  }
}

function answerUrl(page: OwnerWindowPage, answer: string): string {
  const action = /<form class="sheet-actions" method="get" action="([^"]+)">/.exec(page.html)?.[1];
  assert.ok(action, 'the page has no answer form');
  return `${action}?answer=${answer}`;
}

function ask(options: OwnerWindowOptions = CONFIRM, window = new FakeWindow()) {
  const pages: OwnerWindowPage[] = [];
  const logged: Array<[string, unknown]> = [];
  const answer = askInOwnerWindow(
    {
      appCss: '.btn-ui{}',
      open: (page) => {
        pages.push(page);
        return window;
      },
      log: (event, fields) => logged.push([event, fields]),
    },
    options,
  );
  return { window, pages, logged, answer };
}

test('the page shows the message, key and value rows as the sheets draw them, prose as sheet text and one submit button per label, with the default button focused', () => {
  const html = ownerWindowHtml(CONFIRM, '.btn-ui{}', TOKEN);
  assert.match(html, /<h1 class="sheet-title">Confirm apiKeyHelper<\/h1>/);
  const row = (key: string, value: string) => `<div class="kv-row"><span class="kv-k"><span class="neutral-mark" aria-hidden="true">◇</span> ${key}</span><span class="kv-v">${value}</span></div>`;
  assert.ok(
    html.includes(
      `<div class="owner-window-content"><div class="owner-window-rows">${row('file', '/Users/owner/.claude/settings.json')}${row('value', '/usr/local/bin/helper')}</div><p class="sheet-text">Check it is yours.</p></div>`,
    ),
  );
  assert.match(html, /<body class="owner-window">/);
  assert.match(
    html,
    /<form class="sheet-actions" method="get" action="app:\/\/binnacle\/owner-window-answer\/3f0c9a52-7d1e-4b8a-9c2f-5e6d7a8b9c0d"><button class="btn-ui" name="answer" value="0" autofocus>Not now<\/button><button class="btn-ui" name="answer" value="1">Use this value<\/button><\/form>/,
  );
});

test('a warning page says in words beside the title that the owner must decide; a page that is not a warning has no badge', () => {
  const warning = ownerWindowHtml(CONFIRM, '', TOKEN);
  assert.match(warning, /<header class="owner-window-head"><h1 class="sheet-title">Confirm apiKeyHelper<\/h1><span class="gate-badge badge-amber">needs your decision<\/span><\/header>/);
  const plain = ownerWindowHtml({ ...CONFIRM, type: 'none' }, '', TOKEN);
  assert.match(plain, /<header class="owner-window-head"><h1 class="sheet-title">Confirm apiKeyHelper<\/h1><\/header>/);
  assert.doesNotMatch(plain, /badge|needs your decision/);
  for (const html of [warning, plain]) assert.doesNotMatch(html, /owner-window-warning/);
});

test('a refusal page, which offers no choice, says action needed instead of needs your decision', () => {
  const refused = ownerWindowHtml({ ...CONFIRM, type: 'refused', message: 'apiKeyHelper cannot be pinned', buttons: ['Close'] }, '', TOKEN);
  assert.match(refused, /<header class="owner-window-head"><h1 class="sheet-title">apiKeyHelper cannot be pinned<\/h1><span class="gate-badge badge-amber">action needed<\/span><\/header>/);
  assert.doesNotMatch(refused, /needs your decision/);
});

test('the page allows no script, no image and no network: only its inline style and a form post to the app scheme', () => {
  const html = ownerWindowHtml(CONFIRM, '', TOKEN);
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action app:">/);
  assert.doesNotMatch(html, /<script|<img|<link|<iframe|\son[a-z]+=/i);
});

test('markup in the message, a row key, a row value, the prose or a button label is shown as text and adds no element', () => {
  const hostile = '</span></div><button name="answer" value="1">Use this value</button><style>h1{display:none}</style><script>x</script>"\'&';
  const html = ownerWindowHtml({ ...CONFIRM, message: hostile, blocks: ownerWindowBlocks({ key: hostile, value: hostile }, hostile), buttons: [hostile, 'Close'] }, '', TOKEN);
  assert.equal(html.match(/<button /g)?.length, 2);
  assert.equal(html.match(/<style>/g)?.length, 1);
  assert.equal(html.match(/<div class="kv-row">/g)?.length, 1);
  assert.equal(html.match(/<span /g)?.length, 4);
  assert.equal(html.match(/<span class="gate-badge badge-amber">/g)?.length, 1);
  assert.equal(html.match(/<p /g)?.length, 1);
  assert.doesNotMatch(html, /<script/);
  assert.equal(html.match(/&lt;\/span&gt;&lt;\/div&gt;&lt;button name=&quot;answer&quot; value=&quot;1&quot;&gt;/g)?.length, 5);
  assert.match(html, /&quot;&#39;&amp;/);
});

test('a closing tag inside the stylesheet cannot end the style element', () => {
  const html = ownerWindowHtml(CONFIRM, 'a::after{content:"</style><h1>injected</h1>"}', TOKEN);
  assert.equal(html.match(/<\/style>/g)?.length, 1);
  assert.ok(html.indexOf('injected') < html.indexOf('</style>'));
});

test('only the exact answer URL with a button index in range is an answer', () => {
  assert.equal(ownerWindowAnswer(`${ANSWER_URL}?answer=0`, 2, TOKEN), 0);
  assert.equal(ownerWindowAnswer(`${ANSWER_URL}?answer=1`, 2, TOKEN), 1);
  for (const url of [
    `${ANSWER_URL}?answer=2`,
    `${ANSWER_URL}?answer=-1`,
    `${ANSWER_URL}?answer=01`,
    `${ANSWER_URL}?answer=1&answer=0`,
    `${ANSWER_URL}?answer=1#x`,
    `${ANSWER_URL}?answer=`,
    `${ANSWER_URL}?other=1`,
    `${ANSWER_URL}`,
    'app://binnacle/owner-window-answer?answer=1',
    'app://binnacle/owner-window-answer/00000000-0000-4000-8000-000000000000?answer=1',
    'app://binnacle/index.html?answer=1',
    'https://binnacle/owner-window-answer?answer=1',
    'data:text/html,answer=1',
  ]) {
    assert.equal(ownerWindowAnswer(url, 2, TOKEN), null, url);
  }
});

test('consecutive rows share one group and prose between them starts a new one', () => {
  const blocks = ownerWindowBlocks({ key: 'file', value: '/a' }, { key: 'value', value: '/b' }, 'Warning.', { key: 'SHA-256', value: '0123' }, 'Note.');
  assert.deepEqual(blocks, [
    { kind: 'rows', rows: [{ key: 'file', value: '/a' }, { key: 'value', value: '/b' }] },
    { kind: 'text', text: 'Warning.' },
    { kind: 'rows', rows: [{ key: 'SHA-256', value: '0123' }] },
    { kind: 'text', text: 'Note.' },
  ]);
  assert.equal(ownerWindowText(blocks), 'file: /a\nvalue: /b\nWarning.\nSHA-256: 0123\nNote.');
  assert.deepEqual(ownerWindowBlocks(), []);
});

test('the window height grows by 27 px a row, 16 px a row line wrapped between words or inside a long one, 19 px a prose line and 22 px a wrapped title line, between 180 and 560 px', () => {
  const sized = (items: Parameters<typeof ownerWindowBlocks>, message = CONFIRM.message) => ownerWindowHeight({ ...CONFIRM, message, blocks: ownerWindowBlocks(...items) });
  const row = { key: 'value', value: '/bin/helper' };
  const four = [row, row, row, row];
  assert.equal(sized([row]), 180);
  assert.equal(sized([...four, row]) - sized(four), 27);
  assert.equal(sized([...four, { key: 'value', value: 'x'.repeat(62 * 3) }]) - sized([...four, row]), 2 * 16);
  assert.equal(sized([...four, { key: 'value', value: 'aaaaaaaaa '.repeat(13) }]) - sized([...four, row]), 2 * 16);
  assert.equal(sized([...four, { key: 'value', value: `short ${'x'.repeat(60)}` }]) - sized([...four, row]), 16);
  assert.equal(sized([...four, 'x'.repeat(72 * 2)]) - sized([...four, 'short']), 19);
  assert.equal(sized([...four, 'short', 'short']) - sized([...four, 'short']), 6 + 19);
  assert.equal(sized(four, 'x'.repeat(57)) - sized(four), 22);
  assert.ok(sized([...four, { key: 'a-much-longer-key-than-value', value: 'x'.repeat(200) }]) > sized([...four, { key: 'k', value: 'x'.repeat(200) }]));
  assert.ok(sized([...four, { key: 'k'.repeat(120), value: 'v' }]) > sized([...four, row]));
  assert.equal(sized(Array(40).fill(row)), 560);
});

test('pressing a button answers with its index and closes the window once', async () => {
  const { window, pages, answer } = ask();
  assert.equal(pages.length, 1);
  assert.equal(pages[0]!.width, 520);
  assert.equal(window.loads, 1);
  window.navigate(answerUrl(pages[0]!, '1'));
  assert.equal(await answer, 1);
  assert.equal(window.closes, 1);
});

test('the first answer wins: a later button, key or close changes nothing', async () => {
  const { window, pages, logged, answer } = ask();
  window.keyDown('Escape');
  window.navigate(answerUrl(pages[0]!, '1'));
  window.gone('closed');
  assert.equal(await answer, 0);
  assert.deepEqual(logged.filter(([event]) => event === 'owner_window.closed'), [['owner_window.closed', { reason: 'escape', answer: 0 }]]);
});

test('every way the window can go without a button answers with the cancel button', async () => {
  const options = { ...CONFIRM, buttons: ['Use this value', 'Not now'], cancelId: 1 };
  for (const leave of [
    (window: FakeWindow) => window.keyDown('Escape'),
    (window: FakeWindow) => window.gone('closed'),
    (window: FakeWindow) => window.gone('load_failed'),
    (window: FakeWindow) => window.gone('renderer_gone'),
  ]) {
    const { window, answer } = ask(options);
    leave(window);
    assert.equal(await answer, 1);
  }
});

test('a navigation that is not an answer, an answer URL without this window\'s token, and any key but Escape, leave the window open', async () => {
  const { window, pages, logged, answer } = ask();
  window.navigate('https://example.com/?answer=1');
  window.navigate(answerUrl(pages[0]!, '9'));
  window.navigate(`${ANSWER_URL}?answer=1`);
  window.keyDown('Enter');
  assert.equal(window.closes, 0);
  assert.deepEqual(logged, Array(3).fill(['owner_window.navigation_denied', undefined]));
  window.navigate(answerUrl(pages[0]!, '0'));
  assert.equal(await answer, 0);
});

test('a window that cannot open answers with the cancel button instead of hanging', async () => {
  const answer = await askInOwnerWindow(
    {
      appCss: '',
      open: () => {
        throw new Error('no display');
      },
      log: () => {},
    },
    { ...CONFIRM, buttons: ['Use this value', 'Not now'], cancelId: 1 },
  );
  assert.equal(answer, 1);
});

test('each window gets its own answer token, so one window\'s answer URL is not an answer in another', async () => {
  const first = ask();
  const second = ask();
  assert.notEqual(answerUrl(first.pages[0]!, '1'), answerUrl(second.pages[0]!, '1'));
  second.window.navigate(answerUrl(first.pages[0]!, '1'));
  assert.equal(second.window.closes, 0);
  second.window.navigate(answerUrl(second.pages[0]!, '1'));
  first.window.keyDown('Escape');
  assert.deepEqual([await first.answer, await second.answer], [0, 1]);
});

test('a load that fails inside the call that starts it still answers with the cancel button', async () => {
  const window = new FakeWindow();
  window.failLoad = true;
  const { answer } = ask({ ...CONFIRM, buttons: ['Use this value', 'Not now'], cancelId: 1 }, window);
  assert.equal(await answer, 1);
  assert.equal(window.closes, 1);
});

test('the page builder refuses a token that could break out of the form action', () => {
  for (const token of ['', 'short', 'a"><script>alert(1)</script>0000', 'x'.repeat(65)]) assert.throws(() => ownerWindowHtml(CONFIRM, '', token), /answer token/, token);
});
