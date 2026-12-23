import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { codePointsOf } from '../src/main/ownerConfirm.ts';
import { askInOwnerWindow, fittedToScreen, PRESS_GUARD_MS, type KeyHandling, type OwnerWindowHandle, type OwnerWindowKey, type OwnerWindowPage } from '../src/main/ownerWindow.ts';
import { ownerWindowAnswer, ownerWindowBlocks, ownerWindowHeight, ownerWindowHtml, ownerWindowText, valueBoxHidesLines, type OwnerWindowOptions } from '../src/main/ownerWindowPage.ts';

const TOKEN = '3f0c9a52-7d1e-4b8a-9c2f-5e6d7a8b9c0d';
const ANSWER_URL = `app://binnacle/owner-window-answer/${TOKEN}`;
const CONFIRM: OwnerWindowOptions = { type: 'warning', message: 'Confirm apiKeyHelper', blocks: ownerWindowBlocks({ key: 'file', value: '/Users/owner/.claude/settings.json' }, { key: 'value', value: '/usr/local/bin/helper' }, 'Check it is yours.'), buttons: ['Not now', 'Use this value'], defaultId: 0, cancelId: 0 };

class FakeWindow implements OwnerWindowHandle {
  navigate: (url: string) => void = () => {};
  key: (key: OwnerWindowKey) => KeyHandling = () => 'pass';
  press: () => void = () => {};
  shown: () => void = () => {};
  focus: () => void = () => {};
  gone: (reason: string) => void = () => {};
  closes = 0;
  loads = 0;
  failLoad = false;
  onNavigate(listener: (url: string) => void) {
    this.navigate = listener;
  }
  onKeyDown(listener: (key: OwnerWindowKey) => KeyHandling) {
    this.key = listener;
  }
  onPress(listener: () => void) {
    this.press = listener;
  }
  onShown(listener: () => void) {
    this.shown = listener;
  }
  onFocus(listener: () => void) {
    this.focus = listener;
  }
  keyDown(key: string, modifiers: Partial<OwnerWindowKey> = {}): KeyHandling {
    return this.key({ key, control: false, meta: false, alt: false, ...modifiers });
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

function askJustOpened(options: OwnerWindowOptions = CONFIRM, window = new FakeWindow()) {
  const pages: OwnerWindowPage[] = [];
  const logged: Array<[string, unknown]> = [];
  const clock = { ms: 1000 };
  const answer = askInOwnerWindow(
    {
      appCss: '.btn-ui{}',
      open: (page) => {
        pages.push(page);
        return window;
      },
      now: () => clock.ms,
      log: (event, fields) => logged.push([event, fields]),
    },
    options,
  );
  const closedAs = () => logged.filter(([event]) => event === 'owner_window.closed').map(([, fields]) => fields);
  return { window, pages, logged, answer, clock, closedAs };
}

function ask(options: OwnerWindowOptions = CONFIRM, window = new FakeWindow()) {
  const asked = askJustOpened(options, window);
  window.shown();
  asked.clock.ms += PRESS_GUARD_MS;
  return asked;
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

test('the window height grows by 27 px a row, 16 px a row line wrapped between words or inside a long one, 21 px a prose line, 26 px a wrapped title line and 22 px a badge that no longer fits beside the title, between 180 and 800 px', () => {
  const sized = (items: Parameters<typeof ownerWindowBlocks>, message = CONFIRM.message) => ownerWindowHeight({ ...CONFIRM, message, blocks: ownerWindowBlocks(...items) });
  const row = { key: 'value', value: '/bin/helper' };
  const four = [row, row, row, row];
  assert.equal(sized([row]), 180);
  assert.equal(sized([...four, row]) - sized(four), 27);
  assert.equal(sized([...four, { key: 'value', value: 'x'.repeat(62 * 3) }]) - sized([...four, row]), 2 * 16);
  assert.equal(sized([...four, { key: 'value', value: 'aaaaaaaaa '.repeat(13) }]) - sized([...four, row]), 2 * 16);
  assert.equal(sized([...four, { key: 'value', value: `short ${'x'.repeat(60)}` }]) - sized([...four, row]), 16);
  assert.equal(sized([...four, 'x'.repeat(72 * 2)]) - sized([...four, 'short']), 21);
  assert.equal(sized([...four, 'short', 'short']) - sized([...four, 'short']), 6 + 21);
  assert.equal(sized(four, 'x'.repeat(31)) - sized(four), 0);
  assert.equal(sized(four, 'x'.repeat(32)) - sized(four), 22);
  assert.equal(sized(four, 'x'.repeat(45)) - sized(four), 26 + 22);
  assert.equal(sized(four, '가'.repeat(16)) - sized(four), 22);
  assert.equal(sized(four, '가'.repeat(23)) - sized(four), 26 + 22);
  assert.ok(sized([...four, { key: 'a-much-longer-key-than-value', value: 'x'.repeat(200) }]) > sized([...four, { key: 'k', value: 'x'.repeat(200) }]));
  assert.ok(sized([...four, { key: 'k'.repeat(120), value: 'v' }]) > sized([...four, row]));
  assert.equal(sized(Array(40).fill(row)), 800);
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

test('a navigation that is not an answer, an answer URL without this window\'s token, and after the wait Enter, Tab, Space, a shortcut and a mouse press, leave the window open', async () => {
  const { window, pages, logged, answer } = ask();
  window.navigate('https://example.com/?answer=1');
  window.navigate(answerUrl(pages[0]!, '9'));
  window.navigate(`${ANSWER_URL}?answer=1`);
  assert.equal(window.keyDown('Enter'), 'pass');
  assert.equal(window.keyDown('Tab'), 'pass');
  assert.equal(window.keyDown(' '), 'pass');
  assert.equal(window.keyDown('c', { meta: true }), 'pass');
  window.press();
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
      now: () => 0,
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

const USE_THIS_VALUE = '1';

test('a decision window answers the cancel button to a confirm press, a mouse press or a touch that comes before it is shown or inside 600 ms of being shown', async () => {
  for (const early of [(window: FakeWindow, page: OwnerWindowPage) => window.navigate(answerUrl(page, USE_THIS_VALUE)), (window: FakeWindow) => window.press()]) {
    for (const shownFor of [null, 0, PRESS_GUARD_MS - 1]) {
      const { window, pages, answer, clock, closedAs } = askJustOpened();
      if (shownFor !== null) {
        window.shown();
        clock.ms += shownFor;
      }
      early(window, pages[0]!);
      assert.equal(await answer, 0, `shown for ${shownFor}`);
      assert.deepEqual(closedAs(), [{ reason: 'early_press', answer: 0 }]);
    }
  }
});

test('600 ms after the window is shown a confirm press confirms, also when the mouse button went down after the wait and stayed down', async () => {
  const { window, pages, answer, clock, closedAs } = askJustOpened();
  window.shown();
  clock.ms += PRESS_GUARD_MS;
  window.press();
  clock.ms += 5000;
  window.navigate(answerUrl(pages[0]!, USE_THIS_VALUE));
  assert.equal(await answer, 1);
  assert.deepEqual(closedAs(), [{ reason: 'button', answer: 1 }]);
});

test('a press of the cancel button inside the wait is an ordinary answer', async () => {
  const { window, pages, answer, closedAs } = askJustOpened();
  window.shown();
  window.navigate(answerUrl(pages[0]!, '0'));
  assert.equal(await answer, 0);
  assert.deepEqual(closedAs(), [{ reason: 'button', answer: 0 }]);
});

test('a key inside the wait is swallowed and starts the wait again, so Tab then Enter cannot confirm before 600 quiet ms', async () => {
  const { window, pages, answer, clock } = askJustOpened();
  window.shown();
  clock.ms += PRESS_GUARD_MS - 100;
  assert.equal(window.keyDown('Tab'), 'swallow');
  clock.ms += PRESS_GUARD_MS - 100;
  assert.equal(window.keyDown('Enter'), 'swallow');
  assert.equal(window.keyDown(' '), 'swallow');
  assert.equal(window.closes, 0);
  clock.ms += PRESS_GUARD_MS - 1;
  window.navigate(answerUrl(pages[0]!, USE_THIS_VALUE));
  assert.equal(await answer, 0);
});

test('a key before the window is shown is swallowed and does not start the wait', async () => {
  const { window, pages, answer, clock } = askJustOpened();
  assert.equal(window.keyDown('Tab'), 'swallow');
  clock.ms += PRESS_GUARD_MS + 100;
  window.navigate(answerUrl(pages[0]!, USE_THIS_VALUE));
  assert.equal(await answer, 0);
});

test('the wait starts again when the window gets focus, so a window that opened behind another app is not past its wait when the owner returns', async () => {
  const { window, pages, answer, clock } = askJustOpened();
  window.focus();
  window.shown();
  clock.ms += 60_000;
  window.focus();
  clock.ms += PRESS_GUARD_MS - 1;
  window.navigate(answerUrl(pages[0]!, USE_THIS_VALUE));
  assert.equal(await answer, 0);

  const later = askJustOpened();
  later.window.shown();
  later.clock.ms += 60_000;
  later.window.focus();
  later.clock.ms += PRESS_GUARD_MS;
  later.window.navigate(answerUrl(later.pages[0]!, USE_THIS_VALUE));
  assert.equal(await later.answer, 1);
});

test('a typed character answers the cancel button of a decision window at any time; Space, a key with a modifier and a named key do not', async () => {
  for (const typed of ['y', 'Y', '1', '\u00e9', '\u{1F600}']) {
    const { window, answer, closedAs } = ask();
    assert.equal(window.keyDown(typed), 'swallow');
    assert.equal(await answer, 0, typed);
    assert.deepEqual(closedAs(), [{ reason: 'typed', answer: 0 }]);
  }
  const { window } = ask();
  for (const [key, modifiers] of [[' ', {}], ['y', { meta: true }], ['y', { control: true }], ['y', { alt: true }], ['Tab', {}], ['ArrowDown', {}], ['F1', {}]] as const) window.keyDown(key, modifiers);
  assert.equal(window.closes, 0);
});

test('a window with only its cancel button has no wait: keys pass, a press or a typed character changes nothing and the button answers at once', async () => {
  const closeOnly: OwnerWindowOptions = { ...CONFIRM, type: 'none', buttons: ['Close'] };
  const { window, pages, answer, closedAs } = askJustOpened(closeOnly);
  assert.equal(window.keyDown('Enter'), 'pass');
  assert.equal(window.keyDown('y'), 'pass');
  window.press();
  window.shown();
  window.press();
  assert.equal(window.closes, 0);
  window.navigate(answerUrl(pages[0]!, '0'));
  assert.equal(await answer, 0);
  assert.deepEqual(closedAs(), [{ reason: 'button', answer: 0 }]);
});

test('Escape is swallowed and answers the cancel button before the window is shown, inside the wait and after it', async () => {
  for (const when of ['hidden', 'inside', 'after'] as const) {
    const { window, answer, clock } = askJustOpened();
    if (when !== 'hidden') window.shown();
    if (when === 'after') clock.ms += PRESS_GUARD_MS;
    assert.equal(window.keyDown('Escape'), 'swallow');
    assert.equal(await answer, 0, when);
  }
});

test('a review row and the value box show their text as it is, spaces included, with no mark drawn for a space', () => {
  const options: OwnerWindowOptions = {
    ...CONFIRM,
    blocks: ownerWindowBlocks({ key: 'file', value: '/Users/owner/My Files/settings.json', underReview: true }, { key: 'command', value: 'keel approve rv-1' }, { kind: 'value', label: 'value', text: 'echo a  b <i>' }),
  };
  const html = ownerWindowHtml(options, '', TOKEN);
  assert.ok(html.includes(`<span class="kv-v owner-window-review">/Users/owner/My Files/settings.json</span>`));
  assert.ok(!html.includes('space-mark') && !html.includes('\u2423') && !html.includes('<wbr>'));
  assert.ok(html.includes('<span class="kv-v">keel approve rv-1</span>'));
  assert.ok(html.includes(`<div class="owner-window-value"><div class="kv-k"><span class="neutral-mark" aria-hidden="true">\u25c7</span> value</div><div class="owner-window-value-text">echo a  b &lt;i&gt;</div></div>`));
  assert.equal(ownerWindowText(options.blocks), 'file: /Users/owner/My Files/settings.json\ncommand: keel approve rv-1\nvalue: echo a  b <i>');
});

test('a long review row counts three lines and half of a fourth, which shows it is cut, and a long value box eight, so the window keeps room for what follows them', () => {
  const sized = (...items: Parameters<typeof ownerWindowBlocks>) => ownerWindowHeight({ ...CONFIRM, blocks: ownerWindowBlocks(...items) });
  const row = { key: 'value', value: '/bin/helper' };
  const four = [row, row, row, row];
  const reviewRow = (value: string) => ({ key: 'file', value, underReview: true as const });
  const box = (text: string) => ({ kind: 'value' as const, label: 'value', text });
  assert.equal(sized(...four, reviewRow('x'.repeat(2000))) - sized(...four, reviewRow('/a')), 2 * 16 + 8);
  assert.equal(sized(...four, reviewRow('x'.repeat(3 * 62))) - sized(...four, reviewRow('/a')), 2 * 16);
  assert.equal(sized(...four, box('x'.repeat(66 * 2))) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box('x'.repeat(4096))) - sized(...four, box('x')), 7 * 16);
  assert.equal(sized(...four, box('x')) - sized(...four), 48 + 16);
});

test('the height counts the lines a value wraps into: a run of spaces hangs at the end of its line, a line breaks where Chromium breaks after a hyphen or question mark, and a Hangul letter takes two cells', () => {
  const sized = (...items: Parameters<typeof ownerWindowBlocks>) => ownerWindowHeight({ ...CONFIRM, blocks: ownerWindowBlocks(...items) });
  const row = { key: 'value', value: '/bin/helper' };
  const four = [row, row, row, row];
  const box = (text: string) => ({ kind: 'value' as const, label: 'value', text });
  const reviewRow = (value: string) => ({ key: 'file', value, underReview: true as const });
  assert.equal(sized(...four, box('x'.repeat(66))), sized(...four, box('x')));
  assert.equal(sized(...four, box('x'.repeat(67))) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box(`a${' '.repeat(66 * 3)}b`)) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box(' '.repeat(1024))), sized(...four, box('x')));
  assert.equal(sized(...four, box('ab '.repeat(22 * 4))) - sized(...four, box('x')), 3 * 16);
  assert.equal(sized(...four, box(`${'a'.repeat(40)} ${'b'.repeat(30)} ${'c'.repeat(60)}`)) - sized(...four, box('x')), 2 * 16);
  assert.equal(sized(...four, box(`aaaaa?${'b'.repeat(70)}`)) - sized(...four, box('x')), 2 * 16);
  assert.equal(sized(...four, { key: 'value', value: `/aaaa?${'b'.repeat(63)}` }) - sized(...four, { key: 'value', value: '/a' }), 2 * 16);
  assert.equal(sized(...four, box(`${'a'.repeat(50)} bbbbb?.${'c'.repeat(50)} ${'d'.repeat(13)}`)) - sized(...four, box('x')), 2 * 16);
  assert.equal(sized(...four, box(`${'a'.repeat(50)} bbbbb?x${'c'.repeat(50)} ${'d'.repeat(13)}`)) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box(`aaaaa-?/${'b'.repeat(70)}`)) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box(`${'a'.repeat(60)} /${'b'.repeat(70)}`)) - sized(...four, box('x')), 2 * 16);
  assert.equal(sized(...four, box(Array.from({ length: 8 }, (_unused, index) => `/Users/owner/tools/helper${index}/bin/runsh`).join(' '))) - sized(...four, box('x')), 7 * 16);
  assert.equal(sized(...four, box(`${'a'.repeat(50)}-"${'b'.repeat(70)}`)) - sized(...four, box('x')), 2 * 16);
  assert.equal(sized(...four, box(`${'a'.repeat(50)}-.${'b'.repeat(70)}`)) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box(`${'a'.repeat(50)}?"${'b'.repeat(70)}`)) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box(`${'a'.repeat(50)}-;${'b'.repeat(70)}`)) - sized(...four, box('x')), 16);
  for (const held of ['?;', '?}', '?]', '-$', '-}', '-]']) {
    assert.equal(sized(...four, box(`${'a'.repeat(50)}${held}${'b'.repeat(70)}`)) - sized(...four, box('x')), 16, held);
  }
  assert.equal(sized(...four, box(`aaaa--!${'b'.repeat(90)}`)) - sized(...four, box('x')), 2 * 16);
  assert.equal(sized(...four, box(`aaaa?-/${'b'.repeat(90)}`)) - sized(...four, box('x')), 2 * 16);
  for (const [held, extraLines] of [['/', 2], ['.', 2], [')', 2], [',', 2], ['-', 1], ['?', 1]] as const) {
    const glued = `/Users/\uc0ac${held}${'b'.repeat(62)}`;
    assert.equal(sized(...four, { key: 'file', value: glued }) - sized(...four, { key: 'file', value: '/a' }), extraLines * 16, held);
  }
  assert.equal(sized(...four, { key: 'file', value: `/Users/\uc0acx${'b'.repeat(62)}` }) - sized(...four, { key: 'file', value: '/a' }), 16);
  assert.equal(sized(...four, reviewRow(' '.repeat(400))), sized(...four, reviewRow('/a')));
  assert.equal(sized(...four, box('\uac00'.repeat(33))), sized(...four, box('x')));
  assert.equal(sized(...four, box('\uac00'.repeat(34))) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box(`${'a'.repeat(60)}\ud55c\uae00\ud3f4\ub354\uc774\ub984`)) - sized(...four, box('x')), 16);
  assert.equal(sized(...four, box(`/Users/\uc0ac\uc6a9\uc790/${'\ud3f4\ub354'.repeat(40)}`)) - sized(...four, box('x')), 2 * 16);
  assert.equal(sized(...four, { key: 'file', value: `a${' '.repeat(400)}b` }) - sized(...four, { key: 'file', value: 'a b' }), 16);
});

