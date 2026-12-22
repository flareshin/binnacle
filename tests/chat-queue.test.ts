import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import { chatRows, upsertItem } from '../src/renderer/chat/chatView.ts';
import { chatHarness, flush } from './helpers/fakeChat.ts';

const RESULT_SUCCESS = { type: 'result', subtype: 'success' };
const prompt = (text: string) => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
const ownerMessages = (items: readonly ChatItem[]) => {
  const latest = new Map<string, ChatItem>();
  for (const item of items) latest.set(item.id, item);
  return [...latest.values()].flatMap((item) => (item.kind === 'message' && item.author === 'You' ? [[item.text, item.delivery ?? 'sent']] : []));
};

test('a message sent while a turn runs is held, shown as queued, and goes to claude when the turn ends, one per turn in the order typed', async () => {
  const { session, items, query, states } = chatHarness();
  assert.equal(session.send('first'), true);
  assert.equal(session.send('second'), true);
  assert.equal(session.send('third'), true);
  await flush();
  assert.deepEqual(query.prompts, [prompt('first')]);
  assert.deepEqual(ownerMessages(items), [['first', 'sent'], ['second', 'queued'], ['third', 'queued']]);

  query.emit(RESULT_SUCCESS);
  await flush();
  assert.deepEqual(query.prompts, [prompt('first'), prompt('second')]);
  assert.deepEqual(ownerMessages(items), [['first', 'sent'], ['second', 'sent'], ['third', 'queued']]);
  assert.deepEqual(states.at(-1), { phase: 'working' });

  query.emit(RESULT_SUCCESS);
  await flush();
  assert.deepEqual(query.prompts.at(-1), prompt('third'));
  query.emit(RESULT_SUCCESS);
  await flush();
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
  assert.equal(query.prompts.length, 3);
});

test('a queued message can be withdrawn before it goes, and then never reaches claude; a sent one cannot', async () => {
  const { session, items, query } = chatHarness();
  session.send('first');
  session.send('second thoughts');
  const queuedId = items.findLast((item) => item.kind === 'message')!.id;
  const sentId = items.find((item) => item.kind === 'message')!.id;
  assert.equal(session.withdrawQueued(sentId), false);
  assert.equal(session.withdrawQueued(queuedId), true);
  assert.equal(session.withdrawQueued(queuedId), false);
  assert.deepEqual(ownerMessages(items), [['first', 'sent'], ['second thoughts', 'withdrawn']]);
  query.emit(RESULT_SUCCESS);
  await flush();
  assert.deepEqual(query.prompts, [prompt('first')]);
});

test('Send now hands a queued message to claude in the running turn and leaves the others queued', async () => {
  const { session, items, query } = chatHarness();
  session.send('first');
  session.send('later');
  session.send('urgent');
  const urgentId = items.findLast((item) => item.kind === 'message')!.id;
  assert.equal(session.sendQueuedNow(urgentId), true);
  assert.equal(session.sendQueuedNow(urgentId), false);
  await flush();
  assert.deepEqual(query.prompts, [prompt('first'), prompt('urgent')]);
  assert.deepEqual(ownerMessages(items), [['first', 'sent'], ['later', 'queued'], ['urgent', 'sent']]);
});

test('Stop holds what was queued before it: held messages never go by themselves, and Send now or Withdraw still works on them', async () => {
  const { session, items, query } = chatHarness();
  session.send('first');
  session.send('queued before stop');
  await session.stop();
  query.emit({ type: 'result', subtype: 'error_during_execution' });
  await flush();
  assert.deepEqual(query.prompts, [prompt('first')]);
  assert.deepEqual(ownerMessages(items), [['first', 'sent'], ['queued before stop', 'held']]);

  session.send('a new turn');
  await flush();
  query.emit(RESULT_SUCCESS);
  await flush();
  assert.deepEqual(query.prompts, [prompt('first'), prompt('a new turn')]);
  const heldId = items.find((item) => item.kind === 'message' && item.text === 'queued before stop')!.id;
  assert.equal(session.sendQueuedNow(heldId), true);
  await flush();
  assert.deepEqual(query.prompts.at(-1), prompt('queued before stop'));
});

test('a message typed after Stop, before the stopped turn has ended, goes as soon as that turn ends', async () => {
  const { session, items, query } = chatHarness();
  session.send('first');
  session.send('queued before stop');
  await session.stop();
  session.send('instead, do X');
  assert.deepEqual(ownerMessages(items).at(-1), ['instead, do X', 'queued']);
  query.emit({ type: 'result', subtype: 'error_during_execution' });
  await flush();
  assert.deepEqual(query.prompts, [prompt('first'), prompt('instead, do X')]);
  assert.deepEqual(ownerMessages(items), [['first', 'sent'], ['queued before stop', 'held'], ['instead, do X', 'sent']]);
});

