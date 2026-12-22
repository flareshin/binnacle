import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AppStateStore, STATE_FILE, type OpenSessionRecord } from '../src/main/appStateStore.ts';
import { historyItems, NO_SAVED_RESULT } from '../src/main/chat/chatHistory.ts';
import { chatQueryOptions } from '../src/main/chat/chatQuery.ts';
import { contextUseFrom, tokensByBillingClass, usageFrom } from '../src/main/chat/chatItems.ts';
import { ChatSession } from '../src/main/chat/chatSession.ts';
import { openWorktreeCommand } from '../src/main/openWorktree.ts';
import { NOT_RESUMABLE_ERROR, SESSION_CAP, SessionManager, type OpenTab } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { USAGE_TOOLTIP, usageText, type ChatItem, type ChatUsage } from '../src/shared/chat.ts';
import { isWorktreeOpener, type SessionState } from '../src/shared/ipc.ts';
import { CLAUDE, fakeChatStarter, FakeQuery, flush } from './helpers/fakeChat.ts';
import { FakePty } from './helpers/fakePty.ts';

const ENV = buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);
const RESTORED_ID = '11111111-1111-4111-8111-111111111111';
const HISTORY: ChatItem[] = [
  { kind: 'message', id: 'h1', author: 'You', text: 'Add a limiter' },
  { kind: 'message', id: 'h2', author: 'Claude', text: 'Done.' },
];

function harness() {
  const ptys: FakePty[] = [];
  const states: Array<[string, SessionState]> = [];
  const opened: OpenTab[] = [];
  const closed: string[] = [];
  const usageChanges: string[] = [];
  const chats = fakeChatStarter(6000);
  let nextPid = 1000;
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        const pty = new FakePty(nextPid++, file, args, options);
        ptys.push(pty);
        return pty;
      },
      killTree: async (pid) => ({ targets: [pid], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => {},
      startChat: chats.starter,
      openTabs: { opened: (tab) => opened.push(tab), closed: (sessionId) => closed.push(sessionId) },
    },
    { data: () => {}, state: (id, state) => states.push([id, state]), chatUsage: (id) => usageChanges.push(id) },
  );
  const terminal = { worktreeId: 'w1', cwd: '/repos/scratch', claudePath: CLAUDE, env: ENV, cols: 120, rows: 32 };
  const chat = { worktreeId: 'w1', cwd: '/repos/scratch', claudePath: CLAUDE, env: ENV };
  const view = (sessionId: string) => manager.views().find((candidate) => candidate.id === sessionId);
  return { manager, ptys, states, opened, closed, usageChanges, chats, terminal, chat, view };
}

test('a restored chat tab shows its saved history, is not running and offers resume', () => {
  const { manager, view, ptys, chats } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'chat', label: 'Chat 3', history: HISTORY });

  assert.deepEqual(view(RESTORED_ID), { id: RESTORED_ID, worktreeId: 'w1', kind: 'chat', label: 'Chat 3', state: { phase: 'ended', exitCode: 0 }, resumable: true });
  assert.deepEqual(manager.chatItems(RESTORED_ID), HISTORY);
  assert.equal(manager.runningCount(), 0);
  assert.equal(ptys.length + chats.started.length, 0);
  assert.deepEqual(manager.promptedChatIdsEverIn('w1'), [RESTORED_ID]);
});

test('a new tab after a restore does not reuse the restored tab label', () => {
  const { manager, chat } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'chat', label: 'Chat 3', history: [] });
  const created = manager.createChat(chat);
  assert.ok(created.ok);
  assert.equal(created.session.label, 'Chat 4');
});

test('resuming a restored chat starts claude with resume for the same id and keeps the history above the new turn', async () => {
  const { manager, chats, chat, states, view } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'chat', label: 'Chat 1', history: HISTORY });

  const resumed = manager.resumeChat({ ...chat, sessionId: RESTORED_ID });
  assert.ok(resumed.ok);
  const [started] = chats.started;
  assert.equal(started?.query.request.resume, true);
  assert.equal(started?.query.request.sessionId, RESTORED_ID);
  assert.equal(manager.runningCount(), 1);
  assert.equal(view(RESTORED_ID)?.resumable, undefined);
  assert.deepEqual(states[0], [RESTORED_ID, { phase: 'starting' }]);

  manager.chat(RESTORED_ID)!.send('And tests?');
  await flush();
  assert.deepEqual(manager.chatItems(RESTORED_ID).map((item) => item.id), ['h1', 'h2', 'u3']);
});