test('a value with line breaks counts each of its lines, wrapped on its own, and one line break at its end adds none', () => {
  const sized = (text: string) => ownerWindowHeight({ ...CONFIRM, blocks: ownerWindowBlocks({ kind: 'value', label: 'body', text }, 'x'.repeat(72 * 4)) });
  assert.equal(sized('- one\n') - sized('- one'), 0);
  assert.equal(sized('- one\n- two\n- three\n') - sized('- one'), 2 * 16);
  assert.equal(sized(`- ${'x'.repeat(60)} ${'y'.repeat(30)}\n- two\n`) - sized('- one'), 2 * 16);
  assert.equal(sized('- one\n'.repeat(50)) - sized('- one'), 7 * 16);
  assert.equal(valueBoxHidesLines('- one\n'.repeat(8)), false);
  assert.equal(valueBoxHidesLines('- one\n'.repeat(9)), true);
});

test('the wait is 600 ms', () => {
  assert.equal(PRESS_GUARD_MS, 600);
});

test('the value box hides lines only when the value wraps into more than its eight lines, counted as the height estimate counts them', () => {
  assert.equal(valueBoxHidesLines('x'), false);
  assert.equal(valueBoxHidesLines('x'.repeat(66 * 8)), false);
  assert.equal(valueBoxHidesLines('x'.repeat(66 * 8 + 1)), true);
  assert.equal(valueBoxHidesLines(Array.from({ length: 8 }, () => 'y'.repeat(60)).join(' ')), false);
  assert.equal(valueBoxHidesLines(Array.from({ length: 9 }, () => 'y'.repeat(60)).join(' ')), true);
  assert.equal(valueBoxHidesLines('가'.repeat(33 * 8)), false);
  assert.equal(valueBoxHidesLines('가'.repeat(33 * 8 + 1)), true);
});

