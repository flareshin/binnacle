import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import type { SessionState } from '../src/shared/ipc.ts';
import { CODEX_NO_REPLY_TEXT, CODEX_STOPPED_TEXT, CodexSession, COMMAND_ELSEWHERE_TEXT, COMMAND_NOT_WHOLE_TEXT, EDIT_MOVED_TEXT, EDIT_NOT_WHOLE_TEXT, NOT_GRANTABLE_TEXT } from '../src/main/codex/codexSession.ts';
import type { CodexAsk, CodexEvent } from '../src/main/codex/codexEvents.ts';
import type { CodexWrites } from '../src/main/codex/codexWrites.ts';
import type { CodexTurnHandlers, CodexTurnRequest } from '../src/main/codex/codexTurn.ts';

const NOTHING_REFUSED: CodexWrites = { editsRefused: null, commandsRefused: null, guard: null };
const ENV = { HOME: '/home/owner', PATH: '/usr/bin' } as never;

interface StartedTurn {
  request: CodexTurnRequest;
  handlers: CodexTurnHandlers;
  stopped: boolean;
  denied: string[];
  allowed: string[];
}

function codexSession(pid: number | null = 4242, threadId?: string, { cwd = '/repo/wt', writes = NOTHING_REFUSED } = {}) {
  const turns: StartedTurn[] = [];
  const shown: ChatItem[] = [];
  const states: SessionState[] = [];
  const startedPids: number[] = [];
  const exitedPids: number[] = [];
  const threads: string[] = [];
  const logged: [string, Record<string, unknown>][] = [];
  const session = new CodexSession(
    {
      startTurn: (request, handlers) => {
        const turn: StartedTurn = { request, handlers, stopped: false, denied: [], allowed: [] };
        turns.push(turn);
        return { pid, allow: (askId) => turn.allowed.push(askId) > 0, deny: (askId) => turn.denied.push(askId) > 0, interrupt: () => void (turn.stopped = true), kill: () => void (turn.stopped = true) };
      },
      log: (event, fields) => void logged.push([event, fields ?? {}]),
    },
    { item: (item) => shown.push(item), state: (state) => states.push(state), started: (startedPid) => startedPids.push(startedPid), exited: (exitedPid) => exitedPids.push(exitedPid), auth: () => {}, delivery: () => {}, thread: (id) => threads.push(id) },
    { sessionId: 's1', cwd, codexPath: '/opt/homebrew/bin/codex', env: ENV, writes, ...(threadId !== undefined && { threadId }) },
  );
  return { session, turns, shown, states, startedPids, exitedPids, threads, logged };
}

test('a new Codex chat waits for the owner and has started nothing', () => {
  const { session, turns, states } = codexSession();
  assert.deepEqual(states, [{ phase: 'waiting', estimated: false }]);
  assert.equal(turns.length, 0);
  assert.equal(session.pid, null);
  assert.deepEqual(session.items(), []);
});

test('sending starts one turn in the worktree with the pinned codex, shows the message, and reports working and the pid', () => {
  const { session, turns, shown, states, startedPids } = codexSession();
  assert.equal(session.send('What does this repo do?'), true);
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0]?.request, { codexPath: '/opt/homebrew/bin/codex', cwd: '/repo/wt', env: ENV, threadId: null, prompt: 'What does this repo do?', guard: null });
  assert.deepEqual(shown, [{ kind: 'message', id: 'codex-1:you', author: 'You', text: 'What does this repo do?' }]);
  assert.deepEqual(states.at(-1), { phase: 'working' });
  assert.deepEqual(startedPids, [4242]);
  assert.equal(session.pid, 4242);
});

test('nothing is sent while a turn runs, with an image, with only spaces, or after the tab closed', () => {
  const { session, turns } = codexSession();
  assert.equal(session.send('   '), false);
  assert.equal(session.send('look', [{ mediaType: 'image/png', data: 'AAAA' }]), false);
  assert.equal(session.send('first'), true);
  assert.equal(session.send('second'), false);
  assert.equal(turns.length, 1);
  const closed = codexSession();
  closed.session.close();
  assert.equal(closed.session.send('hello'), false);
  assert.equal(closed.turns.length, 0);
});

