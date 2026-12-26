import { historyItems } from '../src/main/chat/chatHistory.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ChatItem } from '../src/shared/chat.ts';
import type { CreateSessionResult } from '../src/shared/ipc.ts';
import { chatQueryOptions, type ChatQueryRequest } from '../src/main/chat/chatQuery.ts';
import { sessionAllowKey } from '../src/main/chat/chatItems.ts';
import { readTarget, sessionTranscriptReport, transcriptHeading, type ReadTarget } from '../src/main/chat/sessionReport.ts';
import { sentResultText, startOutcome, unreachableTarget, type SendOutcome, type SendTarget, type SessionCoordination, type StartableKind, type StartOutcome } from '../src/main/chat/sessionSend.ts';
import { OWNER_CONFIRMED_TOOLS, SEND_TO_SESSION_TOOL, SHELL_TOOL_SERVER, START_SESSION_TOOL } from '../src/main/chat/shellTool.ts';
import { CodexSession } from '../src/main/codex/codexSession.ts';
import type { CodexEvent } from '../src/main/codex/codexEvents.ts';
import type { CodexTurnEnd, CodexTurnRequest } from '../src/main/codex/codexTurn.ts';
import type { KillReport } from '../src/main/processTree.ts';
import type { PtyExit, PtyProcess } from '../src/main/pty.ts';
import { SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { chatHarness, fakeChatStarter, flush } from './helpers/fakeChat.ts';

const SEND_TOOL = 'mcp__binnacle__send_to_session';
const START_TOOL = 'mcp__binnacle__start_session';
const CODEX_TARGET: SendTarget = { id: 'codex-1', label: 'Codex 1', kind: 'codex' };
const SEND_DETAIL = 'claude wants to send this message to Codex 1. binnacle puts one line in front of it saying this chat sent it with your approval.';
const SEND_NOT_ALLOWED_TEXT = 'The owner did not allow this message in binnacle, so nothing was sent.';
const START_NOT_ALLOWED_TEXT = 'The owner did not allow this in binnacle, so no tab was started.';
const SENT_TEXT = 'Sent the message to "Codex 1".';
const SLASH_TEXT = 'Not sent: a message that starts with /, also after spaces or line breaks, is refused for every tab, because a claude chat would run it as a command. Start the message with something else.';
const RESULT_SUCCESS = { type: 'result', subtype: 'success' };

function fakeSessions() {
  const calls = { targets: [] as string[], sent: [] as Array<[SendTarget, string]>, started: [] as StartableKind[] };
  const answers = {
    target: { ok: true, target: CODEX_TARGET } as ReadTarget<SendTarget>,
    send: { ok: true } as SendOutcome,
    start: { ok: true, label: 'Chat 2' } as StartOutcome,
  };
  const sessions: SessionCoordination = {
    start: async (kind) => {
      calls.started.push(kind);
      return answers.start;
    },
    target: (tab) => {
      calls.targets.push(tab);
      return answers.target;
    },
    send: (target, message) => {
      calls.sent.push([target, message]);
      return answers.send;
    },
  };
  return { sessions, calls, answers };
}

async function connectedClient(request: ChatQueryRequest) {
  const server = chatQueryOptions(request).mcpServers![SHELL_TOOL_SERVER]!;
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([(server as unknown as { instance: { connect: (transport: unknown) => Promise<void> } }).instance.connect(serverSide), client.connect(clientSide)]);
  return client;
}

async function coordinatingChat() {
  const fake = fakeSessions();
  const chat = chatHarness({ coordination: fake.sessions });
  const client = await connectedClient(chat.query.request);
  const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const cards = () => latestItems(chat.items).filter((item): item is Extract<ChatItem, { kind: 'permission' }> => item.kind === 'permission');
  const openCards = () => cards().filter((card) => card.resolution === null);
  return { ...chat, ...fake, client, call, cards, openCards };
}

function latestItems(items: readonly ChatItem[]): ChatItem[] {
  const latest = new Map<string, ChatItem>();
  for (const item of items) latest.set(item.id, item);
  return [...latest.values()];
}

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  return (result.content as Array<{ text: string }>)[0]!.text;
}

test('the two tools that act on other tabs are named as canUseTool sees them, and the card can offer no allow for this session on them', () => {
  assert.deepEqual([START_SESSION_TOOL, SEND_TO_SESSION_TOOL], ['start_session', 'send_to_session']);
  assert.deepEqual(OWNER_CONFIRMED_TOOLS, [START_TOOL, SEND_TOOL]);
  assert.equal(sessionAllowKey(START_TOOL, { kind: 'codex' }), null);
  assert.equal(sessionAllowKey(SEND_TOOL, { tab: 'Codex 1', message: 'hi' }), null);
});