test('Command-W in the owner window is swallowed: it does not answer, so it never reaches the Close Tab menu item, in a decision window or a refusal', async () => {
  const decision = ask();
  assert.equal(decision.window.keyDown('w', { meta: true }), 'swallow');
  assert.equal(decision.window.keyDown('W', { meta: true }), 'swallow');
  assert.equal(decision.window.closes, 0);
  assert.deepEqual(decision.closedAs(), []);
  decision.window.navigate(answerUrl(decision.pages[0]!, USE_THIS_VALUE));
  assert.equal(await decision.answer, 1);

  const refusal = ask({ ...CONFIRM, type: 'refused', buttons: ['Close'] });
  assert.equal(refusal.window.keyDown('w', { meta: true }), 'swallow');
  assert.equal(refusal.window.closes, 0);
  assert.equal(refusal.window.keyDown('w'), 'pass');
  refusal.window.navigate(answerUrl(refusal.pages[0]!, '0'));
  assert.equal(await refusal.answer, 0);
});

test('Command-W inside the wait is swallowed like any other key and starts the wait again', async () => {
  const { window, pages, answer, clock } = askJustOpened();
  window.shown();
  clock.ms += PRESS_GUARD_MS - 100;
  assert.equal(window.keyDown('w', { meta: true }), 'swallow');
  clock.ms += PRESS_GUARD_MS - 100;
  window.navigate(answerUrl(pages[0]!, USE_THIS_VALUE));
  assert.equal(await answer, 0);
});