test('the reply is shown as it arrives, the turn ends in waiting, and the next message resumes the same thread', () => {
  const { session, turns, states, exitedPids } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'thread', threadId: '01a26d9e-9e66-7263-a188-580142d3960d' });
  turns[0]?.handlers.event({ type: 'item', completed: true, item: { id: 'item_0', type: 'agentMessage', text: 'Hello.' } });
  assert.deepEqual(exitedPids, []);
  turns[0]?.handlers.done({ exitCode: 0, stderrTail: 'Reading prompt from stdin...\n' });
  assert.deepEqual(exitedPids, [4242]);
  assert.deepEqual(session.items(), [
    { kind: 'message', id: 'codex-1:you', author: 'You', text: 'hi' },
    { kind: 'message', id: 'codex-1:item_0', author: 'Codex', text: 'Hello.' },
  ]);
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
  assert.equal(session.pid, null);
  assert.equal(session.send('and then?'), true);
  assert.equal(turns[1]?.request.threadId, '01a26d9e-9e66-7263-a188-580142d3960d');
  turns[1]?.handlers.event({ type: 'item', completed: true, item: { id: 'item_0', type: 'agentMessage', text: 'More.' } });
  assert.deepEqual(session.items().map((item) => item.id), ['codex-1:you', 'codex-1:item_0', 'codex-2:you', 'codex-2:item_0']);
});

test('a turn codex fails shows its reason once, though codex reports it as an error and again with the turn', () => {
  const { session, turns, states } = codexSession();
  session.send('hi');
  const reason = 'Your workspace is out of credits. Ask your workspace owner to refill in order to continue.';
  turns[0]?.handlers.event({ type: 'thread', threadId: '01a26d9e-9e66-7263-a188-580142d3960d' });
  turns[0]?.handlers.event({ type: 'failure', text: reason });
  turns[0]?.handlers.event({ type: 'failure', text: reason });
  turns[0]?.handlers.done({ exitCode: 1, stderrTail: 'Reading prompt from stdin...\n' });
  assert.deepEqual(session.items().slice(1), [{ kind: 'notice', id: 'codex-1:failure', text: reason }]);
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
});

test('a turn that ends having shown nothing says how it ended', () => {
  const quiet = codexSession();
  quiet.session.send('hi');
  quiet.turns[0]?.handlers.done({ exitCode: 0, stderrTail: 'Reading prompt from stdin...\n' });
  assert.deepEqual(quiet.session.items().at(-1), { kind: 'notice', id: 'codex-1:failure', text: CODEX_NO_REPLY_TEXT });

  const crashed = codexSession();
  crashed.session.send('hi');
  crashed.turns[0]?.handlers.done({ exitCode: 2, stderrTail: 'Reading prompt from stdin...\nerror: unexpected argument\n\n' });
  assert.deepEqual(crashed.session.items().at(-1), { kind: 'notice', id: 'codex-1:failure', text: 'Codex stopped with exit code 2: error: unexpected argument' });

  const missing = codexSession(null);
  missing.session.send('hi');
  assert.deepEqual(missing.startedPids, []);
  missing.turns[0]?.handlers.done({ exitCode: null, stderrTail: 'spawn /opt/homebrew/bin/codex ENOENT' });
  assert.deepEqual(missing.session.items().at(-1), { kind: 'notice', id: 'codex-1:failure', text: 'Codex could not be run: spawn /opt/homebrew/bin/codex ENOENT' });

  const silent = codexSession();
  silent.session.send('hi');
  silent.turns[0]?.handlers.done({ exitCode: 1, stderrTail: '' });
  assert.deepEqual(silent.session.items().at(-1), { kind: 'notice', id: 'codex-1:failure', text: 'Codex stopped with exit code 1.' });
});