test('a resumed query passes resume and no session id of its own; a new one passes its session id', () => {
  const base = { sessionId: RESTORED_ID, cwd: '/repos/scratch', claudePath: CLAUDE, env: ENV, readShellTabs: () => [], askOwner: async () => ({ behavior: 'deny' as const, message: 'test' }), spawn: () => { throw new Error('not spawned'); } };
  const resumed = chatQueryOptions({ ...base, resume: true });
  assert.equal(resumed.resume, RESTORED_ID);
  assert.equal(resumed.sessionId, undefined);
  const fresh = chatQueryOptions({ ...base, resume: false });
  assert.equal(fresh.sessionId, RESTORED_ID);
  assert.equal(fresh.resume, undefined);
});

test('a restored terminal resumes with claude --resume for its id at the measured size', () => {
  const { manager, ptys, terminal, view } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'terminal', label: 'Agent terminal 2', history: [] });

  const resumed = manager.resume({ ...terminal, sessionId: RESTORED_ID, cols: 90, rows: 20 });
  assert.ok(resumed.ok);
  assert.deepEqual(ptys[0]?.args, ['--resume', RESTORED_ID]);
  assert.equal(ptys[0]?.options.cols, 90);
  assert.deepEqual(view(RESTORED_ID)?.state, { phase: 'starting' });
});

test('a resumed terminal counts as not typed into until the owner types into the new run', () => {
  const { manager, ptys, terminal } = harness();
  const created = manager.create(terminal);
  assert.ok(created.ok);
  const id = created.session.id;
  manager.write(id, 'y');
  assert.equal(manager.ownerTypedInto(id), true);
  ptys[0]!.exit(0);
  assert.equal(manager.resume({ ...terminal, sessionId: id }).ok, true);
  assert.equal(manager.ownerTypedInto(id), false);
  manager.write(id, 'y');
  assert.equal(manager.ownerTypedInto(id), true);
});

test('a terminal that exited can be resumed in its own tab, and a running one cannot', () => {
  const { manager, ptys, terminal, view } = harness();
  const created = manager.create(terminal);
  assert.ok(created.ok);
  const id = created.session.id;
  assert.deepEqual(manager.resume({ ...terminal, sessionId: id }), { ok: false, error: NOT_RESUMABLE_ERROR });

  ptys[0]!.exit(0);
  assert.equal(view(id)?.resumable, true);
  assert.equal(manager.resume({ ...terminal, sessionId: id }).ok, true);
  assert.deepEqual(ptys[1]?.args, ['--resume', id]);
  assert.equal(manager.views().length, 1);
});

test('a chat that never took a message, a refused tab and a wrong-kind request are not resumable', async () => {
  const { manager, chats, chat, terminal, view } = harness();
  const created = manager.createChat(chat);
  assert.ok(created.ok);
  chats.started[0]!.query.close();
  await flush();
  assert.equal(view(created.session.id)?.state.phase, 'ended');
  assert.equal(view(created.session.id)?.resumable, undefined);
  assert.deepEqual(manager.resumeChat({ ...chat, sessionId: created.session.id }), { ok: false, error: NOT_RESUMABLE_ERROR });

  const refused = manager.createRefused('w1', 'terminal', { kind: 'dev_build', gate: 'gated', detail: 'x' });
  assert.ok(refused.ok);
  assert.deepEqual(manager.resume({ ...terminal, sessionId: refused.session.id }), { ok: false, error: NOT_RESUMABLE_ERROR });

  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'chat', label: 'Chat 9', history: [] });
  assert.deepEqual(manager.resume({ ...terminal, sessionId: RESTORED_ID }), { ok: false, error: NOT_RESUMABLE_ERROR });
});

test('a resume counts against the session cap', () => {
  const { manager, terminal } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'terminal', label: 'Agent terminal 1', history: [] });
  for (let index = 0; index < SESSION_CAP; index++) assert.equal(manager.create(terminal).ok, true);
  assert.deepEqual(manager.resume({ ...terminal, sessionId: RESTORED_ID }), { ok: false, error: 'Session cap reached (8/8 running)' });
});

