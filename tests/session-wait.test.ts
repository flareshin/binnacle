import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ChatItem } from '../src/shared/chat.ts';
import type { CreateSessionResult } from '../src/shared/ipc.ts';
import { chatQueryOptions, type ChatQueryRequest } from '../src/main/chat/chatQuery.ts';
import { sessionAllowKey } from '../src/main/chat/chatItems.ts';
import { sessionWaitResult, transcriptHeading, type SessionWait } from '../src/main/chat/sessionReport.ts';
import { SHELL_TOOL_SERVER, WAIT_FOR_SESSION_TOOL } from '../src/main/chat/shellTool.ts';
import { waitForTurnEnd } from '../src/main/chat/sessionWait.ts';
import type { CodexEvent } from '../src/main/codex/codexEvents.ts';
import { CodexSession } from '../src/main/codex/codexSession.ts';
import type { CodexTurnHandlers, CodexTurnRequest } from '../src/main/codex/codexTurn.ts';
import type { KillReport } from '../src/main/processTree.ts';
import type { PtyExit, PtyProcess } from '../src/main/pty.ts';
import { SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { chatHarness, fakeChatStarter, flush } from './helpers/fakeChat.ts';

const ENV = buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);
const CLAUDE_PATH = '/Users/owner/.local/bin/claude';
const HEADING = transcriptHeading('Codex 1');
const SENT_BY_CHAT_1 =
  "Chat 1 (a claude chat, sent with the owner's approval): [Sent by the tab \"Chat 1\", a claude chat in this worktree, through binnacle with the owner's approval. It is not typed by the owner.]\n\nRun the tests.";
const CODEX_REPLY: CodexEvent = { type: 'item', completed: true, item: { id: 'item_0', type: 'agentMessage', text: 'The tests pass.' } };
const STILL_ANSWERING_2 = '"Codex 1" is still answering after 2 seconds; call wait_for_session again or read_session.';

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

function waitingWorld() {
  const chats = fakeChatStarter(7700);
  const turns: Array<{ request: CodexTurnRequest; handlers: CodexTurnHandlers }> = [];
  const clock = { ms: 0, sleeps: [] as number[], onSleep: async (_count: number): Promise<void> => undefined };
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: () => new QuietPty(3000 + nextId),
      killTree: (target): Promise<KillReport> => Promise.resolve({ targets: [target], escalated: false, survivors: [] }),
      now: () => clock.ms,
      sleep: async (ms) => {
        clock.ms += ms;
        clock.sleeps.push(ms);
        await clock.onSleep(clock.sleeps.length);
      },
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => undefined,
      startChat: chats.starter,
      startTabForChat: async () => ({ ok: false, error: 'unused' }),
      startCodex: (request, events) =>
        new CodexSession(
          {
            startTurn: (turn, handlers) => {
              turns.push({ request: turn, handlers });
              return { pid: null, allow: () => false, deny: () => false, interrupt: () => undefined, kill: () => undefined };
            },
            log: () => undefined,
          },
          events,
          request,
        ),
    },
    { data: () => undefined, state: () => undefined },
  );
  const idOf = (result: CreateSessionResult) => (result.ok ? result.session.id : assert.fail(result.error));
  const open = {
    chat: (worktreeId: string) => idOf(manager.start('chat', { worktreeId, cwd: `/repos/${worktreeId}`, claudePath: CLAUDE_PATH, env: ENV })),
    codex: (worktreeId: string) => idOf(manager.start('codex', { worktreeId, cwd: `/repos/${worktreeId}`, codexPath: '/opt/homebrew/bin/codex', env: ENV, writes: { editsRefused: null, commandsRefused: null, guard: null } })),
    shell: (worktreeId: string) => idOf(manager.start('shell', { worktreeId, cwd: `/repos/${worktreeId}`, shellPath: '/bin/zsh', env: ENV, cols: 80, rows: 24 })),
  };
  return { manager, chats, turns, clock, open };
}

async function connectedClient(request: ChatQueryRequest) {
  const server = chatQueryOptions(request).mcpServers![SHELL_TOOL_SERVER]!;
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([(server as unknown as { instance: { connect: (transport: unknown) => Promise<void> } }).instance.connect(serverSide), client.connect(clientSide)]);
  return client;
}