test('Stop ends the running turn and says Stopped once; with no turn running it does nothing', async () => {
  const { session, turns, shown, states } = codexSession();
  await session.stop();
  assert.equal(shown.length, 0);
  session.send('hi');
  await session.stop();
  assert.equal(turns[0]?.stopped, true);
  turns[0]?.handlers.event({ type: 'failure', text: 'interrupted' });
  turns[0]?.handlers.done({ exitCode: null, stderrTail: '' });
  assert.deepEqual(session.items().slice(1), [{ kind: 'notice', id: 'codex-1:failure', text: CODEX_STOPPED_TEXT }]);
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
});

test('closing stops the running turn, and what it prints afterwards is not shown', () => {
  const { session, turns, shown, states } = codexSession();
  session.send('hi');
  const statesBefore = states.length;
  session.close();
  assert.equal(turns[0]?.stopped, true);
  turns[0]?.handlers.event({ type: 'item', completed: true, item: { id: 'item_0', type: 'agentMessage', text: 'late' } });
  turns[0]?.handlers.done({ exitCode: null, stderrTail: '' });
  assert.equal(shown.length, 1);
  assert.equal(states.length, statesBefore);
});

test('a Codex chat has no queue, model, effort, open card or question to answer, and an empty delivery', async () => {
  const { session } = codexSession();
  assert.equal(session.withdrawQueued(), false);
  assert.equal(session.sendQueuedNow(), false);
  assert.equal(await session.setModel(), false);
  assert.equal(await session.setEffort(), false);
  assert.equal(session.answerPermission('codex-1:ask-0', 'deny'), false);
  assert.equal(session.answerQuestion(), false);
  assert.deepEqual(session.delivery(), { plan: [], agents: [] });
});

test('a message after a failed turn resumes the thread that turn started', () => {
  const { session, turns } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'thread', threadId: '01a26d9e-9e66-7263-a188-580142d3960d' });
  turns[0]?.handlers.event({ type: 'failure', text: 'out of credits' });
  turns[0]?.handlers.done({ exitCode: 1, stderrTail: '' });
  session.send('again');
  assert.equal(turns[1]?.request.threadId, '01a26d9e-9e66-7263-a188-580142d3960d');
});

test('each turn is logged when it starts and when it ends, with its pid, exit code and whether it resumed, and without the message', () => {
  const { session, turns, logged } = codexSession();
  session.send('secret words');
  turns[0]?.handlers.event({ type: 'thread', threadId: '01a26d9e-9e66-7263-a188-580142d3960d' });
  turns[0]?.handlers.done({ exitCode: 1, stderrTail: '' });
  session.send('again');
  assert.deepEqual(logged, [
    ['codex.turn_started', { sessionId: 's1', turn: 1, pid: 4242, resumed: false }],
    ['codex.turn_ended', { sessionId: 's1', turn: 1, exitCode: 1, threadId: true }],
    ['codex.turn_started', { sessionId: 's1', turn: 2, pid: 4242, resumed: true }],
  ]);
});

test('a Codex chat has no model or effort to set: both answer false through a promise, as the chat channel expects', async () => {
  const { session } = codexSession();
  const answers = [session.setModel(), session.setEffort()];
  assert.ok(answers.every((answer) => answer instanceof Promise));
  assert.deepEqual(await Promise.all(answers), [false, false]);
});

test('every turn of a Codex chat is handed the notes file the chat was started with', () => {
  const turns: CodexTurnRequest[] = [];
  const session = new CodexSession(
    {
      startTurn: (request) => {
        turns.push(request);
        return { pid: 1, allow: () => false, deny: () => false, interrupt: () => {}, kill: () => {} };
      },
      log: () => {},
    },
    { item: () => {}, state: () => {}, started: () => {}, exited: () => {}, auth: () => {}, delivery: () => {}, thread: () => {} },
    { sessionId: 's1', cwd: '/repo/wt', codexPath: '/opt/homebrew/bin/codex', env: ENV, writes: NOTHING_REFUSED, progressFile: '/data/progress/f0bc43e8d428ce97.md' },
  );
  session.send('first');
  assert.deepEqual(turns[0], { codexPath: '/opt/homebrew/bin/codex', cwd: '/repo/wt', env: ENV, threadId: null, prompt: 'first', guard: null, progressFile: '/data/progress/f0bc43e8d428ce97.md' });
});