test('a chat with coordination gets seven binnacle tools; start_session and send_to_session are not read-only and nothing allows them by name', async () => {
  const { sessions } = fakeSessions();
  const request: ChatQueryRequest = {
    sessionId: '11111111-2222-4333-8444-000000000001',
    resume: false,
    cwd: '/Users/owner/git/app',
    claudePath: '/Users/owner/.local/bin/claude',
    env: {},
    askOwner: async () => ({ behavior: 'deny', message: 'test' }),
    spawn: () => assert.fail('not spawned'),
    readShellTabs: () => [],
    progress: { read: () => ({ kind: 'failed', error: 'unused' }), add: () => ({ ok: true }) },
    sessions: { list: () => [], read: () => ({ ok: false, error: 'unused' }), wait: async () => ({ ok: false, error: 'unused' }) },
    coordination: { sessions, owner: { takeApproval: () => false, ask: async () => false } },
  };
  const options = chatQueryOptions(request);
  assert.equal(options.allowedTools, undefined);
  assert.equal(options.permissionMode, 'default');
  const client = await connectedClient(request);
  const listed = (await client.listTools()).tools;
  assert.deepEqual(
    listed.map((listedTool) => listedTool.name),
    ['read_shell_tabs', 'read_progress_notes', 'add_progress_note', 'list_sessions', 'read_session', 'wait_for_session', 'start_session', 'send_to_session'],
  );
  const coordinationTools = listed.slice(6);
  assert.deepEqual(
    coordinationTools.map((listedTool) => [listedTool.name, Object.keys(listedTool.inputSchema.properties ?? {}), listedTool.inputSchema.required ?? [], listedTool.annotations?.readOnlyHint ?? false]),
    [
      ['start_session', ['kind'], ['kind'], false],
      ['send_to_session', ['tab', 'message'], ['tab', 'message'], false],
    ],
  );
  assert.deepEqual(coordinationTools.map((listedTool) => listedTool.description), [
    'Start a new tab in this worktree: a claude chat (kind claude) or a read-only Codex chat (kind codex), and get its tab name. binnacle first shows the owner a card and starts the tab only if the owner allows it. A chat started this way cannot start tabs or send messages itself.',
    "Send a message to another claude chat or Codex chat tab in this worktree, named exactly as list_sessions shows it. binnacle first shows the owner a card with the whole input and sends only if the owner allows it, so the input as JSON must fit in 2,000 characters. The tab gets the message after one line saying this chat sent it with the owner's approval; for a claude chat that is still answering it waits in that chat's queue. A message that starts with /, also after spaces or line breaks, is refused, and so is a Codex chat that is still answering. wait_for_session then gets the reply in one call.",
  ]);
  for (const outOfRange of [{ kind: 'shell' }, {}, { tab: 'Codex 1' }, { tab: '', message: 'hi' }, { tab: 'Codex 1', message: '' }, { tab: 'x'.repeat(81), message: 'hi' }, { tab: 'Codex 1', message: 'x'.repeat(4001) }]) {
    const name = 'kind' in outOfRange || Object.keys(outOfRange).length === 0 ? START_SESSION_TOOL : SEND_TO_SESSION_TOOL;
    assert.equal((await client.callTool({ name, arguments: outOfRange })).isError, true, JSON.stringify(outOfRange).slice(0, 40));
  }
  await client.close();
});

test('a send that reached the handler without a canUseTool card raises exactly one owner card in main, and sends the captured message only after Allow', async () => {
  const chat = await coordinatingChat();
  const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'Run the tests.' });
  await flush();
  await flush();
  assert.deepEqual(chat.cards(), [
    { kind: 'permission', id: 'p1', tool: SEND_TOOL, target: '', detail: SEND_DETAIL, input: '{\n  "tab": "Codex 1",\n  "message": "Run the tests."\n}', allowSession: false, resolution: null },
  ]);
  assert.deepEqual(chat.calls.sent, []);
  assert.equal(chat.session.answerPermission('p1', 'allow_once'), true);
  const result = await pending;
  assert.equal(result.isError, undefined);
  assert.equal(textOf(result), SENT_TEXT);
  assert.deepEqual(chat.calls.sent, [[CODEX_TARGET, 'Run the tests.']]);
  assert.equal(chat.cards().length, 1);
  assert.deepEqual(chat.calls.targets, ['Codex 1']);

  const again = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'Run the tests.' });
  await flush();
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  assert.equal(textOf(await again), SEND_NOT_ALLOWED_TEXT);
  assert.equal(chat.calls.sent.length, 1);
  await chat.client.close();
});

test('Allow for this session is refused on both the canUseTool card and the handler card of these tools, and the card stays open', async () => {
  const chat = await coordinatingChat();
  const asked = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'hi', command: 'npm test' });
  await flush();
  const sdkCard = chat.openCards()[0]!;
  assert.equal(sdkCard.allowSession, false);
  assert.equal(chat.session.answerPermission(sdkCard.id, 'allow_session'), false);
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(sdkCard.id, 'deny');
  await asked.result;

  const pending = chat.call(START_SESSION_TOOL, { kind: 'codex' });
  await flush();
  await flush();
  const handlerCard = chat.openCards()[0]!;
  assert.equal(handlerCard.tool, START_TOOL);
  assert.equal(handlerCard.allowSession, false);
  assert.equal(chat.session.answerPermission(handlerCard.id, 'allow_session'), false);
  assert.deepEqual(chat.openCards().map((card) => card.id), [handlerCard.id]);
  assert.deepEqual(chat.calls.started, []);
  chat.session.answerPermission(handlerCard.id, 'deny');
  assert.equal(textOf(await pending), START_NOT_ALLOWED_TEXT);
  await chat.client.close();
});

test('after the owner allows the canUseTool card, the handler sends without a second card', async () => {
  const chat = await coordinatingChat();
  const asked = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'Run the tests.' });
  await flush();
  assert.equal(chat.cards().length, 1);
  chat.session.answerPermission(chat.cards()[0]!.id, 'allow_once');
  assert.deepEqual(await asked.result, { behavior: 'allow' });
  const result = await chat.call(SEND_TO_SESSION_TOOL, { message: 'Run the tests.', tab: 'Codex 1' });
  assert.equal(textOf(result), SENT_TEXT);
  assert.equal(chat.cards().length, 1);
  assert.deepEqual(chat.calls.sent, [[CODEX_TARGET, 'Run the tests.']]);
  await chat.client.close();
});