async function chatWithAnsweringCodex() {
  const world = waitingWorld();
  const chatId = world.open.chat('w1');
  const codexId = world.open.codex('w1');
  await flush();
  const caller = world.chats.started[0]!;
  const target = caller.request.coordination!.target('Codex 1');
  assert.ok(target.ok);
  assert.deepEqual(caller.request.coordination!.send(target.target, 'Run the tests.'), { ok: true });
  assert.equal(world.manager.views().find((view) => view.id === codexId)!.state.phase, 'working');
  const client = await connectedClient(caller.query.request);
  const wait = async (args: Record<string, unknown> = { tab: 'Codex 1' }) => {
    const result = await client.callTool({ name: WAIT_FOR_SESSION_TOOL, arguments: args });
    return { text: (result.content as Array<{ type: string; text: string }>)[0]!.text, isError: result.isError ?? false };
  };
  return { world, chatId, codexId, caller, client, wait };
}

test('wait_for_session returns at once when the tab is not answering, with the transcript under one first line', async () => {
  const world = waitingWorld();
  world.open.chat('w1');
  world.open.codex('w1');
  await flush();
  const client = await connectedClient(world.chats.started[0]!.query.request);
  const result = await client.callTool({ name: WAIT_FOR_SESSION_TOOL, arguments: { tab: 'Codex 1' } });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.content, [{ type: 'text', text: `"Codex 1" was not answering.\n\n${HEADING}\n(nothing in this transcript yet)` }]);
  assert.deepEqual(world.clock.sleeps, []);
  await client.close();
});

test('wait_for_session waits while the tab is working and returns its reply once the turn is over', async () => {
  const { world, codexId, client, wait } = await chatWithAnsweringCodex();
  world.clock.onSleep = async (count) => {
    if (count === 3) {
      world.turns[0]!.handlers.event(CODEX_REPLY);
      world.turns[0]!.handlers.done({ exitCode: 0, stderrTail: '' });
    }
  };
  const result = await wait();
  assert.deepEqual(result, { text: `"Codex 1" finished its turn.\n\n${HEADING}\n\n${SENT_BY_CHAT_1}\n\nCodex: The tests pass.`, isError: false });
  assert.deepEqual(world.clock.sleeps, [500, 500, 500]);
  assert.equal(world.manager.views().find((view) => view.id === codexId)!.state.phase, 'waiting');
  await client.close();
});

test('a wait says how many older items its read leaves out', async () => {
  const { world, caller, client } = await chatWithAnsweringCodex();
  world.turns[0]!.handlers.event(CODEX_REPLY);
  world.turns[0]!.handlers.done({ exitCode: 0, stderrTail: '' });
  const waited = await caller.query.request.sessions!.wait('Codex 1', 1, 5);
  assert.ok(waited.ok);
  assert.equal(waited.olderCount, 1);
  assert.equal(sessionWaitResult(waited, 5).text, `"Codex 1" was not answering.\n\n${HEADING}\n1 older item is not in this read; read_session takes up to 100 items.\n\nCodex: The tests pass.`);
  await client.close();
});

test('wait_for_session ends after the given seconds on the injected clock and says the tab is still answering', async () => {
  const { world, wait, client } = await chatWithAnsweringCodex();
  const result = await wait({ tab: 'Codex 1', seconds: 2 });
  assert.deepEqual(result, { text: `${STILL_ANSWERING_2}\n\n${HEADING}\n\n${SENT_BY_CHAT_1}`, isError: false });
  assert.deepEqual(world.clock.sleeps, [500, 500, 500, 500]);
  assert.equal(world.clock.ms, 2000);

  world.clock.sleeps.length = 0;
  world.clock.ms = 0;
  const byDefault = await wait();
  assert.equal(byDefault.text.split('\n')[0], '"Codex 1" is still answering after 120 seconds; call wait_for_session again or read_session.');
  assert.equal(world.clock.sleeps.length, 240);
  assert.equal(world.clock.ms, 120_000);
  await client.close();
});