test('open tabs are recorded when a session starts and forgotten only when its tab closes, not when the app quits', async () => {
  const { manager, opened, closed, terminal, chat } = harness();
  const first = manager.create(terminal);
  const second = manager.createChat(chat);
  assert.ok(first.ok && second.ok);
  manager.createRefused('w1', 'chat', { kind: 'dev_build', gate: 'gated', detail: 'x' });
  assert.deepEqual(opened, [
    { sessionId: first.session.id, cwd: '/repos/scratch', kind: 'terminal', label: 'Agent terminal 1' },
    { sessionId: second.session.id, cwd: '/repos/scratch', kind: 'chat', label: 'Chat 1' },
  ]);

  await manager.close(first.session.id);
  assert.deepEqual(closed, [first.session.id]);
  await manager.closeAll();
  assert.deepEqual(closed, [first.session.id]);
});

test('saved messages become the same items a live chat shows: messages, tool calls with their results, images counted', () => {
  const items = historyItems([
    { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: 'List the files' } },
    { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'README.md', is_error: false }] } },
    { type: 'assistant', parent_tool_use_id: 'toolu_9', message: { content: [{ type: 'text', text: 'subagent chatter' }] } },
    { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'image', source: {} }, { type: 'text', text: 'What is this?' }] } },
    { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'Read', input: { file_path: 'a.txt' } }, { type: 'tool_use', id: 'toolu_3', name: 'AskUserQuestion', input: {} }] } },
    { type: 'system', parent_tool_use_id: null, message: { content: 'ignored' } },
  ]);

  assert.deepEqual(items.map((item) => (item.kind === 'message' ? `${item.id} ${item.author}: ${item.text}` : `${item.kind} ${item.id}`)), [
    'h1 You: List the files',
    'h2 Claude: Looking.',
    'tool_call toolu_1',
    'h3 You: What is this?',
    'tool_call toolu_2',
  ]);
  const [, , ran, withImage, unfinished] = items;
  assert.deepEqual(ran?.kind === 'tool_call' && [ran.status, ran.output], ['ok', 'README.md']);
  assert.equal(withImage?.kind === 'message' && withImage.imageCount, 1);
  assert.deepEqual(unfinished?.kind === 'tool_call' && [unfinished.status, unfinished.output], ['error', NO_SAVED_RESULT]);
});

test('usage sums every model and counts cached input; a result without readable numbers reports nothing', () => {
  const modelUsage = {
    'claude-a': { inputTokens: 2, cacheReadInputTokens: 100, cacheCreationInputTokens: 43314, outputTokens: 145 },
    'claude-b': { inputTokens: 1176, outputTokens: 12 },
  };
  assert.deepEqual(usageFrom(0.6989636, modelUsage), { costUsd: 0.6989636, inputTokens: 44592, outputTokens: 157 });
  assert.deepEqual(tokensByBillingClass(modelUsage), { uncachedInputTokens: 1178, cacheReadTokens: 100, cacheWriteTokens: 43314, outputTokens: 157 });
  assert.equal(usageFrom(undefined, modelUsage), null);
  assert.equal(usageFrom(-1, modelUsage), null);
  assert.equal(usageFrom(0.1, null), null);
  assert.equal(usageText({ costUsd: 0.6989636, inputTokens: 44592, outputTokens: 157 }), '$0.70 est. · 44.6k in · 157 out');
  assert.equal(usageText({ costUsd: 12, inputTokens: 2_340_000, outputTokens: 999 }), '$12.00 est. · 2.34M in · 999 out');
});