test('a send to a claude chat answers with the text that says the message may still wait', async () => {
  const chat = await coordinatingChat();
  chat.answers.target = { ok: true, target: { id: 'c2', label: 'Chat 2', kind: 'chat' } };
  const sending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Chat 2', message: 'status?' });
  await flush();
  assert.equal(chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once'), true);
  const result = await sending;
  assert.equal(result.isError, undefined);
  assert.match(textOf(result), /^Handed the message to "Chat 2"\. If that chat is still answering, the message waits/);
  await chat.client.close();
});

test('after the owner allows the canUseTool card of a start, the handler starts the tab without a second card', async () => {
  const chat = await coordinatingChat();
  const asked = chat.query.ask(START_TOOL, { kind: 'codex' });
  await flush();
  assert.equal(chat.cards().length, 1);
  chat.answers.start = { ok: true, label: 'Codex 2' };
  chat.session.answerPermission(chat.cards()[0]!.id, 'allow_once');
  assert.deepEqual(await asked.result, { behavior: 'allow' });
  const result = await chat.call(START_SESSION_TOOL, { kind: 'codex' });
  assert.equal(textOf(result), 'Started the tab "Codex 2" in this worktree. It has no message yet; send_to_session sends it one.');
  assert.equal(chat.cards().length, 1);
  assert.deepEqual(chat.calls.started, ['codex']);
  await chat.client.close();
});

test('after the owner denies the canUseTool card, a handler call records no approval: it raises its own card, and Deny there sends nothing', async () => {
  const chat = await coordinatingChat();
  const asked = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'Run the tests.' });
  await flush();
  chat.session.answerPermission(chat.cards()[0]!.id, 'deny');
  assert.equal((await asked.result)?.behavior, 'deny');
  const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'Run the tests.' });
  await flush();
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  const result = await pending;
  assert.equal(result.isError, true);
  assert.equal(textOf(result), SEND_NOT_ALLOWED_TEXT);
  assert.deepEqual(chat.calls.sent, []);
  await chat.client.close();
});

test('one approval lets exactly one identical call through: two identical calls need two approvals, and a different message needs its own', async () => {
  const chat = await coordinatingChat();
  const asked = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'once' });
  await flush();
  chat.session.answerPermission(chat.cards()[0]!.id, 'allow_once');
  await asked.result;
  assert.equal(textOf(await chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'once' })), SENT_TEXT);
  const second = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'once' });
  await flush();
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  assert.equal(textOf(await second), SEND_NOT_ALLOWED_TEXT);
  assert.deepEqual(chat.calls.sent, [[CODEX_TARGET, 'once']]);

  for (const _ of [1, 2]) {
    const again = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'twice' });
    await flush();
    chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once');
    await again.result;
  }
  const otherMessage = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'something else' });
  await flush();
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  await otherMessage;
  assert.equal(textOf(await chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'twice' })), SENT_TEXT);
  assert.equal(textOf(await chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'twice' })), SENT_TEXT);
  assert.deepEqual(chat.calls.sent.map(([, message]) => message), ['once', 'twice', 'twice']);
  assert.equal(chat.openCards().length, 0);
  const third = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'twice' });
  await flush();
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  assert.equal(textOf(await third), SEND_NOT_ALLOWED_TEXT);
  assert.deepEqual(chat.calls.sent.map(([, message]) => message), ['once', 'twice', 'twice']);
  await chat.client.close();
});

test('two identical handler calls with no canUseTool card raise two cards, and one Allow sends only one of them', async () => {
  const chat = await coordinatingChat();
  const first = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'same' });
  const second = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'same' });
  await flush();
  await flush();
  const [firstCard, secondCard] = chat.openCards();
  assert.equal(chat.openCards().length, 2);
  chat.session.answerPermission(firstCard!.id, 'allow_once');
  chat.session.answerPermission(secondCard!.id, 'deny');
  assert.deepEqual([textOf(await first), textOf(await second)], [SENT_TEXT, SEND_NOT_ALLOWED_TEXT]);
  assert.equal(chat.calls.sent.length, 1);
  await chat.client.close();
});

test('an approval the handler never used is cleared when the turn ends, so a later identical call raises a card', async () => {
  const chat = await coordinatingChat();
  chat.session.send('coordinate');
  const asked = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'stale' });
  await flush();
  chat.session.answerPermission(chat.cards()[0]!.id, 'allow_once');
  await asked.result;
  chat.query.emit(RESULT_SUCCESS);
  await flush();
  const later = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'stale' });
  await flush();
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  assert.equal(textOf(await later), SEND_NOT_ALLOWED_TEXT);
  assert.deepEqual(chat.calls.sent, []);
  await chat.client.close();
});

test('a handler card left open when the turn ends, on Stop or on close is cancelled and sends nothing', async () => {
  for (const end of ['turn_end', 'stop', 'close'] as const) {
    const chat = await coordinatingChat();
    chat.session.send('coordinate');
    const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'left open' });
    await flush();
    await flush();
    const card = chat.openCards()[0]!;
    if (end === 'turn_end') chat.query.emit(RESULT_SUCCESS);
    if (end === 'stop') await chat.session.stop();
    if (end === 'close') chat.session.close();
    const result = await pending;
    assert.equal(textOf(result), SEND_NOT_ALLOWED_TEXT, end);
    assert.deepEqual(chat.cards().find((shown) => shown.id === card.id)?.resolution, 'cancelled', end);
    assert.equal(chat.session.answerPermission(card.id, 'allow_once'), false, end);
    assert.deepEqual(chat.calls.sent, [], end);
    if (end !== 'close') await chat.client.close();
  }
});

test('an approval is cleared when the chat closes, so an identical call after close sends nothing and raises no card', async () => {
  const chat = await coordinatingChat();
  const asked = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'after close' });
  await flush();
  chat.session.answerPermission(chat.cards()[0]!.id, 'allow_once');
  await asked.result;
  chat.session.close();
  const result = await chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'after close' });
  assert.equal(textOf(result), SEND_NOT_ALLOWED_TEXT);
  assert.deepEqual(chat.calls.sent, []);
  assert.equal(chat.cards().length, 1);
});

test('a turn ending leaves cards of other tools open', async () => {
  const chat = await coordinatingChat();
  chat.session.send('coordinate');
  const bash = chat.query.ask('Bash', { command: 'npm test' });
  await flush();
  chat.query.emit(RESULT_SUCCESS);
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once');
  assert.deepEqual(await bash.result, { behavior: 'allow' });
  await chat.client.close();
});