test('a tab closed while waiting is an error with nothing else in it', async () => {
  const { world, codexId, wait, client } = await chatWithAnsweringCodex();
  world.clock.onSleep = async (count) => {
    if (count === 2) await world.manager.close(codexId);
  };
  assert.deepEqual(await wait(), { text: '"Codex 1" was closed while waiting.', isError: true });
  assert.deepEqual(world.clock.sleeps, [500, 500]);
  await client.close();
});

test('a tab whose process ended while waiting counts as closed too', () => {
  const phases = ['working', 'working', 'ended'] as const;
  let index = 0;
  const abort = new AbortController();
  return waitForTurnEnd({ phaseOf: () => phases[Math.min(index++, phases.length - 1)]!, seconds: 60, now: () => 0, sleep: async () => undefined, signal: abort.signal }).then((end) => assert.equal(end, 'closed'));
});

test('a chat that failed or was stopped, before or during the wait, is reported as no longer running, not as finished', async () => {
  for (const phases of [['working', 'error'], ['working', 'stopped'], ['error'], ['stopped']] as const) {
    let index = 0;
    const end = await waitForTurnEnd({ phaseOf: () => phases[Math.min(index++, phases.length - 1)]!, seconds: 60, now: () => 0, sleep: async () => undefined, signal: new AbortController().signal });
    assert.equal(end, 'failed', phases.join(' then '));
  }
  const result = sessionWaitResult({ ok: true, tab: 'Chat 2', end: 'failed', items: [] }, 120);
  assert.equal(result.text.split('\n')[0], '"Chat 2" is no longer running, and its last turn may not have finished; the transcript shows how far it got.');
  assert.equal(result.isError, true);
});

test('a claude chat whose process fails while another chat waits, or just before, is an error result with the transcript', async () => {
  const world = waitingWorld();
  world.open.chat('w1');
  const targetId = world.open.chat('w1');
  await flush();
  const client = await connectedClient(world.chats.started[0]!.query.request);
  assert.equal(world.manager.chat(targetId)!.send('go'), true);
  world.clock.onSleep = async (count) => {
    if (count !== 2) return;
    world.chats.started[1]!.query.fail(new Error('Claude Code process exited with code 1'));
    await flush();
  };
  const expected = [{ type: 'text', text: `"Chat 2" is no longer running, and its last turn may not have finished; the transcript shows how far it got.\n\n${transcriptHeading('Chat 2')}\n\nYou: go` }];
  for (const sleeps of [2, 2]) {
    const result = await client.callTool({ name: WAIT_FOR_SESSION_TOOL, arguments: { tab: 'Chat 2' } });
    assert.equal(result.isError, true);
    assert.deepEqual(result.content, expected);
    assert.equal(world.clock.sleeps.length, sleeps);
  }
  await client.close();
});

test('a claude chat that answered and failed later is not said to have been cut off', async () => {
  const world = waitingWorld();
  world.open.chat('w1');
  const targetId = world.open.chat('w1');
  await flush();
  const client = await connectedClient(world.chats.started[0]!.query.request);
  assert.equal(world.manager.chat(targetId)!.send('go'), true);
  const { query } = world.chats.started[1]!;
  query.emit({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'All done.' }] } });
  query.emit({ type: 'result', subtype: 'success', is_error: false });
  await flush();
  query.fail(new Error('Claude Code process exited with code 1'));
  await flush();
  const result = await client.callTool({ name: WAIT_FOR_SESSION_TOOL, arguments: { tab: 'Chat 2' } });
  assert.deepEqual(result.content, [{ type: 'text', text: `"Chat 2" is no longer running, and its last turn may not have finished; the transcript shows how far it got.\n\n${transcriptHeading('Chat 2')}\n\nYou: go\n\nClaude: All done.` }]);
  await client.close();
});

test('a tab that is already gone when the wait starts counts as closed without a poll', async () => {
  const sleeps: number[] = [];
  const end = await waitForTurnEnd({ phaseOf: () => null, seconds: 60, now: () => 0, sleep: async (ms) => void sleeps.push(ms), signal: new AbortController().signal });
  assert.equal(end, 'closed');
  assert.deepEqual(sleeps, []);
});

