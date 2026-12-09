import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { agoText, NO_PAST_CHATS_TEXT, PAST_CHATS_OFF_TEXT, PAST_CHATS_READING_TEXT, pastChatsStatus } from '../src/renderer/state/pastChats.ts';
import { importTsx } from './helpers/renderTsx.ts';

test('a saved chat says how long ago it last changed, in the largest whole unit', () => {
  const now = 10 * 24 * 60 * 60_000;
  assert.equal(agoText(now - 20_000, now), 'just now');
  assert.equal(agoText(now - 5 * 60_000, now), '5 min ago');
  assert.equal(agoText(now - 3 * 60 * 60_000, now), '3 h ago');
  assert.equal(agoText(now - 2 * 24 * 60 * 60_000, now), '2 d ago');
  assert.equal(agoText(now + 5000, now), 'just now');
});

test('the sheet says what it is doing or why it lists nothing, and nothing extra once chats are listed', () => {
  assert.equal(pastChatsStatus(null), PAST_CHATS_READING_TEXT);
  assert.equal(pastChatsStatus({ kind: 'off' }), PAST_CHATS_OFF_TEXT);
  assert.equal(pastChatsStatus({ kind: 'failed', error: 'EACCES' }), 'Saved chats could not be read: EACCES');
  assert.equal(pastChatsStatus({ kind: 'read', chats: [] }), NO_PAST_CHATS_TEXT);
  assert.equal(pastChatsStatus({ kind: 'read', chats: [{ sessionId: 's', title: 't', lastModified: 0 }] }), null);
});

test('each saved chat is a button with its title and age; all are disabled while one is opening', async () => {
  const { PastChatsList } = await importTsx<{ PastChatsList: (props: Record<string, unknown>) => unknown }>('src/renderer/components/PastChatsSheet.tsx');
  const list = { kind: 'read', chats: [{ sessionId: 'a', title: 'Fix <login>', lastModified: 0 }, { sessionId: 'b', title: '(no title)', lastModified: 60_000 }] };
  const draw = (opening: string | null) => renderToStaticMarkup(createElement(PastChatsList as never, { list, now: 120_000, opening, onOpen: () => undefined }));
  assert.deepEqual([...draw(null).matchAll(/<button type="button" class="past-chat"><span class="past-chat-title">([^<]*)<\/span><span class="past-chat-when">([^<]*)<\/span>/g)].map((match) => [match[1], match[2]]), [['Fix &lt;login&gt;', '2 min ago'], ['(no title)', '1 min ago']]);
  assert.equal([...draw('a').matchAll(/class="past-chat" disabled=""/g)].length, 2);
  assert.match(renderToStaticMarkup(createElement(PastChatsList as never, { list: null, now: 0, opening: null, onOpen: () => undefined })), /^<p class="sheet-text">reading saved chats…<\/p>$/);
});