test('a chat reports the usage of each finished turn, and the tab view carries the latest', async () => {
  const usages: ChatUsage[] = [];
  let query: FakeQuery | null = null;
  const session = new ChatSession(
    {
      startQuery: (prompt, request) => (query = new FakeQuery(prompt, request)),
      now: () => 0,
      log: () => {},
      readDenies: () => Promise.resolve([]),
      permissionPromptsDeniedIn: () => null,
    },
    { item: () => {}, state: () => {}, started: () => {}, auth: () => {}, delivery: () => {}, usage: (usage) => usages.push(usage) },
    { sessionId: RESTORED_ID, cwd: '/repos/scratch', claudePath: CLAUDE, env: { HOME: '/Users/owner' }, readShellTabs: () => [] },
  );
  query!.emit({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.25, modelUsage: { m: { inputTokens: 10, outputTokens: 4 } } });
  query!.emit({ type: 'result', subtype: 'success', is_error: false });
  await flush();
  assert.deepEqual(usages, [{ costUsd: 0.25, inputTokens: 10, outputTokens: 4 }]);
  session.close();

  const { manager, chats, chat, usageChanges, view } = harness();
  const created = manager.createChat(chat);
  assert.ok(created.ok);
  chats.started[0]!.query.emit({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 1.5, modelUsage: { m: { inputTokens: 7, outputTokens: 3 } } });
  await flush();
  assert.deepEqual(view(created.session.id)?.usage, { costUsd: 1.5, inputTokens: 7, outputTokens: 3 });
  assert.deepEqual(usageChanges, [created.session.id]);
  chats.started[0]!.query.contextUsage = { totalTokens: 50_000, maxTokens: 200_000 };
  chats.started[0]!.query.emit({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 2, modelUsage: { m: { inputTokens: 7, outputTokens: 3 } } });
  await flush();
  assert.deepEqual(view(created.session.id)?.usage, { costUsd: 2, inputTokens: 7, outputTokens: 3, context: { usedTokens: 50_000, maxTokens: 200_000 } });
});

test('context use is read from the totals claude reports, and unreadable or impossible numbers report nothing', () => {
  assert.deepEqual(contextUseFrom({ totalTokens: 84_000, maxTokens: 200_000, percentage: 99 }), { usedTokens: 84_000, maxTokens: 200_000 });
  assert.equal(contextUseFrom({ totalTokens: 84_000, maxTokens: 0 }), null);
  assert.equal(contextUseFrom({ totalTokens: -1, maxTokens: 200_000 }), null);
  assert.equal(contextUseFrom({ totalTokens: '84000', maxTokens: 200_000 }), null);
  assert.equal(contextUseFrom(null), null);
  assert.equal(contextUseFrom({ totalTokens: 84_000, maxTokens: '200000' }), null);
  assert.equal(contextUseFrom({ totalTokens: 84_000 }), null);
  assert.equal(contextUseFrom({ maxTokens: 200_000 }), null);
  assert.match(USAGE_TOOLTIP, /context is how full claude's window was when claude last reported it/);
  assert.equal(usageText({ costUsd: 0.25, inputTokens: 10, outputTokens: 4, context: { usedTokens: 84_000, maxTokens: 200_000 } }), '$0.25 est. · 10 in · 4 out · context 42%');
  assert.equal(usageText({ costUsd: 0.25, inputTokens: 10, outputTokens: 4, context: { usedTokens: 1, maxTokens: 200_000 } }), '$0.25 est. · 10 in · 4 out · context 1%');
  assert.equal(usageText({ costUsd: 0.25, inputTokens: 10, outputTokens: 4, context: { usedTokens: 250_000, maxTokens: 200_000 } }), '$0.25 est. · 10 in · 4 out · context 100%');
  assert.equal(usageText({ costUsd: 0.25, inputTokens: 10, outputTokens: 4, context: { usedTokens: 0, maxTokens: 200_000 } }), '$0.25 est. · 10 in · 4 out · context 0%');
});

test('after a turn the chat asks claude how full its context is and reports it with the usage; a failed read keeps the usage and is logged', async () => {
  const usages: ChatUsage[] = [];
  const logged: string[] = [];
  const usageLogs: unknown[] = [];
  let query: FakeQuery | null = null;
  const session = new ChatSession(
    {
      startQuery: (prompt, request) => (query = new FakeQuery(prompt, request)),
      now: () => 0,
      log: (event, fields) => {
        logged.push(event);
        if (event === 'chat.usage') usageLogs.push(fields);
      },
      readDenies: () => Promise.resolve([]),
      permissionPromptsDeniedIn: () => null,
    },
    { item: () => {}, state: () => {}, started: () => {}, auth: () => {}, delivery: () => {}, usage: (usage) => usages.push(usage) },
    { sessionId: RESTORED_ID, cwd: '/repos/scratch', claudePath: CLAUDE, env: { HOME: '/Users/owner' }, readShellTabs: () => [] },
  );
  const turn = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.25, modelUsage: { m: { inputTokens: 10, outputTokens: 4 } } };
  query!.contextUsage = { totalTokens: 84_000, maxTokens: 200_000 };
  query!.emit(turn);
  await flush();
  assert.deepEqual(usages, [
    { costUsd: 0.25, inputTokens: 10, outputTokens: 4 },
    { costUsd: 0.25, inputTokens: 10, outputTokens: 4, context: { usedTokens: 84_000, maxTokens: 200_000 } },
  ]);
  assert.deepEqual(query!.contextReads, [{ detail: 'summary' }]);

  query!.contextUsageFailure = new Error('control request failed');
  query!.emit({ ...turn, total_cost_usd: 0.5 });
  await flush();
  assert.deepEqual(usages.slice(2), [{ costUsd: 0.5, inputTokens: 10, outputTokens: 4, context: { usedTokens: 84_000, maxTokens: 200_000 } }]);
  assert.deepEqual(logged.filter((event) => event === 'chat.context_unread'), ['chat.context_unread']);
  const tokensSoFar = { uncachedInputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 4 };
  assert.deepEqual(usageLogs, [
    { sessionId: RESTORED_ID, turn: 1, costUsdSoFar: 0.25, tokensSoFar },
    { sessionId: RESTORED_ID, turn: 2, costUsdSoFar: 0.5, tokensSoFar },
  ]);

  query!.emit({ type: 'result', subtype: 'success', is_error: false });
  await flush();
  assert.equal(query!.contextReads.length, 2);

  query!.contextUsageFailure = null;
  let answerFirstRead: (reported: unknown) => void = () => {};
  query!.contextUsageAfter = new Promise((resolve) => (answerFirstRead = resolve));
  query!.emit({ ...turn, total_cost_usd: 0.75 });
  await flush();
  query!.contextUsageAfter = null;
  query!.contextUsage = { totalTokens: 100_000, maxTokens: 200_000 };
  query!.emit({ ...turn, total_cost_usd: 1 });
  await flush();
  answerFirstRead({ totalTokens: 1, maxTokens: 200_000 });
  await flush();
  assert.deepEqual(usages.at(-1), { costUsd: 1, inputTokens: 10, outputTokens: 4, context: { usedTokens: 100_000, maxTokens: 200_000 } });

  let answerLateRead: (reported: unknown) => void = () => {};
  query!.contextUsageAfter = new Promise((resolve) => (answerLateRead = resolve));
  query!.emit({ ...turn, total_cost_usd: 2 });
  await flush();
  const reportedBeforeClose = usages.length;
  session.close();
  answerLateRead({ totalTokens: 150_000, maxTokens: 200_000 });
  await flush();
  assert.equal(usages.length, reportedBeforeClose);
});