test('a tab that is gone from the manager while waiting is found by its id, not by a held object', async () => {
  const abort = new AbortController();
  const phases: Array<'working' | null> = ['working', 'working', null];
  let index = 0;
  const end = await waitForTurnEnd({ phaseOf: () => phases[index++]!, seconds: 60, now: () => 0, sleep: async () => undefined, signal: abort.signal });
  assert.equal(end, 'closed');
});

test('wait_for_session refuses a tab the way read_session does', async () => {
  const world = waitingWorld();
  world.open.chat('w1');
  world.open.codex('w1');
  world.open.shell('w1');
  world.open.codex('w2');
  world.manager.start('chat', { worktreeId: 'w1', cwd: '/repos/w1', claudePath: CLAUDE_PATH, env: ENV });
  world.manager.restore({ sessionId: '00000000-0000-4000-8000-0000000000a1', worktreeId: 'w1', kind: 'chat', label: 'Chat 7', history: [] });
  world.manager.restore({ sessionId: '00000000-0000-4000-8000-0000000000a2', worktreeId: 'w1', kind: 'chat', label: 'Chat 7', history: [] });
  world.manager.start('terminal', { worktreeId: 'w1', cwd: '/repos/w1', claudePath: CLAUDE_PATH, env: ENV, cols: 80, rows: 24 });
  await flush();
  const client = await connectedClient(world.chats.started[0]!.query.request);
  const refusals: Array<[string, string]> = [
    ['Chat 1', '"Chat 1" is this chat itself; read_session reads another tab.'],
    ['Shell 1', '"Shell 1" is a shell tab; read it with read_shell_tabs.'],
    ['Agent terminal 1', '"Agent terminal 1" is an Agent Terminal; binnacle cannot read its transcript.'],
    ['Codex 2', 'No tab in this worktree is named "Codex 2". list_sessions shows the tab names.'],
    ['Chat 7', 'More than one tab in this worktree is named "Chat 7", so binnacle cannot tell which one to read.'],
  ];
  for (const [tab, text] of refusals) {
    const result = await client.callTool({ name: WAIT_FOR_SESSION_TOOL, arguments: { tab, seconds: 5 } });
    assert.equal(result.isError, true, tab);
    assert.deepEqual(result.content, [{ type: 'text', text }], tab);
  }
  assert.deepEqual(world.clock.sleeps, []);
  await client.close();
});

function accessAnswering(calls: Array<[string, number, number]>) {
  return {
    list: () => [],
    read: () => ({ ok: false as const, error: 'unused' }),
    wait: async (tab: string, items: number, seconds: number): Promise<SessionWait> => {
      calls.push([tab, items, seconds]);
      return { ok: true, tab, end: 'not_answering', items: [] };
    },
  };
}

test('the schema takes seconds from 1 to 600 whole, defaults to 120, and passes the newest 20 items', async () => {
  const calls: Array<[string, number, number]> = [];
  const client = await connectedClient({
    sessionId: '11111111-2222-4333-8444-000000000001',
    resume: false,
    cwd: '/Users/owner/git/app',
    claudePath: CLAUDE_PATH,
    env: {},
    askOwner: async () => ({ behavior: 'deny', message: 'test' }),
    spawn: () => assert.fail('not spawned'),
    readShellTabs: () => [],
    sessions: accessAnswering(calls),
  });
  const tool = (await client.listTools()).tools.find((listed) => listed.name === WAIT_FOR_SESSION_TOOL)!;
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.deepEqual(tool.inputSchema.required, ['tab']);
  assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}), ['tab', 'seconds']);
  for (const arguments_ of [{ tab: 'Codex 1' }, { tab: 'Codex 1', seconds: 1 }, { tab: 'Codex 1', seconds: 600 }]) {
    assert.equal((await client.callTool({ name: WAIT_FOR_SESSION_TOOL, arguments: arguments_ })).isError, undefined);
  }
  for (const outOfRange of [{ tab: 'Codex 1', seconds: 0 }, { tab: 'Codex 1', seconds: 601 }, { tab: 'Codex 1', seconds: 2.5 }, { tab: '' }, { tab: 'x'.repeat(81) }, {}]) {
    assert.equal((await client.callTool({ name: WAIT_FOR_SESSION_TOOL, arguments: outOfRange })).isError, true, JSON.stringify(outOfRange).slice(0, 40));
  }
  assert.deepEqual(calls, [['Codex 1', 20, 120], ['Codex 1', 20, 1], ['Codex 1', 20, 600]]);
  await client.close();
});