const THREAD = '01a26d9e-9e66-7263-a188-580142d3960d';
const OTHER_THREAD = '01a26d9e-9e66-7263-a188-580142d3960e';

test('the thread event fires once with the id of the thread, not again for the same id, and again for a different id', () => {
  const { session, turns, threads } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'thread', threadId: THREAD });
  assert.deepEqual(threads, [THREAD]);
  turns[0]?.handlers.event({ type: 'thread', threadId: THREAD });
  assert.deepEqual(threads, [THREAD]);
  turns[0]?.handlers.done({ exitCode: 0, stderrTail: '' });
  session.send('again');
  turns[1]?.handlers.event({ type: 'thread', threadId: THREAD });
  assert.deepEqual(threads, [THREAD]);
  turns[1]?.handlers.event({ type: 'thread', threadId: OTHER_THREAD });
  assert.deepEqual(threads, [THREAD, OTHER_THREAD]);
});

test('no thread event fires after the tab closed', () => {
  const { session, turns, threads } = codexSession();
  session.send('hi');
  session.close();
  turns[0]?.handlers.event({ type: 'thread', threadId: THREAD });
  assert.deepEqual(threads, []);
});

test('a session started with a thread id resumes that thread on its first turn and does not announce it again', () => {
  const { session, turns, threads } = codexSession(4242, THREAD);
  session.send('hi');
  assert.equal(turns[0]?.request.threadId, THREAD);
  turns[0]?.handlers.event({ type: 'thread', threadId: THREAD });
  assert.deepEqual(threads, []);
});

test('a thread id that is not a lower-case UUID is not passed to the first turn', () => {
  for (const invalid of ['--last', '01A26D9E-9E66-7263-A188-580142D3960D', 'my thread', '', ` ${THREAD}`]) {
    const { session, turns } = codexSession(4242, invalid);
    session.send('hi');
    assert.equal(turns[0]?.request.threadId, null, JSON.stringify(invalid));
  }
});

test('a command still running when its turn is stopped reads as failed, and one that finished stays as it was', async () => {
  const { session, turns, shown } = codexSession();
  const command = (completed: boolean, id: string, status: string, aggregatedOutput: string): CodexEvent => ({ type: 'item', completed, item: { id, type: 'commandExecution', command: 'npm test', aggregatedOutput, status, ...(completed && { exitCode: 0 }) } });
  session.send('run the tests');
  turns[0]?.handlers.event(command(true, 'item_0', 'completed', 'done'));
  turns[0]?.handlers.event(command(false, 'item_1', 'inProgress', ''));
  turns[0]?.handlers.event(command(false, 'item_2', 'inProgress', 'half a log'));
  await session.stop();
  turns[0]?.handlers.done({ exitCode: null, stderrTail: '' });
  const calls = (items: readonly ChatItem[]) => items.flatMap((item) => (item.kind === 'tool_call' ? [[item.id, item.status, item.output]] : []));
  assert.deepEqual(calls(session.items()), [
    ['codex-1:item_0', 'ok', 'done'],
    ['codex-1:item_1', 'error', 'No result: the turn ended first.'],
    ['codex-1:item_2', 'error', 'half a log'],
  ]);
  assert.deepEqual(calls(shown).slice(-2).map(([id]) => id), ['codex-1:item_1', 'codex-1:item_2']);
});

const ASK: CodexAsk = { id: '0', wants: 'command', itemId: 'item_0', command: 'touch x', cwd: '/repo/wt', reason: 'need it', input: { command: 'touch x' }, grantable: false };
const CARD = { kind: 'permission', id: 'codex-1:ask-0', tool: 'Shell', target: 'touch x', detail: 'need it', input: '{\n  "command": "touch x"\n}', allowSession: false, denyOnly: NOT_GRANTABLE_TEXT };