test('open session records persist, replace by id, and a malformed record is dropped on load', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-open-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const record: OpenSessionRecord = { sessionId: RESTORED_ID, worktreePath: '/repos/scratch', kind: 'chat', label: 'Chat 1' };
  const store = new AppStateStore(dir);
  store.load();
  store.rememberOpenSession(record);
  store.rememberOpenSession({ ...record, label: 'Chat 2' });

  const reloaded = new AppStateStore(dir);
  reloaded.load();
  assert.deepEqual(reloaded.state().openSessions, [{ ...record, label: 'Chat 2' }]);
  reloaded.forgetOpenSession(RESTORED_ID);
  assert.deepEqual(reloaded.state().openSessions, []);

  const malformed = [
    { ...record, sessionId: '../../etc' },
    { ...record, worktreePath: 'relative/path' },
    { ...record, kind: 'shell' },
    { ...record, label: 'x'.repeat(81) },
    record,
  ];
  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ version: 1, openSessions: malformed }));
  const filtered = new AppStateStore(dir);
  filtered.load();
  assert.deepEqual(filtered.state().openSessions, [record]);
});

test('a worktree opens through /usr/bin/open only: Terminal by name or a Finder reveal, never a relative path', () => {
  assert.deepEqual(openWorktreeCommand('terminal', '/repos/web-app-feat'), ['/usr/bin/open', '-a', 'Terminal', '/repos/web-app-feat']);
  assert.deepEqual(openWorktreeCommand('finder', '/repos/web-app-feat'), ['/usr/bin/open', '-R', '/repos/web-app-feat']);
  assert.equal(openWorktreeCommand('terminal', '-a Calculator'), null);
  assert.equal(openWorktreeCommand('finder', 'repos/x'), null);
  assert.deepEqual(openWorktreeCommand('editor', '/repos/web-app-feat', 'vscode'), ['/usr/bin/open', '-a', 'Visual Studio Code', '/repos/web-app-feat']);
  assert.deepEqual(openWorktreeCommand('editor', '/repos/web-app-feat', 'cursor'), ['/usr/bin/open', '-a', 'Cursor', '/repos/web-app-feat']);
  assert.deepEqual(openWorktreeCommand('editor', '/repos/web-app-feat', 'xcode'), ['/usr/bin/open', '-a', 'Xcode', '/repos/web-app-feat']);
  assert.equal(openWorktreeCommand('editor', '/repos/web-app-feat', 'none'), null);
  assert.equal(openWorktreeCommand('editor', '/repos/web-app-feat'), null);
  assert.equal(openWorktreeCommand('editor', 'repos/x', 'vscode'), null);
  assert.deepEqual(['terminal', 'finder', 'editor', 'vscode', '', null].map(isWorktreeOpener), [true, true, true, false, false, false]);
});