test('wait_for_session offers no allow for the session and sends nothing to the tab', async () => {
  const { world, chatId, codexId, caller, wait, client } = await chatWithAnsweringCodex();
  assert.equal(sessionAllowKey('mcp__binnacle__wait_for_session', { tab: 'Codex 1' }), null);
  assert.equal(sessionAllowKey('mcp__binnacle__wait_for_session', { tab: 'Codex 1', seconds: 5 }), null);
  const itemsBefore = world.manager.chatItems(codexId).length;
  await wait({ tab: 'Codex 1', seconds: 1 });
  assert.equal(world.manager.chatItems(codexId).length, itemsBefore);
  assert.equal(world.turns.length, 1);
  assert.equal(caller.request.coordination !== undefined, true);
  await client.close();
});

test('when the calling chat is closed while it waits, the wait ends and stops polling', async () => {
  const { world, chatId, wait, client } = await chatWithAnsweringCodex();
  world.clock.onSleep = async (count) => {
    if (count === 3) await world.manager.close(chatId);
  };
  assert.deepEqual(await wait(), { text: 'Stopped waiting for "Codex 1": this chat\'s turn ended.', isError: true });
  assert.deepEqual(world.clock.sleeps, [500, 500, 500]);
  await client.close();
});

test('when the owner stops the calling chat\'s turn while it waits, the wait ends, and a later wait starts fresh', async () => {
  const { world, chatId, wait, client } = await chatWithAnsweringCodex();
  assert.equal(world.manager.chat(chatId)!.send('Ask Codex 1 and wait.'), true);
  world.clock.onSleep = async (count) => {
    if (count === 2) await world.manager.chat(chatId)!.stop();
  };
  assert.deepEqual(await wait(), { text: 'Stopped waiting for "Codex 1": this chat\'s turn ended.', isError: true });
  assert.deepEqual(world.clock.sleeps, [500, 500]);

  world.clock.onSleep = async () => undefined;
  const again = await wait({ tab: 'Codex 1', seconds: 1 });
  assert.equal(again.isError, false);
  assert.equal(again.text.split('\n')[0], '"Codex 1" is still answering after 1 seconds; call wait_for_session again or read_session.');
  await client.close();
});

test('a chat started without access to other tabs passes none to its query', () => {
  const { query } = chatHarness();
  assert.equal(query.request.sessions, undefined);
});

test('a tab that stopped working because it shows the owner a card is reported as waiting for the owner, not as finished', () => {
  const card = { kind: 'permission', id: 'p1', tool: 'Bash', resolution: null } as unknown as ChatItem;
  const answered = { kind: 'permission', id: 'p0', tool: 'Bash', resolution: 'allowed' } as unknown as ChatItem;
  const question = { kind: 'question', id: 'q1', questions: [{ question: 'Which file?' }], resolution: null } as unknown as ChatItem;
  const waitingLine = '"Chat 2" is waiting for the owner to answer a card; its turn is not over.';
  assert.equal(sessionWaitResult({ ok: true, tab: 'Chat 2', end: 'finished', items: [card] }, 120).text.split('\n')[0], waitingLine);
  assert.equal(sessionWaitResult({ ok: true, tab: 'Chat 2', end: 'not_answering', items: [question] }, 120).text.split('\n')[0], waitingLine);
  assert.equal(sessionWaitResult({ ok: true, tab: 'Chat 2', end: 'finished', items: [answered] }, 120).text.split('\n')[0], '"Chat 2" finished its turn.');
  assert.equal(sessionWaitResult({ ok: true, tab: 'Chat 2', end: 'finished', items: [card] }, 120).isError, false);
  const message = { kind: 'message', id: 'm1', author: 'Codex', text: 'Done.' } as unknown as ChatItem;
  assert.equal(sessionWaitResult({ ok: true, tab: 'Chat 2', end: 'finished', items: [message] }, 120).text.split('\n')[0], '"Chat 2" finished its turn.');
});
