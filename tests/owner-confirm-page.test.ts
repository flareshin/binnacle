import assert from 'node:assert/strict';
import test from 'node:test';
import { credentialHelperDialog, pluginDirsDialog, type OwnerDialogOptions } from '../src/main/ownerConfirm.ts';
import { OWNER_CONFIRM_CSP, ownerConfirmHtml, ownerConfirmReviewUrl, pressedButton } from '../src/main/ownerConfirmPage.ts';

const TOKEN = 'a'.repeat(32);
const FILE = '/Users/owner/.claude/settings.json';
const SHOWN_SPACE = '<span class="space">\u2423</span><wbr>';
const count = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].length;
const withText = (text: string): OwnerDialogOptions => ({
  message: `Confirm ${text}`,
  lines: [{ kind: 'field', label: text, value: text }, { kind: 'value', label: text, value: text }, { kind: 'warning', text }, { kind: 'note', text }],
  buttons: ['Not now', text],
  defaultId: 0,
  cancelId: 0,
});

test('the confirm page shows the title, each field, the warnings and the note, with one button per choice and focus on Not now', () => {
  const html = ownerConfirmHtml(pluginDirsDialog({ file: FILE, value: '/Users/owner/plugins/one:/Users/owner/plugins/two' }).options, TOKEN);
  assert.match(html, /<h1[^>]*>Confirm CLAUDE_CODE_PLUGIN_DIRS<\/h1>/);
  assert.match(html, /<dt>File<\/dt><dd>\/Users\/owner\/\.claude\/settings\.json<\/dd>/);
  assert.match(html, /<h2>Value<\/h2><div class="value-text">\/Users\/owner\/plugins\/one:<wbr>\/Users\/owner\/plugins\/two<\/div>/);
  assert.match(html, /<dt>SHA-256<\/dt><dd>[0-9a-f]{12}…<\/dd>/);
  assert.match(html, /<p class="note">Sessions stay refused until you confirm this value\./);
  assert.deepEqual([...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map((match) => [match[2], / autofocus/.test(match[1]!), / class="primary"/.test(match[1]!), /value="(\d)"/.exec(match[1]!)?.[1]]), [['Not now', true, false, '0'], ['Use this value', false, true, '1']]);
  assert.match(html, new RegExp(`<input type="hidden" name="token" value="${TOKEN}">`));
});

test('a value that cannot be pinned gets a page with Close only', () => {
  const html = ownerConfirmHtml(credentialHelperDialog({ file: FILE, key: 'apiKeyHelper', value: 'x'.repeat(1025) }).options, TOKEN);
  assert.deepEqual([...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]), ['Close']);
  assert.match(html, /<h1[^>]*>apiKeyHelper cannot be pinned<\/h1>/);
});

test('markup in any text is shown as text: it adds no element, no form, no refresh and no second focus', () => {
  const hostile = [
    '<meta http-equiv="refresh" content="0;url=/answer?token=x&button=1">',
    '</dd></dl><form action="/answer"><button autofocus name="button" value="1">Not now</button></form>',
    '"><script>location="/answer?button=1"</script>',
    `' autofocus onfocus='x' "&amp;<img src=x>`,
  ];
  const plain = ownerConfirmHtml(withText('plain'), TOKEN);
  for (const text of hostile) {
    const html = ownerConfirmHtml(withText(text), TOKEN);
    for (const tag of [/<meta/g, /<form/g, /<button/g, /<input/g, /<script/g, /<img/g, /<a /g, /<(?!span class="space">\u2423<|wbr>)[a-z]/g]) assert.equal(count(html, tag), count(plain, tag), `${tag} for ${text}`);
    const asText = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
    assert.ok(html.includes(`<p class="note">${asText}</p>`), text);
    assert.ok(html.includes(`<h1>Confirm ${asText}</h1>`), text);
    const asReviewText = asText.replaceAll(' ', SHOWN_SPACE);
    assert.ok(html.includes(`<div class="value-text">${asReviewText}</div>`), text);
    assert.ok(html.includes(`<dt>${asText}</dt><dd>${asReviewText}</dd>`), text);
  }
  assert.ok(ownerConfirmHtml(withText('plain'), `"><b>`).includes('value="&quot;&gt;&lt;b&gt;"'));
  assert.equal(count(plain, /<script/g), 0);
  assert.equal(count(plain, / autofocus/g), 1);
});

