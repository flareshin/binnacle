import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import type { SessionState } from '../src/shared/ipc.ts';
import { CodexSession } from '../src/main/codex/codexSession.ts';
import type { CodexTurnHandlers, CodexTurnRequest } from '../src/main/codex/codexTurn.ts';
import { SESSION_CAP, SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';

const ENV = buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);
const REQUEST = { worktreeId: 'w1', cwd: '/repo/wt', codexPath: '/opt/homebrew/bin/codex', env: ENV, writes: { editsRefused: null, commandsRefused: null, guard: null } };

function managerWithCodex(withCodex = true) {
  const turns: { request: CodexTurnRequest; handlers: CodexTurnHandlers; stopped: boolean }[] = [];
  const items: [string, ChatItem][] = [];
  const states: [string, SessionState][] = [];
  const killed: number[] = [];
  const recorded: number[] = [];
  const released: number[] = [];
  const openedTabs: string[] = [];
  const logged: [string, Record<string, unknown>][] = [];
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: () => {
        throw new Error('a Codex chat starts no terminal');
      },
      killTree: async (pid) => {
        killed.push(pid);
        return { targets: [pid], escalated: false, survivors: [] };
      },
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: (event, fields) => void logged.push([event, fields ?? {}]),
      records: { spawned: (pid) => void recorded.push(pid), released: (pid) => void released.push(pid) },
      openTabs: { opened: (tab) => void openedTabs.push(tab.sessionId), closed: () => {} },
      ...(withCodex
        ? {
            startCodex: (request, events) =>
              new CodexSession(
                {
                  startTurn: (turnRequest, handlers) => {
                    const turn = { request: turnRequest, handlers, stopped: false };
                    turns.push(turn);
                    return { pid: 9000 + turns.length, allow: () => false, deny: () => false, interrupt: () => void (turn.stopped = true), kill: () => void (turn.stopped = true) };
                  },
                  log: () => {},
                },
                events,
                request,
              ),
          }
        : {}),
    },
    { data: () => {}, state: (id, state) => states.push([id, state]), chatItem: (id, item) => items.push([id, item]) },
  );
  return { manager, turns, items, states, killed, recorded, released, openedTabs, logged };
}

test('a Codex chat is a codex session named Codex 1 that waits for the owner, starts no process, and is not saved as a tab to restore', () => {
  const { manager, turns, openedTabs, recorded } = managerWithCodex();
  const result = manager.start('codex', REQUEST);
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.session.kind, 'codex');
  assert.equal(result.ok && result.session.label, 'Codex 1');
  assert.equal(result.ok && result.session.worktreeId, 'w1');
  const [view] = manager.views();
  assert.deepEqual(view?.state, { phase: 'waiting', estimated: false });
  assert.equal(turns.length, 0);
  assert.deepEqual(openedTabs, []);
  assert.deepEqual(recorded, []);
});

test('a message goes to the session through chat(), its items reach the window under the session id, and the turn pid is recorded', () => {
  const { manager, turns, items, recorded } = managerWithCodex();
  const result = manager.start('codex', REQUEST);
  assert.ok(result.ok);
  const id = result.session.id;
  assert.equal(manager.chat(id)?.send('hello'), true);
  assert.deepEqual(turns[0]?.request, { codexPath: '/opt/homebrew/bin/codex', cwd: '/repo/wt', env: ENV, threadId: null, prompt: 'hello', guard: null });
  assert.deepEqual(items, [[id, { kind: 'message', id: 'codex-1:you', author: 'You', text: 'hello' }]]);
  assert.deepEqual(manager.views()[0]?.state, { phase: 'working' });
  assert.deepEqual(recorded, [9001]);
  assert.deepEqual(manager.chatItems(id), [{ kind: 'message', id: 'codex-1:you', author: 'You', text: 'hello' }]);
});

test('Codex chats count toward the session cap, and one over the cap is refused', () => {
  const { manager } = managerWithCodex();
  for (let count = 0; count < SESSION_CAP; count++) assert.equal(manager.start('codex', REQUEST).ok, true);
  assert.deepEqual(manager.start('codex', REQUEST), { ok: false, error: `Session cap reached (${SESSION_CAP}/${SESSION_CAP} running)` });
});

test('without a Codex starter the chat is refused and no session is added', () => {
  const { manager } = managerWithCodex(false);
  assert.deepEqual(manager.start('codex', REQUEST), { ok: false, error: 'Codex is not available' });
  assert.deepEqual(manager.views(), []);
});

test('opening a Codex chat is logged with its session and folder', () => {
  const { manager, logged } = managerWithCodex();
  const created = manager.start('codex', REQUEST);
  assert.ok(created.ok);
  assert.deepEqual(logged.filter(([logEvent]) => logEvent === 'codex.created'), [['codex.created', { sessionId: created.session.id, cwd: '/repo/wt' }]]);
});

test('closing a Codex chat while a turn runs stops the turn, ends its process tree and releases its record; an idle one has no process to end', async () => {
  const { manager, turns, killed, released, openedTabs } = managerWithCodex();
  const running = manager.start('codex', REQUEST);
  const idle = manager.start('codex', REQUEST);
  assert.ok(running.ok && idle.ok);
  manager.chat(running.session.id)?.send('hello');
  assert.deepEqual(openedTabs, [], 'a live Codex chat is still not saved as a tab to restore');

  await manager.close(idle.session.id);
  assert.deepEqual([killed, released, turns[0]?.stopped], [[], [], false]);

  await manager.close(running.session.id);
  assert.equal(turns[0]?.stopped, true);
  assert.deepEqual(killed, [9001]);
  assert.deepEqual(released, [9001]);
  assert.deepEqual(manager.views(), []);
});

test('a turn that ends on its own releases its process record', () => {
  const { manager, turns, released } = managerWithCodex();
  const created = manager.start('codex', REQUEST);
  assert.ok(created.ok);
  manager.chat(created.session.id)?.send('hello');
  turns[0]?.handlers.done({ exitCode: 0, stderrTail: '' });
  assert.deepEqual(released, [9001]);
});

test('a Codex turn is logged as a codex spawn, and a Codex chat stays out of the claude bookkeeping: it is never a prompted claude chat and never resumable', () => {
  const { manager, turns, logged } = managerWithCodex();
  const created = manager.start('codex', REQUEST);
  assert.ok(created.ok);
  manager.chat(created.session.id)?.send('hello');
  assert.deepEqual(logged.filter(([logEvent]) => logEvent === 'session.spawned'), [['session.spawned', { sessionId: created.session.id, pid: 9001, kind: 'codex' }]]);
  assert.deepEqual(manager.promptedChatIdsEverIn('w1'), []);
  assert.equal(manager.views()[0]?.state.phase, 'working');
  turns[0]?.handlers.done({ exitCode: 0, stderrTail: '' });
  assert.deepEqual([manager.views()[0]?.state.phase, manager.views()[0]?.resumable], ['waiting', undefined]);
});