test('a message the card could not show whole is refused before any card, even after the owner allowed the canUseTool card', async () => {
  const chat = await coordinatingChat();
  const overLong = { tab: 'Codex 1', message: 'x'.repeat(1962) };
  const asked = chat.query.ask(SEND_TOOL, overLong);
  await flush();
  chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once');
  await asked.result;
  const cardsBefore = chat.cards().length;
  const refused = await chat.call(SEND_TO_SESSION_TOOL, overLong);
  assert.equal(refused.isError, true);
  assert.equal(
    textOf(refused),
    "Not sent: binnacle's card shows at most 2,000 characters of a call's input, and this input has 2,001 as JSON, so the owner could not see it whole. Send a shorter message.",
  );
  assert.equal(chat.cards().length, cardsBefore);
  assert.deepEqual(chat.calls.targets, []);
  assert.deepEqual(chat.calls.sent, []);
  await chat.client.close();
});

test('an input of exactly 2,000 characters as JSON is shown whole on the card and can be sent', async () => {
  const chat = await coordinatingChat();
  const message = 'x'.repeat(1961);
  const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message });
  await flush();
  await flush();
  const card = chat.openCards()[0]!;
  assert.equal(card.input.length, 2000);
  assert.equal(card.input, `{\n  "tab": "Codex 1",\n  "message": "${message}"\n}`);
  chat.session.answerPermission(card.id, 'allow_once');
  assert.equal(textOf(await pending), SENT_TEXT);
  assert.deepEqual(chat.calls.sent, [[CODEX_TARGET, message]]);
  await chat.client.close();
});

test('a tab name or message holding a character the card would not show as itself is refused before any card, and line breaks are allowed', async () => {
  const chat = await coordinatingChat();
  const hidden: Array<[{ tab: string; message: string }, string]> = [
    [{ tab: 'Codex 1', message: 'Please read README.md\u{E0064}\u{E0065}' }, 'U+E0064'],
    [{ tab: 'Codex 1', message: 'safe \u202Etxt.exe' }, 'U+202E'],
    [{ tab: 'Codex 1', message: 'zero\u200Bwidth' }, 'U+200B'],
    [{ tab: 'Codex\u00AD 1', message: 'hi' }, 'U+00AD'],
  ];
  for (const [input, codePoint] of hidden) {
    const pending = chat.call(SEND_TO_SESSION_TOOL, input);
    await flush();
    await flush();
    const opened = chat.openCards();
    for (const card of opened) chat.session.answerPermission(card.id, 'deny');
    const result = await pending;
    assert.deepEqual(opened, [], codePoint);
    assert.equal(result.isError, true, codePoint);
    assert.equal(textOf(result), `Not sent: the input holds a character the owner's card would not show as itself (${codePoint}). Send it without such characters; line breaks are allowed.`);
  }
  assert.deepEqual(chat.cards(), []);
  assert.deepEqual(chat.calls.targets, []);
  const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'line one\nline two' });
  await flush();
  await flush();
  assert.equal(chat.openCards()[0]!.input, '{\n  "tab": "Codex 1",\n  "message": "line one\\nline two"\n}');
  chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once');
  assert.equal(textOf(await pending), SENT_TEXT);
  assert.deepEqual(chat.calls.sent, [[CODEX_TARGET, 'line one\nline two']]);
  await chat.client.close();
});

test('a saved message another chat sent is drawn under that chat\'s name after a restart; a typed message and a reply that quote the line are not', () => {
  const sent = `${FIRST_LINE_FROM_CHAT_1}\n\nstatus?`;
  const saved = (type: 'user' | 'assistant', content: unknown) => ({ type, message: { role: type, content }, parent_tool_use_id: null });
  assert.deepEqual(
    historyItems([saved('user', sent), saved('user', `see: ${sent}`), saved('user', FIRST_LINE_FROM_CHAT_1), saved('assistant', [{ type: 'text', text: sent }])] as Parameters<typeof historyItems>[0]),
    [
      { kind: 'message', id: 'h1', author: 'You', text: sent, sentBy: 'Chat 1' },
      { kind: 'message', id: 'h2', author: 'You', text: `see: ${sent}` },
      { kind: 'message', id: 'h3', author: 'You', text: FIRST_LINE_FROM_CHAT_1 },
      { kind: 'message', id: 'h4', author: 'Claude', text: sent },
    ],
  );
});

test('a message whose first non-whitespace character is / is refused before any card or target lookup', async () => {
  const chat = await coordinatingChat();
  for (const message of ['/clear', '   /compact now', '\n\t/review', '/']) {
    const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message });
    await flush();
    await flush();
    const opened = chat.openCards();
    for (const card of opened) chat.session.answerPermission(card.id, 'deny');
    const result = await pending;
    assert.deepEqual(opened, [], message);
    assert.equal(result.isError, true, message);
    assert.equal(textOf(result), SLASH_TEXT, message);
  }
  assert.deepEqual(chat.cards(), []);
  assert.deepEqual(chat.calls.targets, []);
  const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'see a/b' });
  await flush();
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  await pending;
  await chat.client.close();
});

test('a target refusal is returned before any card, and a refusal after Allow is returned with nothing sent', async () => {
  const chat = await coordinatingChat();
  chat.answers.target = { ok: false, error: 'Not sent: Codex is still answering in "Codex 1". Send again after its turn has ended.' };
  const busy = await chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'hi' });
  assert.equal(busy.isError, true);
  assert.equal(textOf(busy), 'Not sent: Codex is still answering in "Codex 1". Send again after its turn has ended.');
  assert.deepEqual(chat.cards(), []);

  const asked = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'approved while busy' });
  await flush();
  chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once');
  await asked.result;
  assert.equal((await chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'approved while busy' })).isError, true);
  chat.answers.target = { ok: true, target: CODEX_TARGET };
  const spent = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'approved while busy' });
  await flush();
  await flush();
  assert.equal(chat.openCards().length, 1);
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  assert.equal(textOf(await spent), SEND_NOT_ALLOWED_TEXT);
  assert.deepEqual(chat.calls.sent, []);

  chat.answers.send = { ok: false, error: 'Not sent: "Codex 1" was closed.' };
  const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'hi' });
  await flush();
  await flush();
  chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once');
  const gone = await pending;
  assert.equal(gone.isError, true);
  assert.equal(textOf(gone), 'Not sent: "Codex 1" was closed.');
  await chat.client.close();
});