test('Command-W under a Korean input source, where the key reads as ㅈ but the physical key is W, is swallowed and does not answer, in a decision window or a refusal', async () => {
  const decision = ask();
  assert.equal(decision.window.keyDown('ㅈ', { meta: true, code: 'KeyW' }), 'swallow');
  assert.equal(decision.window.closes, 0);
  assert.deepEqual(decision.closedAs(), []);
  decision.window.navigate(answerUrl(decision.pages[0]!, USE_THIS_VALUE));
  assert.equal(await decision.answer, 1);

  const refusal = ask({ ...CONFIRM, type: 'refused', buttons: ['Close'] });
  assert.equal(refusal.window.keyDown('ㅈ', { meta: true, code: 'KeyW' }), 'swallow');
  assert.equal(refusal.window.keyDown('ㅈ', { code: 'KeyW' }), 'pass');
  assert.equal(refusal.window.keyDown('ㅂ', { meta: true, code: 'KeyQ' }), 'pass');
  assert.equal(refusal.window.closes, 0);
  refusal.window.navigate(answerUrl(refusal.pages[0]!, '0'));
  assert.equal(await refusal.answer, 0);
});

test('a code point line is drawn under the block before it as one escaped muted mono line, splits the rows it sits between, and reads as its text', () => {
  const blocks = ownerWindowBlocks({ key: 'file', value: '/Users/\ud55c', underReview: true }, { kind: 'codePoints', text: 'outside printable ASCII: <b> & \ud55c U+D55C' }, { key: 'key', value: 'apiKeyHelper' });
  assert.deepEqual(blocks.map((block) => block.kind), ['rows', 'codePoints', 'rows']);
  const html = ownerWindowHtml({ ...CONFIRM, blocks }, '', TOKEN);
  assert.ok(html.includes('<span class="kv-v owner-window-review">/Users/\ud55c</span></div></div><div class="chat-box-note">outside printable ASCII: &lt;b&gt; &amp; \ud55c U+D55C</div><div class="owner-window-rows">'));
  assert.equal(ownerWindowText(blocks), 'file: /Users/\ud55c\noutside printable ASCII: <b> & \ud55c U+D55C\nkey: apiKeyHelper');
});