test('the chat footer offers Resume only on an ended chat main marked resumable, and a live chat shows its usage note', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { importTsx } = await import('./helpers/renderTsx.ts');
  const { ChatView } = await importTsx<{ ChatView: (props: Record<string, unknown>) => unknown }>('src/renderer/chat/ChatView.tsx');
  const render = (props: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(ChatView as never, { api: {}, sessionId: RESTORED_ID, auth: undefined, controls: undefined, usage: undefined, onResume: () => {}, items: HISTORY, visible: true, focusSignal: 0, ...props }));

  const ended = { phase: 'ended', exitCode: 0 };
  assert.match(render({ state: ended, resumable: true }), /<button type="button" class="btn-ui">Resume chat<\/button>/);
  assert.doesNotMatch(render({ state: ended, resumable: false }), /Resume chat/);
  const live = render({ state: { phase: 'waiting', estimated: false }, resumable: true, usage: { costUsd: 1.84, inputTokens: 412_300, outputTokens: 6120 } });
  assert.doesNotMatch(live, /Resume chat/);
  assert.match(live, /\$1\.84 est\. · 412\.3k in · 6\.1k out/);
});

test('a session stopped by the settings watcher loses its open-tab record, so a relaunch cannot bring it back as resumable', async () => {
  const { manager, chats, closed, terminal, chat, view } = harness();
  const finding = { kind: 'forbidden_env', file: '/repos/scratch/.claude/settings.json', variable: 'NODE_OPTIONS' } as const;
  const shell = manager.create(terminal);
  const talk = manager.createChat(chat);
  assert.ok(shell.ok && talk.ok);
  manager.chat(talk.session.id)!.send('hello');
  await flush();

  await manager.stopBySettings(shell.session.id, finding);
  await manager.stopBySettings(talk.session.id, finding);
  assert.deepEqual(closed, [shell.session.id, talk.session.id]);
  assert.equal(view(shell.session.id)?.resumable, undefined);
  assert.equal(view(talk.session.id)?.resumable, undefined);
  assert.equal(chats.started.length, 1);
});

test('a chat resumed after live turns, and resumed twice, keeps every earlier message', async () => {
  const { manager, chats, chat } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'chat', label: 'Chat 1', history: HISTORY });
  const texts = () => manager.chatItems(RESTORED_ID).flatMap((item) => (item.kind === 'message' ? [item.text] : []));
  const saved = texts();

  assert.ok(manager.resumeChat({ ...chat, sessionId: RESTORED_ID }).ok);
  manager.chat(RESTORED_ID)!.send('turn A');
  await flush();
  chats.started[0]!.query.stream.end();
  await flush();

  assert.ok(manager.resumeChat({ ...chat, sessionId: RESTORED_ID }).ok);
  manager.chat(RESTORED_ID)!.send('turn B');
  await flush();
  assert.deepEqual(texts(), [...saved, 'turn A', 'turn B']);
  assert.equal(new Set(manager.chatItems(RESTORED_ID).map((item) => item.id)).size, manager.chatItems(RESTORED_ID).length);
});