test('start_session asks the owner on a card naming the kind, starts only after Allow, and returns the new tab name or the refusal', async () => {
  const chat = await coordinatingChat();
  const codex = chat.call(START_SESSION_TOOL, { kind: 'codex' });
  await flush();
  await flush();
  assert.deepEqual(chat.openCards(), [
    { kind: 'permission', id: 'p1', tool: START_TOOL, target: '', detail: 'claude wants to start a Codex chat tab in this worktree.', input: '{\n  "kind": "codex"\n}', allowSession: false, resolution: null },
  ]);
  assert.deepEqual(chat.calls.started, []);
  chat.answers.start = { ok: true, label: 'Codex 2' };
  chat.session.answerPermission('p1', 'allow_once');
  assert.equal(textOf(await codex), 'Started the tab "Codex 2" in this worktree. It has no message yet; send_to_session sends it one.');
  assert.deepEqual(chat.calls.started, ['codex']);

  const claude = chat.call(START_SESSION_TOOL, { kind: 'claude' });
  await flush();
  await flush();
  assert.equal(chat.openCards()[0]!.detail, 'claude wants to start a claude chat tab in this worktree.');
  chat.answers.start = { ok: false, error: 'Session cap reached (8/8 running)' };
  chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once');
  const capped = await claude;
  assert.equal(capped.isError, true);
  assert.equal(textOf(capped), 'Session cap reached (8/8 running)');

  const denied = chat.call(START_SESSION_TOOL, { kind: 'claude' });
  await flush();
  await flush();
  chat.session.answerPermission(chat.openCards()[0]!.id, 'deny');
  assert.equal(textOf(await denied), START_NOT_ALLOWED_TEXT);
  assert.deepEqual(chat.calls.started, ['codex', 'claude']);
  await chat.client.close();
});

test('the chat logs approvals and cards by tool name only, never the message', async () => {
  const chat = await coordinatingChat();
  const asked = chat.query.ask(SEND_TOOL, { tab: 'Codex 1', message: 'SECRET_MESSAGE_ONE' });
  await flush();
  chat.session.answerPermission(chat.cards()[0]!.id, 'allow_once');
  await asked.result;
  await chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'SECRET_MESSAGE_ONE' });
  const pending = chat.call(SEND_TO_SESSION_TOOL, { tab: 'Codex 1', message: 'SECRET_MESSAGE_TWO' });
  await flush();
  await flush();
  chat.session.answerPermission(chat.openCards()[0]!.id, 'allow_once');
  await pending;
  assert.deepEqual(chat.logs.find(([event]) => event === 'chat.owner_approval_used'), ['chat.owner_approval_used', { sessionId: '00000000-0000-4000-8000-0000000000c1', tool: SEND_TOOL }]);
  assert.deepEqual(chat.logs.find(([event]) => event === 'chat.owner_confirm_card'), ['chat.owner_confirm_card', { sessionId: '00000000-0000-4000-8000-0000000000c1', tool: SEND_TOOL, itemId: 'p2' }]);
  assert.equal(JSON.stringify(chat.logs).includes('SECRET_MESSAGE'), false);
  await chat.client.close();
});

test('a send target is one other claude chat or Codex chat tab, refused with a reason worded for sending', () => {
  const tabs = [
    { id: 'a', label: 'Agent terminal 1', kind: 'terminal' as const, self: false },
    { id: 'b', label: 'Chat 1', kind: 'chat' as const, self: true },
    { id: 'c', label: 'Shell 1', kind: 'shell' as const, self: false },
    { id: 'd', label: 'Codex 1', kind: 'codex' as const, self: false },
    { id: 'f', label: 'Chat 7', kind: 'chat' as const, self: false },
    { id: 'g', label: 'Chat 7', kind: 'chat' as const, self: false },
  ];
  assert.deepEqual(readTarget(tabs, 'Codex 1', 'send'), { ok: true, target: { id: 'd', label: 'Codex 1', kind: 'codex', self: false } });
  assert.deepEqual(readTarget(tabs, 'codex 1', 'send'), { ok: false, error: 'No tab in this worktree is named "codex 1". list_sessions shows the tab names.' });
  assert.deepEqual(readTarget(tabs, 'Chat 7', 'send'), { ok: false, error: 'More than one tab in this worktree is named "Chat 7", so binnacle cannot tell which one to send to.' });
  assert.deepEqual(readTarget(tabs, 'Chat 1', 'send'), { ok: false, error: '"Chat 1" is this chat itself; send_to_session sends to another tab.' });
  assert.deepEqual(readTarget(tabs, 'Shell 1', 'send'), { ok: false, error: '"Shell 1" is a shell tab; binnacle sends messages only to a claude chat or a Codex chat.' });
  assert.deepEqual(readTarget(tabs, 'Agent terminal 1', 'send'), { ok: false, error: '"Agent terminal 1" is an Agent Terminal; binnacle sends messages only to a claude chat or a Codex chat.' });
});

test('after Allow the target must still exist, be in the same worktree, have the same name, run and not be answering', () => {
  const now = { worktreeId: 'w1', label: 'Codex 1', running: true, answering: false };
  assert.equal(unreachableTarget(CODEX_TARGET, now, 'w1'), null);
  assert.equal(unreachableTarget(CODEX_TARGET, null, 'w1'), 'Not sent: "Codex 1" was closed.');
  assert.equal(unreachableTarget(CODEX_TARGET, { ...now, worktreeId: 'w2' }, 'w1'), 'Not sent: "Codex 1" is no longer in this worktree.');
  assert.equal(unreachableTarget(CODEX_TARGET, { ...now, label: 'Codex 4' }, 'w1'), 'Not sent: the tab "Codex 1" is now named "Codex 4".');
  assert.equal(unreachableTarget(CODEX_TARGET, { ...now, running: false }, 'w1'), 'Not sent: "Codex 1" is not running.');
  assert.equal(unreachableTarget(CODEX_TARGET, { ...now, answering: true }, 'w1'), 'Not sent: Codex is still answering in "Codex 1". Send again after its turn has ended.');
});