test('a queued message moves below what claude said meanwhile when it is handed over, in main and in the window', async () => {
  const { session, items, query } = chatHarness();
  session.send('first');
  session.send('second');
  query.emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'reply to first' }] }, parent_tool_use_id: null });
  query.emit(RESULT_SUCCESS);
  await flush();
  const texts = (list: readonly ChatItem[]) => list.flatMap((item) => (item.kind === 'message' ? [item.text] : []));
  assert.deepEqual(texts(session.items()), ['first', 'reply to first', 'second']);
  assert.deepEqual(texts(items.reduce<ChatItem[]>(upsertItem, [])), ['first', 'reply to first', 'second']);
});

test('when the session ends, what was never handed over stays readable as not sent, without buttons', async () => {
  const { session, items, query } = chatHarness();
  session.send('first');
  session.send('never sent');
  query.stream.end();
  await flush();
  assert.deepEqual(ownerMessages(items), [['first', 'sent'], ['never sent', 'unsent']]);
  const unsent = await drawCard({ kind: 'message', id: 'u2', author: 'You', text: 'never sent', delivery: 'unsent' });
  assert.match(unsent, /never sent/);
  assert.match(unsent, /<p class="chat-queued"><span>Not sent: the chat ended first<\/span><\/p>/);
});

test('only a message the owner withdrew is not drawn', () => {
  const rows = chatRows([
    { kind: 'message', id: 'u1', author: 'You', text: 'kept' },
    { kind: 'message', id: 'u2', author: 'You', text: 'gone', delivery: 'withdrawn' },
    { kind: 'message', id: 'u3', author: 'You', text: 'waiting', delivery: 'queued' },
    { kind: 'message', id: 'u4', author: 'You', text: 'stopped', delivery: 'held' },
    { kind: 'message', id: 'u5', author: 'You', text: 'ended', delivery: 'unsent' },
  ]);
  assert.deepEqual(rows.map((row) => row.id), ['u1', 'u3', 'u4', 'u5']);
});

async function drawCard(item: ChatItem, readOnly = false): Promise<string> {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { importTsx } = await import('./helpers/renderTsx.ts');
  const { ChatCard } = await importTsx<{ ChatCard: (props: Record<string, unknown>) => unknown }>('src/renderer/chat/ChatCards.tsx');
  return renderToStaticMarkup(createElement(ChatCard as never, { item, actions: { queued: () => undefined }, view: {}, readOnly }));
}

test('a queued or held message says why it waits and offers Send now and Withdraw, each described by its message; a sent message and a read-only chat offer neither', async () => {
  const queued = await drawCard({ kind: 'message', id: 'u2', author: 'You', text: 'next', delivery: 'queued' });
  assert.match(queued, /<article class="chat-message author-owner queued">/);
  assert.match(queued, /<p class="chat-owner-text" id="chat-message-u2">next<\/p>/);
  assert.match(
    queued,
    /<p class="chat-queued"><span>Queued: goes to claude when the turn ends, one queued message per turn<\/span><button type="button" class="link-btn" aria-describedby="chat-message-u2">Send now<\/button><button type="button" class="link-btn" aria-describedby="chat-message-u2">Withdraw<\/button><\/p>/,
  );
  const held = await drawCard({ kind: 'message', id: 'u3', author: 'You', text: 'kept back', delivery: 'held' });
  assert.match(held, /<span>Held: the turn was stopped before this went<\/span><button[^>]*>Send now<\/button><button[^>]*>Withdraw<\/button>/);
  assert.doesNotMatch(await drawCard({ kind: 'message', id: 'u1', author: 'You', text: 'sent' }), /chat-queued|Send now/);
  assert.doesNotMatch(await drawCard({ kind: 'message', id: 'u2', author: 'You', text: 'next', delivery: 'queued' }, true), /<button/);
});

test('a turn claude starts by itself reads as working, queues what is typed, can be stopped, and hands the queued message over when it ends', async () => {
  const init = { type: 'system', subtype: 'init', permissionMode: 'default' };
  const { session, items, query, states } = chatHarness();
  session.send('run it in the background');
  query.emit(init);
  query.emit(RESULT_SUCCESS);
  await flush();
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });

  query.emit(init);
  await flush();
  assert.deepEqual(states.at(-1), { phase: 'working' });
  session.send('typed meanwhile');
  assert.deepEqual(ownerMessages(items), [['run it in the background', 'sent'], ['typed meanwhile', 'queued']]);
  query.emit(RESULT_SUCCESS);
  await flush();
  assert.deepEqual(query.prompts, [prompt('run it in the background'), prompt('typed meanwhile')]);
  query.emit(RESULT_SUCCESS);
  query.emit(init);
  await flush();
  await session.stop();
  assert.equal(query.interrupts, 1);
  query.emit({ type: 'result', subtype: 'error_during_execution' });
  await flush();
  assert.deepEqual(items.at(-1), { kind: 'notice', id: 'n3', text: 'Stopped.' });
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
});

test('a message handed over with Send now that claude answers in a turn of its own still reads as working after the first result', async () => {
  const { session, items, query, states } = chatHarness();
  session.send('first');
  session.send('urgent');
  session.sendQueuedNow(items.findLast((item) => item.kind === 'message')!.id);
  query.emit(RESULT_SUCCESS);
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default' });
  await flush();
  assert.deepEqual(states.at(-1), { phase: 'working' });
});