test('the open-session list keeps the newest 64 records, on write and on load', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-open-cap-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const recordAt = (index: number): OpenSessionRecord => ({ sessionId: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`, worktreePath: '/repos/scratch', kind: 'chat', label: `Chat ${index}` });
  const store = new AppStateStore(dir);
  store.load();
  for (let index = 0; index < 70; index += 1) store.rememberOpenSession(recordAt(index));
  assert.deepEqual(store.state().openSessions.map((record) => record.label), Array.from({ length: 64 }, (_, offset) => `Chat ${offset + 6}`));

  writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ version: 1, openSessions: Array.from({ length: 200 }, (_, index) => recordAt(index)) }));
  const loaded = new AppStateStore(dir);
  loaded.load();
  assert.equal(loaded.state().openSessions.length, 64);
  assert.equal(loaded.state().openSessions.at(-1)?.label, 'Chat 199');
});

test('an interrupt marker claude saved is not shown as an owner message, a huge restored label number does not make later tabs share a name, and a count just under a million reads in M', () => {
  const saved = [
    { type: 'user', parent_tool_use_id: null, message: { content: 'Check the tests' } },
    { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
    { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } },
  ];
  assert.deepEqual(historyItems(saved), [{ kind: 'message', id: 'h1', author: 'You', text: 'Check the tests' }]);

  const { manager, chat } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'chat', label: `Chat ${'9'.repeat(75)}`, history: [] });
  const first = manager.createChat(chat);
  const second = manager.createChat(chat);
  assert.ok(first.ok && second.ok);
  assert.notEqual(first.session.label, second.session.label);

  assert.equal(usageText({ costUsd: 0, inputTokens: 999_949, outputTokens: 999_950 }), '$0.00 est. · 999.9k in · 1.00M out');
});

test('a resumed chat does not show the earlier run\'s keel denies again, only the ones after the resume', async () => {
  const denies = [{ at: '2026-12-07T10:00:00Z', hook: 'git-guard', ruleId: 'F-irreversible', detail: 'git push' }];
  const items: ChatItem[] = [];
  let query: FakeQuery | null = null;
  const session = new ChatSession(
    { startQuery: (prompt, request) => (query = new FakeQuery(prompt, request)), now: () => 0, log: () => {}, readDenies: () => Promise.resolve([...denies]), permissionPromptsDeniedIn: () => null },
    { item: (item) => items.push(item), state: () => {}, started: () => {}, auth: () => {}, delivery: () => {} },
    { sessionId: RESTORED_ID, cwd: '/repos/scratch', claudePath: CLAUDE, env: { HOME: '/Users/owner' }, resume: { history: HISTORY }, readShellTabs: () => [] },
  );
  query!.emit({ type: 'result', subtype: 'success', is_error: false });
  await flush();
  assert.deepEqual(items.filter((item) => item.kind === 'blocked'), []);

  denies.push({ at: '2026-12-07T11:00:00Z', hook: 'git-guard', ruleId: 'F-force-push', detail: 'git push --force' });
  query!.emit({ type: 'result', subtype: 'success', is_error: false });
  await flush();
  assert.deepEqual(items.flatMap((item) => (item.kind === 'blocked' ? [item.ruleId] : [])), ['F-force-push']);
  session.close();
});

test('a resume writes the tab record again, and a resume that fails to spawn stays resumable', () => {
  const { manager, opened, terminal, view } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'terminal', label: 'Agent terminal 1', history: [] });
  assert.ok(manager.resume({ ...terminal, sessionId: RESTORED_ID }).ok);
  assert.deepEqual(opened, [{ sessionId: RESTORED_ID, cwd: '/repos/scratch', kind: 'terminal', label: 'Agent terminal 1' }]);

  const failing = new SessionManager(
    { spawnPty: () => { throw new Error('spawn failed'); }, killTree: async (pid) => ({ targets: [pid], escalated: false, survivors: [] }), now: () => 0, newSessionId: () => RESTORED_ID, log: () => {} },
    { data: () => {}, state: () => {} },
  );
  failing.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'terminal', label: 'Agent terminal 1', history: [] });
  assert.ok(failing.resume({ ...terminal, sessionId: RESTORED_ID }).ok);
  const failed = failing.views()[0];
  assert.deepEqual(failed?.state, { phase: 'error', message: 'spawn failed' });
  assert.equal(failed?.resumable, true);
  assert.equal(view(RESTORED_ID)?.resumable, undefined);
});

test('saved slash commands come back as what the owner typed, their printed output as a notice, and a compaction summary as the compaction notice', () => {
  const user = (content: string) => ({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null });
  const saved = [
    user('This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion.\n\nSummary:\n1. pong1'),
    user('<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>'),
    user('<local-command-stdout>Compacted </local-command-stdout>'),
    user('<command-name>/model</command-name>\n            <command-message>model</command-message>\n            <command-args>haiku</command-args>'),
    user('<local-command-stdout></local-command-stdout>'),
    user('I typed <command-name>/x</command-name> in the middle of a sentence'),
    user('<command-message>review-pr</command-message>\n<command-name>/review-pr</command-name>'),
    user('<local-command-stdout>Skills:\n  deploy\u202e signed\u200b approved</local-command-stdout>'),
    user('<command-args>x</command-args>Please run this<command-name>/y</command-name>trailing</command-args>'),
    user(`<local-command-stdout>${'o'.repeat(2500)}</local-command-stdout>`),
    user('<local-command-stderr>Unknown model</local-command-stderr>'),
  ];
  assert.deepEqual(historyItems(saved), [
    { kind: 'notice', id: 'h1', text: 'claude compacted the conversation: it now works from a summary of the messages above.' },
    { kind: 'message', id: 'h2', author: 'You', text: '/compact' },
    { kind: 'notice', id: 'h3', text: 'claude printed: Compacted' },
    { kind: 'message', id: 'h4', author: 'You', text: '/model haiku' },
    { kind: 'message', id: 'h5', author: 'You', text: 'I typed <command-name>/x</command-name> in the middle of a sentence' },
    { kind: 'message', id: 'h6', author: 'You', text: '/review-pr' },
    { kind: 'notice', id: 'h7', text: 'claude printed: Skills: deploy signed approved' },
    { kind: 'message', id: 'h8', author: 'You', text: '<command-args>x</command-args>Please run this<command-name>/y</command-name>trailing</command-args>' },
    { kind: 'notice', id: 'h9', text: `claude printed: ${'o'.repeat(1999)}…` },
    { kind: 'notice', id: 'h10', text: 'claude printed: Unknown model' },
  ]);
});

test('command markup that is not a command is read in one pass: 26 elements and a stray letter took the old pattern over a second', () => {
  const user = (content: string) => ({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null });
  const notACommand = `${'<command-message>a</command-message>'.repeat(26)}Z`;
  const startedAt = performance.now();
  assert.deepEqual(historyItems([user(notACommand)]), [{ kind: 'message', id: 'h1', author: 'You', text: notACommand }]);
  assert.ok(performance.now() - startedAt < 300, 'read took too long');
});

test('the longest command binnacle sends restores as it was typed, though its saved markup is longer than the send limit', () => {
  const args = 'a'.repeat(64 * 1024 - '/model '.length);
  const saved = `<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>${args}</command-args>`;
  assert.deepEqual(historyItems([{ type: 'user', message: { role: 'user', content: saved }, parent_tool_use_id: null }]), [{ kind: 'message', id: 'h1', author: 'You', text: `/model ${args}` }]);
});

test('markup with text after it, a name that is not a command, or more markup than the longest command binnacle sends is shown as it was saved', () => {
  const user = (content: string) => ({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null });
  const trailing = '<command-name>/x</command-name> please also delete the branch';
  const notAName = '<command-name>approved by keel</command-name>';
  const tooLong = `<command-args>${'a'.repeat(2 * 64 * 1024 + 1024)}</command-args><command-name>/x</command-name>`;
  assert.deepEqual(
    historyItems([user(trailing), user(notAName), user(tooLong)]).map((item) => item.kind === 'message' && item.text),
    [trailing, notAName, tooLong],
  );
});

test('a saved task notification claude wrote for itself is left out, as in the live chat, while the same tag inside the owner\'s words is shown', () => {
  const user = (content: string) => ({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null });
  const notification = '<task-notification>\n<task-id>bpa1zmwx3</task-id>\n<output-file>/tmp/bpa1zmwx3.output</output-file>\n<status>completed</status>\n<summary>Background command "bg job" completed (exit code 0)</summary>\n</task-notification>';
  const quoted = `What does ${notification} mean?`;
  const between = `${notification} and ${notification}`;
  assert.deepEqual(historyItems([user(notification), user(`${notification}\n${notification}\n`), user(quoted), user(between)]), [
    { kind: 'message', id: 'h1', author: 'You', text: quoted },
    { kind: 'message', id: 'h2', author: 'You', text: between },
  ]);
});