test('a Codex request is a deny-only card the chat waits on; Allow is refused, and Deny goes to codex and lets the turn go on', () => {
  const { session, turns, states } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'asks', ask: ASK });
  assert.deepEqual(session.items().at(-1), { ...CARD, resolution: null });
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
  assert.equal(session.send('meanwhile'), false);
  assert.equal(session.answerPermission(CARD.id, 'allow_once'), false);
  assert.equal(session.answerPermission(CARD.id, 'allow_session'), false);
  assert.deepEqual(turns[0]?.denied, []);
  assert.equal(session.answerPermission(CARD.id, 'deny'), true);
  assert.deepEqual(turns[0]?.denied, ['0']);
  assert.deepEqual(session.items().at(-1), { ...CARD, resolution: 'deny' });
  assert.deepEqual(states.at(-1), { phase: 'working' });
  assert.equal(session.answerPermission(CARD.id, 'deny'), false);
  turns[0]?.handlers.event({ type: 'settled', askId: '0' });
  assert.deepEqual(session.items().at(-1), { ...CARD, resolution: 'deny' });
});

test('the chat waits until its last open request is answered', () => {
  const { session, turns, states } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'asks', ask: ASK });
  turns[0]?.handlers.event({ type: 'asks', ask: { ...ASK, id: '1' } });
  session.answerPermission('codex-1:ask-0', 'deny');
  assert.equal(states.at(-1)?.phase, 'waiting');
  session.answerPermission('codex-1:ask-1', 'deny');
  assert.equal(states.at(-1)?.phase, 'working');
});

test('an edit request names the files of the change it belongs to', () => {
  const { session, turns } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'item', completed: false, item: { id: 'item_0', type: 'fileChange', status: 'inProgress', changes: [{ path: 'a.ts', kind: { type: 'update' } }, { path: 'b.ts', kind: { type: 'add' } }] } });
  turns[0]?.handlers.event({ type: 'asks', ask: { id: '0', wants: 'edit', itemId: 'item_0', command: null, cwd: null, reason: null, input: {}, grantable: true } });
  const card = session.items().at(-1);
  assert.deepEqual(card?.kind === 'permission' && [card.tool, card.target], ['Edit', 'a.ts, b.ts']);
});

test('a request left open when codex withdraws it or the turn ends reads as cancelled', () => {
  for (const end of ['settled', 'done'] as const) {
    const { session, turns, states } = codexSession();
    session.send('hi');
    turns[0]?.handlers.event({ type: 'asks', ask: ASK });
    if (end === 'settled') turns[0]?.handlers.event({ type: 'settled', askId: '0' });
    else turns[0]?.handlers.done({ exitCode: 0, stderrTail: '' });
    assert.deepEqual(session.items().at(-1), { ...CARD, resolution: 'cancelled' });
    assert.equal(states.at(-1)?.phase, end === 'settled' ? 'working' : 'waiting');
  }
});

test('a retry is one notice that is replaced, and it does not count as an answer', () => {
  const { session, turns } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'retrying', text: 'Reconnecting 1/5' });
  turns[0]?.handlers.event({ type: 'retrying', text: 'Reconnecting 2/5' });
  turns[0]?.handlers.done({ exitCode: 0, stderrTail: '' });
  assert.deepEqual(session.items().slice(1), [
    { kind: 'notice', id: 'codex-1:retry', text: 'Reconnecting 2/5' },
    { kind: 'notice', id: 'codex-1:failure', text: CODEX_NO_REPLY_TEXT },
  ]);
});

const EDIT_ASK: CodexAsk = { id: '0', wants: 'edit', itemId: 'item_0', command: null, cwd: null, reason: null, input: {}, grantable: true };