test('the page allows no script, no network and no form target but itself', () => {
  assert.equal(OWNER_CONFIRM_CSP, "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  assert.ok(ownerConfirmHtml(withText('plain'), TOKEN).includes(`<meta http-equiv="Content-Security-Policy" content="${OWNER_CONFIRM_CSP}">`));
});

test('a value of 1024 characters that all show escaped is on the page whole', () => {
  const value = '\u00e9'.repeat(1024);
  const html = ownerConfirmHtml(credentialHelperDialog({ file: FILE, key: 'apiKeyHelper', value }).options, TOKEN);
  assert.ok(html.includes(`<div class="value-text">${'\\u{00E9}'.repeat(1024)}</div>`));
});

test('warnings and the short fields come before the value, so a long value cannot push them out of sight; the value scrolls in its own box', () => {
  const html = ownerConfirmHtml(credentialHelperDialog({ file: FILE, key: 'apiKeyHelper', value: `${'a b '.repeat(200)}\u00e9 ` }).options, TOKEN);
  const at = (text: string) => html.indexOf(text, html.indexOf('<main>'));
  const order = ['<p class="warning">Contains non-ASCII', '<p class="warning">Contains leading, trailing or repeated spaces', '<dt>File</dt>', '<dt>Key</dt>', '<dt>SHA-256</dt>', '<section class="value">', '<p class="note">'].map(at);
  assert.ok(order.every((position) => position > 0), JSON.stringify(order));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(html, /\.value-text \{[^}]*overflow-y: auto/);
  assert.match(html, /\.value-text::-webkit-scrollbar \{ width: 10px; \}/);
  assert.match(html, /\ndd \{ max-height: 58px; overflow-y: auto; \}/);
  assert.match(html, /dd::-webkit-scrollbar,/);
  assert.match(html, /\nmain > \* \{ flex: none; \}/);
  assert.match(html, /\nmain > \.value \{ flex: 0 1 auto; min-height: 72px;/);
  assert.match(html, /\nmain \{ flex: 1; min-height: 0; [^}]*overflow-y: auto;/);
  assert.match(html, /<form method="get" action="\/answer">/);
  assert.equal(count(html, /<button type="submit" name="button" value="[01]"/g), 2);
  assert.match(html, /\ndd, \.value-text \{ font-family: "SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; overflow-wrap: anywhere;/);
  assert.match(html, /\nmain::-webkit-scrollbar-thumb, dd::-webkit-scrollbar-thumb, \.value-text::-webkit-scrollbar-thumb \{ background: light-dark\(#6e7781, #8b949e\); border-radius: 5px; \}/);
  assert.match(html, /\n\.space \{ color: light-dark\(#59636e, #9198a1\); \}/);
  assert.doesNotMatch(html, /display: none|visibility: hidden|transparent|opacity/);
});

test('every space in a field or the value is drawn as a mark, so none can hide at a line end or beside a colon', () => {
  const html = ownerConfirmHtml(credentialHelperDialog({ file: '/Users/owner/Application Support/settings.json', key: 'apiKeyHelper', value: 'sh -c "echo a: b"' }).options, TOKEN);
  assert.ok(html.includes(`<dd>/Users/owner/Application${SHOWN_SPACE}Support/settings.json</dd>`));
  assert.ok(html.includes(`<div class="value-text">sh${SHOWN_SPACE}-c${SHOWN_SPACE}&quot;echo${SHOWN_SPACE}a:<wbr>${SHOWN_SPACE}b&quot;</div>`));
  const shownTexts = [...html.matchAll(/<(?:dd|div class="value-text")>(.*?)<\/(?:dd|div)>/g)].map((match) => match[1]!.replaceAll(SHOWN_SPACE, ''));
  assert.equal(shownTexts.length, 4);
  for (const shown of shownTexts) assert.doesNotMatch(shown, /\s/);
  assert.match(html, /<p class="note">Claude runs this command/);
});

test('a press counts only from the review page of this window: right origin, path and token, and a button that exists', () => {
  const review = ownerConfirmReviewUrl(TOKEN);
  assert.equal(review, `app://owner-confirm/review/${TOKEN}`);
  const answer = (query: string, base = 'app://owner-confirm/answer') => pressedButton(`${base}?${query}`, TOKEN, 2);
  assert.equal(answer(`token=${TOKEN}&button=1`), 1);
  assert.equal(answer(`token=${TOKEN}&button=0`), 0);
  assert.equal(answer(`button=1&token=${TOKEN}`), 1);
  for (const wrong of [`token=${'b'.repeat(32)}&button=1`, 'button=1', `token=${TOKEN}`, `token=${TOKEN}&button=2`, `token=${TOKEN}&button=-1`, `token=${TOKEN}&button=1.0`, `token=${TOKEN}&button=01`, `token=${TOKEN}&button=1&button=0`, `token=${TOKEN}&token=${TOKEN}&button=1`]) assert.equal(answer(wrong), null, wrong);
  assert.equal(answer(`token=${TOKEN}&button=1`, 'app://binnacle/answer'), null);
  assert.equal(answer(`token=${TOKEN}&button=1`, 'https://owner-confirm/answer'), null);
  assert.equal(answer(`token=${TOKEN}&button=1`, 'app://owner-confirm/review'), null);
  assert.equal(answer(`token=${TOKEN}&button=1`, 'app://someone@owner-confirm/answer'), null);
  assert.equal(answer(`token=${TOKEN}&button=1`, 'app://someone:secret@owner-confirm/answer'), null);
  assert.equal(pressedButton('not a url', TOKEN, 2), null);
  assert.equal(pressedButton(`app://owner-confirm/answer?token=&button=1`, '', 2), null);
});