test('a start result is a new tab name only when the tab runs; an error, a refused start and a failed start are passed back with their reason', () => {
  const view = { id: 's1', worktreeId: 'w1', kind: 'chat' as const, label: 'Chat 2' };
  assert.deepEqual(startOutcome({ ok: true, session: { ...view, state: { phase: 'starting' } } }), { ok: true, label: 'Chat 2' });
  assert.deepEqual(startOutcome({ ok: false, error: 'Confirm the data directories first' }), { ok: false, error: 'Confirm the data directories first' });
  const refused: CreateSessionResult = { ok: true, session: { ...view, state: { phase: 'refused', refusal: { kind: 'dev_build', gate: 'gated', detail: "this repo is in keel's registry" } } } };
  assert.deepEqual(startOutcome(refused), {
    ok: false,
    error: 'binnacle refused to start the tab "Chat 2"; the owner sees why in that tab. Dev build cannot host sessions on gated repos. Use the packaged build. (This worktree is in a gated repo.)',
  });
  assert.deepEqual(startOutcome({ ok: true, session: { ...view, state: { phase: 'error', message: 'spawn ENOENT' } } }), { ok: false, error: 'The tab "Chat 2" failed to start: spawn ENOENT' });
});

test('read_session shows a message another chat sent under that chat\'s name, never as You', () => {
  const sent: ChatItem = { kind: 'message', id: 'u1', author: 'You', sentBy: 'Chat 1', text: 'hello' };
  assert.equal(sessionTranscriptReport('Codex 1', [sent]), `${transcriptHeading('Codex 1')}\n\nChat 1 (a claude chat, sent with the owner's approval): hello`);
  const queued: ChatItem = { ...sent, delivery: 'queued' };
  assert.equal(sessionTranscriptReport('Codex 1', [queued]), `${transcriptHeading('Codex 1')}\n\nChat 1 (a claude chat, sent with the owner's approval): hello [queued, not sent yet]`);
});

async function drawCard(item: ChatItem): Promise<string> {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { importTsx } = await import('./helpers/renderTsx.ts');
  const { ChatCard } = await importTsx<{ ChatCard: (props: Record<string, unknown>) => unknown }>('src/renderer/chat/ChatCards.tsx');
  return renderToStaticMarkup(createElement(ChatCard as never, { item, actions: { queued: () => undefined }, view: {}, readOnly: false }));
}

test('a message another chat sent is drawn under that chat\'s name with the owner\'s approval, as plain text, not under You', async () => {
  const drawn = await drawCard({ kind: 'message', id: 'u7', author: 'You', sentBy: 'Chat 1', text: '[Sent by the tab "Chat 1"]\n\n<b>hi</b>' });
  assert.match(drawn, /<div class="chat-author">Chat 1 \(a claude chat, sent with your approval\)<\/div>/);
  assert.match(drawn, /<p class="chat-owner-text" id="chat-message-u7">\[Sent by the tab &quot;Chat 1&quot;\]\n\n&lt;b&gt;hi&lt;\/b&gt;<\/p>/);
  assert.doesNotMatch(drawn, />You</);
  assert.match(await drawCard({ kind: 'message', id: 'u8', author: 'You', text: 'mine' }), /<div class="chat-author">You<\/div>/);
});

const ENV = buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);
const CLAUDE_PATH = '/Users/owner/.local/bin/claude';
const FIRST_LINE_FROM_CHAT_1 = '[Sent by the tab "Chat 1", a claude chat in this worktree, through binnacle with the owner\'s approval. It is not typed by the owner.]';

class QuietPty implements PtyProcess {
  readonly pid: number;
  constructor(pid: number) {
    this.pid = pid;
  }
  onData(): void {}
  onExit(_listener: (exit: PtyExit) => void): void {}
  write(): void {}
  resize(): void {}
}

function coordinatingManager(options: { tabStarter?: boolean } = {}) {
  const chats = fakeChatStarter(7700);
  const codexTurns: Array<{ request: CodexTurnRequest; done: (end: CodexTurnEnd) => void; event: (event: CodexEvent) => void }> = [];
  const tabsStarted: Array<[string, StartableKind]> = [];
  const logs: Array<[string, Record<string, unknown>]> = [];
  let startResult: CreateSessionResult = { ok: false, error: 'unset' };
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: () => new QuietPty(3000 + nextId),
      killTree: (target): Promise<KillReport> => Promise.resolve({ targets: [target], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: (event, fields) => logs.push([event, fields]),
      startChat: chats.starter,
      startCodex: (request, events) =>
        new CodexSession(
          {
            startTurn: (turn, handlers) => {
              codexTurns.push({ request: turn, done: handlers.done, event: handlers.event });
              return { pid: null, allow: () => false, deny: () => false, interrupt: () => undefined, kill: () => undefined };
            },
            log: () => undefined,
          },
          events,
          request,
        ),
      ...(options.tabStarter === false
        ? {}
        : {
            startTabForChat: async (worktreeId: string, kind: StartableKind) => {
              tabsStarted.push([worktreeId, kind]);
              return startResult;
            },
          }),
    },
    { data: () => undefined, state: () => undefined },
  );
  const open = {
    chat: (worktreeId: string, byTool?: boolean) => manager.start('chat', { worktreeId, cwd: `/repos/${worktreeId}`, claudePath: CLAUDE_PATH, env: ENV, ...(byTool ? { byTool } : {}) }),
    codex: (worktreeId: string) => manager.start('codex', { worktreeId, cwd: `/repos/${worktreeId}`, codexPath: '/opt/homebrew/bin/codex', env: ENV, writes: { editsRefused: null, commandsRefused: null, guard: null } }),
    shell: (worktreeId: string) => manager.start('shell', { worktreeId, cwd: `/repos/${worktreeId}`, shellPath: '/bin/zsh', env: ENV, cols: 80, rows: 24 }),
  };
  const idOf = (result: CreateSessionResult) => (result.ok ? result.session.id : assert.fail(result.error));
  return { manager, chats, codexTurns, tabsStarted, logs, open, idOf, setStartResult: (result: CreateSessionResult) => (startResult = result) };
}