function editing(t: TestContext, { writes = NOTHING_REFUSED, grantable = true, file = 'a.ts', diff = '@@ -1 +1 @@\n-old\n+new\n' } = {}) {
  const cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-codex-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(path.join(cwd, 'a.ts'), 'old\n');
  const started = codexSession(4242, undefined, { cwd, writes });
  started.session.send('hi');
  const turn = started.turns[0]!;
  const announce = () => turn.handlers.event({ type: 'item', completed: false, item: { id: 'item_0', type: 'fileChange', status: 'inProgress', changes: [{ path: path.resolve(cwd, file), kind: { type: 'update', move_path: null }, diff }] } });
  announce();
  turn.handlers.event({ type: 'asks', ask: { ...EDIT_ASK, grantable } });
  const card = () => started.session.items().find((item) => item.kind === 'permission')!;
  return { ...started, turn, cwd, announce, card };
}

test('a file change inside the worktree shows its lines and can be allowed once, not for the session', (t) => {
  const { session, turn, card, states, logged } = editing(t);
  const shown = card();
  assert.ok(shown.kind === 'permission');
  assert.equal(shown.denyOnly, undefined);
  assert.equal(shown.allowSession, false);
  assert.deepEqual(shown.edit?.hunks, [
    { title: [{ kind: 'text', text: 'Update a.ts @@ -1 +1 @@' }], replaceAll: false, lines: [{ kind: 'removed', text: [{ kind: 'text', text: 'old' }] }, { kind: 'added', text: [{ kind: 'text', text: 'new' }] }] },
  ]);
  assert.equal(session.answerPermission(shown.id, 'allow_session'), false);
  assert.equal(session.answerPermission(shown.id, 'allow_once'), true);
  assert.deepEqual([turn.allowed, turn.denied], [['0'], []]);
  assert.deepEqual(card(), { ...shown, resolution: 'allow_once' });
  assert.equal(states.at(-1)?.phase, 'working');
  assert.deepEqual(logged.at(-1), ['codex.allowed', { sessionId: 's1', turn: 1, files: 1 }]);
  assert.equal(session.answerPermission(shown.id, 'allow_once'), false);
});

test('a file change can only be denied, with the reason, where writes are refused, the request asks for more, the path leaves the worktree or the change cannot be shown whole', (t) => {
  const cases: [Parameters<typeof editing>[1], RegExp][] = [
    [{ writes: { ...NOTHING_REFUSED, editsRefused: 'keel gates this' } }, /^keel gates this$/],
    [{ grantable: false }, new RegExp(NOT_GRANTABLE_TEXT)],
    [{ file: '../outside.ts' }, /outside the worktree/],
    [{ file: '.git/hooks/pre-commit' }, /never lets Codex change/],
    [{ diff: 'not a diff' }, new RegExp(EDIT_NOT_WHOLE_TEXT)],
    [{ diff: `@@ -0,0 +1,300 @@\n${'+x\n'.repeat(300)}` }, new RegExp(EDIT_NOT_WHOLE_TEXT)],
  ];
  for (const [options, why] of cases) {
    const { session, turn, card } = editing(t, options);
    const shown = card();
    assert.ok(shown.kind === 'permission');
    assert.match(shown.denyOnly ?? '', why);
    assert.equal(session.answerPermission(shown.id, 'allow_once'), false);
    assert.deepEqual(turn.allowed, []);
    assert.equal(session.answerPermission(shown.id, 'deny'), true);
  }
});

test('Allow is turned into a denial when a path leads elsewhere, or codex rewrote the change, after the card was shown', (t) => {
  const outside = mkdtempSync(path.join(os.tmpdir(), 'binnacle-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(path.join(outside, 'x'), 'secret');
  const swaps: ((open: ReturnType<typeof editing>) => void)[] = [
    ({ cwd }) => {
      rmSync(path.join(cwd, 'a.ts'));
      symlinkSync(path.join(outside, 'x'), path.join(cwd, 'a.ts'));
    },
    ({ cwd }) => rmSync(path.join(cwd, 'a.ts')),
    ({ turn }) => turn.handlers.event({ type: 'rewritten', itemId: 'item_0' }),
    ({ announce }) => announce(),
  ];
  for (const swap of swaps) {
    const open = editing(t);
    swap(open);
    assert.equal(open.session.answerPermission(open.card().id, 'allow_once'), true);
    assert.deepEqual([open.turn.allowed, open.turn.denied], [[], ['0']]);
    const card = open.card();
    assert.equal(card.kind === 'permission' && card.resolution, 'deny');
    assert.deepEqual(open.session.items().at(-1), { kind: 'notice', id: `${card.id}:moved`, text: EDIT_MOVED_TEXT });
  }
});

test('an edit request with no change codex announced in this turn can only be denied', () => {
  const { session, turns } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'asks', ask: EDIT_ASK });
  const card = session.items().at(-1);
  assert.equal(card?.kind === 'permission' && card.denyOnly, EDIT_NOT_WHOLE_TEXT);
});