test('the class the code point line borrows is exactly a muted 11 px mono line in the app stylesheet, so the height estimate of an 11 px row line holds for it', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/(^|\n)([^{}]*)\{([^}]*)\}/g)].filter((match) => match[2]!.split(',').some((selector) => selector.trim().split(/\s+/).some((part) => part.includes('.chat-box-note'))));
  assert.deepEqual(
    rules.map((match) => [match[2]!.trim(), match[3]!.trim().split(/;\s*/).filter(Boolean)]),
    [['.chat-box-note', ['font-family: var(--font-mono)', 'font-size: 11px', 'color: var(--text-muted)']]],
  );
});

test('the window height counts a code point line in 16 px lines wrapped as a row is: none for zero characters, one line for one, three for sixteen syllables, four for seventeen, and a second line once the text passes 71 cells', () => {
  const row = { key: 'value', value: '/bin/helper' };
  const four = [row, row, row, row];
  const sized = (...items: Parameters<typeof ownerWindowBlocks>) => ownerWindowHeight({ ...CONFIRM, blocks: ownerWindowBlocks(...items) });
  const linesFor = (text: string) => (sized(...four, ...codePointsOf(text)) - sized(...four)) / 16;
  const syllables = (count: number) => Array.from({ length: count }, (_unused, index) => String.fromCodePoint(0xac00 + index)).join('');
  const latin1 = (count: number) => Array.from({ length: count }, (_unused, index) => String.fromCodePoint(0xa0 + index)).join('');
  assert.deepEqual(codePointsOf('/bin/helper'), []);
  assert.equal(linesFor('/bin/helper'), 0);
  assert.equal(linesFor(syllables(1)), 1);
  assert.equal(linesFor(syllables(4)), 1);
  assert.equal(linesFor(syllables(5)), 2);
  assert.equal(linesFor(syllables(16)), 3);
  assert.equal(linesFor(syllables(17)), 4);
  assert.equal(linesFor(syllables(400)), 4);
  assert.equal(codePointsOf(latin1(6))[0]!.text.length, 71);
  assert.equal(linesFor(latin1(6)), 1);
  assert.equal(linesFor(latin1(7)), 2);
  assert.equal(linesFor(latin1(16)), 3);
  assert.equal(linesFor(latin1(17)), 3);
});

test('the window is never taller than the room the screen has below the top of the app window, and never shorter than its 180 px minimum', () => {
  const page: OwnerWindowPage = { html: '', width: 520, height: 761 };
  assert.deepEqual(fittedToScreen(page, 1000), page);
  assert.deepEqual(fittedToScreen(page, 761), page);
  assert.deepEqual(fittedToScreen(page, 600.7), { ...page, height: 600 });
  assert.deepEqual(fittedToScreen(page, 90), { ...page, height: 180 });
  assert.deepEqual(fittedToScreen({ ...page, height: 200 }, 600), { ...page, height: 200 });
});