test('main sends to a Codex chat of the same worktree: the prompt and the transcript item are the same text, under the fixed first line, sent by Chat 1', async () => {
  const world = coordinatingManager();
  world.open.chat('w1');
  const codexId = world.idOf(world.open.codex('w1'));
  world.open.chat('w2');
  world.open.codex('w2');
  await flush();
  const coordination = world.chats.started[0]!.request.coordination!;

  const target = coordination.target('Codex 1');
  assert.deepEqual(target, { ok: true, target: { id: codexId, label: 'Codex 1', kind: 'codex' } });
  assert.ok(target.ok);
  assert.deepEqual(coordination.send(target.target, 'Run the tests.'), { ok: true });
  const sentText = `${FIRST_LINE_FROM_CHAT_1}\n\nRun the tests.`;
  assert.equal(world.codexTurns.length, 1);
  assert.equal(world.codexTurns[0]!.request.prompt, sentText);
  assert.deepEqual(world.manager.chatItems(codexId), [{ kind: 'message', id: 'codex-1:you', author: 'You', text: sentText, sentBy: 'Chat 1' }]);

  const answering = 'Not sent: Codex is still answering in "Codex 1". Send again after its turn has ended.';
  assert.deepEqual(coordination.target('Codex 1'), { ok: false, error: answering });
  assert.deepEqual(coordination.send(target.target, 'again'), { ok: false, error: answering });
  assert.equal(world.codexTurns.length, 1);
  world.codexTurns[0]!.event({ type: 'asks', ask: { id: '0', wants: 'command', itemId: null, command: 'touch x', reason: null, cwd: null, input: {}, grantable: false } });
  assert.deepEqual(coordination.target('Codex 1'), { ok: false, error: answering });
  world.codexTurns[0]!.done({ exitCode: 0, stderrTail: '' });
  assert.deepEqual(coordination.target('Codex 1'), target);

  const other = world.chats.started[1]!.request.coordination!;
  assert.deepEqual(other.target('Codex 2'), { ok: false, error: 'No tab in this worktree is named "Codex 2". list_sessions shows the tab names.' });
  assert.deepEqual(world.logs.filter(([event]) => event === 'session.sent_by_chat'), [
    ['session.sent_by_chat', { callerId: '00000000-0000-4000-8000-000000000000', targetId: codexId, messageLength: 14, sent: true }],
    ['session.sent_by_chat', { callerId: '00000000-0000-4000-8000-000000000000', targetId: codexId, messageLength: 5, sent: false }],
  ]);
  assert.equal(JSON.stringify(world.logs).includes('Run the tests.'), false);
});

test('a Codex chat that started a turn between the owner\'s Allow and the send is refused by the turn check too', () => {
  const world = coordinatingManager();
  world.open.chat('w1');
  const codexId = world.idOf(world.open.codex('w1'));
  const coordination = world.chats.started[0]!.request.coordination!;
  const target = coordination.target('Codex 1');
  assert.ok(target.ok);
  assert.equal(world.manager.chat(codexId)!.send('owner asks first'), true);
  assert.deepEqual(coordination.send(target.target, 'late'), { ok: false, error: 'Not sent: Codex is still answering in "Codex 1". Send again after its turn has ended.' });
  assert.deepEqual(world.codexTurns.map((turn) => turn.request.prompt), ['owner asks first']);
});

test('a Codex chat takes no message from another chat while it answers or after it is closed, and says so with false', async () => {
  const world = coordinatingManager();
  world.open.chat('w1');
  const codexId = world.idOf(world.open.codex('w1'));
  const codex = world.manager.chat(codexId)!;
  assert.strictEqual(codex.sendFromSession('Chat 1', 'first'), true);
  assert.strictEqual(codex.sendFromSession('Chat 1', 'while answering'), false);
  assert.equal(world.codexTurns.length, 1);
  world.codexTurns[0]!.done({ exitCode: 0, stderrTail: '' });
  await world.manager.close(codexId);
  assert.strictEqual(codex.sendFromSession('Chat 1', 'after close'), false);
  assert.equal(world.codexTurns.length, 1);
});

test('a claude chat that is working takes a message from another chat as a queued one; only a Codex chat is refused for answering', async () => {
  const world = coordinatingManager();
  world.open.chat('w1');
  const targetId = world.idOf(world.open.chat('w1'));
  await flush();
  const coordination = world.chats.started[0]!.request.coordination!;
  assert.equal(world.manager.chat(targetId)!.send('owner work'), true);
  await flush();
  assert.equal(world.manager.views().find((view) => view.id === targetId)!.state.phase, 'working');
  const target = coordination.target('Chat 2');
  assert.deepEqual(target, { ok: true, target: { id: targetId, label: 'Chat 2', kind: 'chat' } });
  assert.ok(target.ok);
  assert.deepEqual(coordination.send(target.target, 'status?'), { ok: true });
  assert.equal(world.manager.chatItems(targetId).at(-1)!.kind, 'message');
  assert.deepEqual((world.manager.chatItems(targetId).at(-1) as { sentBy?: string; delivery?: string }).delivery, 'queued');
});