function commanding(t: TestContext, { writes = NOTHING_REFUSED, ...changed }: Partial<CodexAsk> & { writes?: CodexWrites } = {}) {
  const cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-codex-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const started = codexSession(4242, undefined, { cwd, writes });
  started.session.send('hi');
  started.turns[0]!.handlers.event({ type: 'asks', ask: { ...ASK, cwd, grantable: true, ...changed } });
  const card = started.session.items().find((item) => item.kind === 'permission')!;
  return { ...started, turn: started.turns[0]!, card };
}

test('a command the turn may grant can be allowed once, not for the session', (t) => {
  const { session, turn, card, states, logged } = commanding(t);
  const { denyOnly: _denyOnly, ...offered } = CARD;
  assert.deepEqual(card, { ...offered, resolution: null });
  assert.equal(session.answerPermission(card.id, 'allow_session'), false);
  assert.equal(session.answerPermission(card.id, 'allow_once'), true);
  assert.deepEqual([turn.allowed, turn.denied], [['0'], []]);
  assert.equal(states.at(-1)?.phase, 'working');
  assert.deepEqual(logged.at(-1), ['codex.allowed', { sessionId: 's1', turn: 1, command: true }]);
  assert.equal(session.answerPermission(card.id, 'allow_once'), false);
});

test('a command can only be denied, with the reason, where commands are refused, nothing judged it, it starts elsewhere or the card cannot show it whole', (t) => {
  const cases: [Parameters<typeof commanding>[1], string][] = [
    [{ writes: { ...NOTHING_REFUSED, commandsRefused: 'no hook here' } }, 'no hook here'],
    [{ grantable: false }, NOT_GRANTABLE_TEXT],
    [{ wants: 'permissions' }, NOT_GRANTABLE_TEXT],
    [{ cwd: os.tmpdir() }, COMMAND_ELSEWHERE_TEXT],
    [{ cwd: null }, COMMAND_ELSEWHERE_TEXT],
    [{ command: null }, COMMAND_NOT_WHOLE_TEXT],
    [{ command: `echo ${String.fromCharCode(0x202e)}x` }, COMMAND_NOT_WHOLE_TEXT],
    [{ input: { command: 'x'.repeat(2000) } }, COMMAND_NOT_WHOLE_TEXT],
  ];
  for (const [changed, why] of cases) {
    const { session, turn, card } = commanding(t, changed);
    assert.equal(card.kind === 'permission' && card.denyOnly, why);
    assert.equal(session.answerPermission(card.id, 'allow_once'), false);
    assert.deepEqual(turn.allowed, []);
    assert.equal(session.answerPermission(card.id, 'deny'), true);
  }
});

test('a command of several lines is offered', (t) => {
  assert.equal('denyOnly' in commanding(t, { command: 'cat > a <<X\nhi\nX' }).card, false);
});

test('what the hook blocked is shown as a blocked card with its reason', () => {
  const { session, turns } = codexSession();
  session.send('hi');
  turns[0]?.handlers.event({ type: 'blocked', id: 'run-1', hook: 'git-guard', ruleId: 'F-hookskip', reason: 'no\u200b\nskipping' });
  assert.deepEqual(session.items().at(-1), { kind: 'blocked', id: 'codex-1:run-1', hook: 'git-guard', ruleId: 'F-hookskip', command: 'no[U+200B]\nskipping' });
});