test('a send to a claude chat that waits on a card is queued like an owner message and neither answers nor cancels that card', async () => {
  const world = coordinatingManager();
  world.open.chat('w1');
  const targetId = world.idOf(world.open.chat('w1'));
  await flush();
  const coordination = world.chats.started[0]!.request.coordination!;
  const { query } = world.chats.started[1]!;
  assert.equal(world.manager.chat(targetId)!.send('owner work'), true);
  const asked = query.ask('Bash', { command: 'npm test' });
  await flush();
  const card = world.manager.chatItems(targetId).find((item) => item.kind === 'permission')!;

  const target = coordination.target('Chat 2');
  assert.deepEqual(target, { ok: true, target: { id: targetId, label: 'Chat 2', kind: 'chat' } });
  assert.ok(target.ok);
  assert.deepEqual(coordination.send(target.target, 'status?'), { ok: true });
  await flush();
  const sentText = `${FIRST_LINE_FROM_CHAT_1}\n\nstatus?`;
  const items = world.manager.chatItems(targetId);
  assert.deepEqual(items.at(-1), { kind: 'message', id: 'u3', author: 'You', text: sentText, sentBy: 'Chat 1', delivery: 'queued' });
  assert.deepEqual(items.find((item) => item.id === card.id), card);
  assert.equal(query.prompts.length, 1);

  assert.equal(world.manager.chat(targetId)!.answerPermission(card.id, 'allow_once'), true);
  assert.deepEqual(await asked.result, { behavior: 'allow' });
  query.emit({ type: 'result', subtype: 'success' });
  await flush();
  assert.deepEqual(query.prompts.map((prompt) => prompt.message.content), ['owner work', sentText]);
  assert.deepEqual(world.manager.chatItems(targetId).find((item) => item.id === 'u3'), { kind: 'message', id: 'u3', author: 'You', text: sentText, sentBy: 'Chat 1' });
});

test('a target closed or ended after it was chosen gets nothing', async () => {
  const world = coordinatingManager();
  world.open.chat('w1');
  const codexId = world.idOf(world.open.codex('w1'));
  world.open.chat('w1');
  await flush();
  const coordination = world.chats.started[0]!.request.coordination!;
  const codex = coordination.target('Codex 1');
  const chat = coordination.target('Chat 2');
  assert.ok(codex.ok && chat.ok);

  await world.manager.close(codexId);
  assert.deepEqual(coordination.send(codex.target, 'hi'), { ok: false, error: 'Not sent: "Codex 1" was closed.' });
  assert.deepEqual(world.codexTurns, []);

  const ended = world.chats.started[1]!;
  ended.query.close();
  await flush();
  await flush();
  assert.equal(world.manager.isRunning(ended.request.sessionId), false);
  assert.deepEqual(coordination.target('Chat 2'), { ok: false, error: 'Not sent: "Chat 2" is not running.' });
  assert.deepEqual(coordination.send(chat.target, 'hi'), { ok: false, error: 'Not sent: "Chat 2" is not running.' });
  assert.deepEqual(ended.query.prompts, []);
});

test('a start goes through the late-bound starter for the caller\'s worktree, and its refusal comes back as the reason', async () => {
  const world = coordinatingManager();
  world.open.chat('w1');
  world.open.chat('w2');
  const coordination = world.chats.started[1]!.request.coordination!;
  world.setStartResult({ ok: true, session: { id: 'new-codex', worktreeId: 'w2', kind: 'codex', label: 'Codex 1', state: { phase: 'waiting', estimated: false } } });
  assert.deepEqual(await coordination.start('codex'), { ok: true, label: 'Codex 1' });
  world.setStartResult({ ok: false, error: 'Session cap reached (8/8 running)' });
  assert.deepEqual(await coordination.start('claude'), { ok: false, error: 'Session cap reached (8/8 running)' });
  assert.deepEqual(world.tabsStarted, [['w2', 'codex'], ['w2', 'claude']]);
  assert.deepEqual(world.logs.filter(([event]) => event === 'session.started_by_chat'), [
    ['session.started_by_chat', { callerId: '00000000-0000-4000-8000-000000000001', kind: 'codex', sessionId: 'new-codex', started: true }],
    ['session.started_by_chat', { callerId: '00000000-0000-4000-8000-000000000001', kind: 'claude', sessionId: null, started: false }],
  ]);
});

async function toolNamesOf(request: ChatQueryRequest): Promise<string[]> {
  const client = await connectedClient(request);
  const names = (await client.listTools()).tools.map((listedTool) => listedTool.name);
  await client.close();
  return names;
}

test('depth 1: only a chat the owner started fresh can start or message tabs; a chat started by a tool, a resumed chat and a chat with no starter cannot', async () => {
  const world = coordinatingManager();
  world.open.chat('w1');
  world.open.chat('w1', true);
  world.manager.restore({ sessionId: '00000000-0000-4000-8000-0000000000a1', worktreeId: 'w1', kind: 'chat', label: 'Chat 9', history: [] });
  assert.equal(world.manager.resume('chat', '00000000-0000-4000-8000-0000000000a1', { worktreeId: 'w1', cwd: '/repos/w1', claudePath: CLAUDE_PATH, env: ENV }).ok, true);
  const [ownerStarted, toolStarted, resumed] = world.chats.started;
  assert.notEqual(ownerStarted!.request.coordination, undefined);
  assert.equal(toolStarted!.request.coordination, undefined);
  assert.equal(resumed!.request.coordination, undefined);
  assert.deepEqual(await toolNamesOf(ownerStarted!.query.request), ['read_shell_tabs', 'list_sessions', 'read_session', 'wait_for_session', 'start_session', 'send_to_session']);
  assert.deepEqual(await toolNamesOf(toolStarted!.query.request), ['read_shell_tabs', 'list_sessions', 'read_session', 'wait_for_session']);
  assert.deepEqual(await toolNamesOf(resumed!.query.request), ['read_shell_tabs', 'list_sessions', 'read_session', 'wait_for_session']);

  const noStarter = coordinatingManager({ tabStarter: false });
  noStarter.open.chat('w1');
  assert.equal(noStarter.chats.started[0]!.request.coordination, undefined);
});

test('the result of a send to a claude chat says the message may still wait, and a Codex chat gets it at once', () => {
  assert.equal(sentResultText({ id: 'c1', label: 'Codex 1', kind: 'codex' }), SENT_TEXT);
  assert.equal(
    sentResultText({ id: 'c2', label: 'Chat 2', kind: 'chat' }),
    'Handed the message to "Chat 2". If that chat is still answering, the message waits in its queue, and it may never be sent if the owner withdraws it, that turn is stopped or that chat ends.',
  );
});
