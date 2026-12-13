import assert from 'node:assert/strict';
import test from 'node:test';
import { CodexSession } from '../src/main/codex/codexSession.ts';
import type { CodexTurnHandlers, CodexTurnRequest } from '../src/main/codex/codexTurn.ts';
import { NOT_RESUMABLE_ERROR, SESSION_CAP, SessionManager, type OpenTab } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import type { SessionState } from '../src/shared/ipc.ts';

const ENV = buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);
const RESTORED_ID = '11111111-1111-4111-8111-111111111111';
const THREAD = '01a26d9e-9e66-7263-a188-580142d3960d';
const OTHER_THREAD = '01a26d9e-9e66-7263-a188-580142d3960e';

function harness() {
  const turns: Array<{ request: CodexTurnRequest; handlers: CodexTurnHandlers }> = [];
  const opened: OpenTab[] = [];
  const closed: string[] = [];
  const states: Array<[string, SessionState]> = [];
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: () => {
        throw new Error('no pty in a Codex test');
      },
      killTree: async (pid) => ({ targets: [pid], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => {},
      openTabs: { opened: (tab) => opened.push(tab), closed: (sessionId) => closed.push(sessionId) },
      startCodex: (request, events) =>
        new CodexSession(
          {
            startTurn: (request, handlers) => {
              turns.push({ request, handlers });
              return { pid: null, stop: () => {} };
            },
            log: () => {},
          },
          events,
          request,
        ),
    },
    { data: () => {}, state: (id, state) => states.push([id, state]) },
  );
  const codex = { worktreeId: 'w1', cwd: '/repos/scratch', codexPath: '/opt/homebrew/bin/codex', env: ENV };
  const view = (sessionId: string) => manager.views().find((candidate) => candidate.id === sessionId);
  return { manager, turns, opened, closed, states, codex, view };
}

function restoredCodexTab(manager: SessionManager, codexThreadId?: string) {
  return manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'codex', label: 'Codex 3', history: [], ...(codexThreadId !== undefined && { codexThreadId }) });
}

test('a Codex tab is recorded as open only once its first turn reports the thread id, with its label and that id', () => {
  const { manager, turns, opened, codex } = harness();
  const created = manager.createCodexChat(codex);
  assert.ok(created.ok);
  assert.deepEqual(opened, []);

  manager.chat(created.session.id)!.send('hello');
  assert.deepEqual(opened, []);
  turns[0]!.handlers.line(`{"type":"thread.started","thread_id":"${THREAD}"}`);
  assert.deepEqual(opened, [{ sessionId: created.session.id, cwd: '/repos/scratch', kind: 'codex', label: 'Codex 1', codexThreadId: THREAD }]);

  turns[0]!.handlers.line(`{"type":"thread.started","thread_id":"${THREAD}"}`);
  assert.equal(opened.length, 1);
});

test('a Codex tab whose thread id changes is recorded again with the new id', () => {
  const { manager, turns, opened, codex } = harness();
  const created = manager.createCodexChat(codex);
  assert.ok(created.ok);
  manager.chat(created.session.id)!.send('hello');
  turns[0]!.handlers.line(`{"type":"thread.started","thread_id":"${THREAD}"}`);
  turns[0]!.handlers.line(`{"type":"thread.started","thread_id":"${OTHER_THREAD}"}`);
  assert.deepEqual(opened.map((tab) => tab.codexThreadId), [THREAD, OTHER_THREAD]);
});

test('a restored Codex tab is ended, resumable, shows its saved label and holds no messages', () => {
  const { manager, view, turns } = harness();
  const restored = restoredCodexTab(manager, THREAD);
  assert.deepEqual(restored, { id: RESTORED_ID, worktreeId: 'w1', kind: 'codex', label: 'Codex 3', state: { phase: 'ended', exitCode: 0 }, resumable: true });
  assert.deepEqual(view(RESTORED_ID), restored);
  assert.deepEqual(manager.chatItems(RESTORED_ID), []);
  assert.equal(manager.runningCount(), 0);
  assert.equal(turns.length, 0);
});

test('a restored Codex tab without a thread id is not resumable and cannot be resumed', () => {
  const { manager, view, codex, turns } = harness();
  const restored = restoredCodexTab(manager);
  assert.deepEqual(restored, { id: RESTORED_ID, worktreeId: 'w1', kind: 'codex', label: 'Codex 3', state: { phase: 'ended', exitCode: 0 } });
  assert.equal(view(RESTORED_ID)?.resumable, undefined);
  assert.deepEqual(manager.resumeCodexChat({ ...codex, sessionId: RESTORED_ID }), { ok: false, error: NOT_RESUMABLE_ERROR });
  assert.equal(turns.length, 0);
});

test('resuming a restored Codex tab starts a Codex session that runs its first turn in the saved thread, and the tab waits for a message', () => {
  const { manager, view, codex, turns, states, opened } = harness();
  restoredCodexTab(manager, THREAD);

  const resumed = manager.resumeCodexChat({ ...codex, sessionId: RESTORED_ID });
  assert.ok(resumed.ok);
  assert.equal(resumed.session.id, RESTORED_ID);
  assert.equal(resumed.session.label, 'Codex 3');
  assert.deepEqual(view(RESTORED_ID)?.state, { phase: 'waiting', estimated: false });
  assert.equal(view(RESTORED_ID)?.resumable, undefined);
  assert.deepEqual(states.map(([, state]) => state.phase), ['starting', 'waiting']);
  assert.equal(manager.runningCount(), 1);
  assert.equal(turns.length, 0);

  assert.equal(manager.chat(RESTORED_ID)!.send('and then?'), true);
  assert.deepEqual([turns[0]!.request.threadId, turns[0]!.request.cwd, turns[0]!.request.codexPath], [THREAD, '/repos/scratch', '/opt/homebrew/bin/codex']);
  turns[0]!.handlers.line(`{"type":"thread.started","thread_id":"${THREAD}"}`);
  assert.deepEqual(opened, []);
});

test('a resumed Codex tab whose thread turns out to be another one is recorded with that thread', () => {
  const { manager, codex, turns, opened } = harness();
  restoredCodexTab(manager, THREAD);
  assert.ok(manager.resumeCodexChat({ ...codex, sessionId: RESTORED_ID }).ok);
  manager.chat(RESTORED_ID)!.send('first');
  turns[0]!.handlers.line(`{"type":"thread.started","thread_id":"${OTHER_THREAD}"}`);
  assert.deepEqual(opened.map((tab) => tab.codexThreadId), [OTHER_THREAD]);
});

test('a resume of a Codex tab is refused at the session cap, for a running tab, for an unknown tab and for a tab of another kind', () => {
  const { manager, codex, turns, view } = harness();
  restoredCodexTab(manager, THREAD);
  for (let index = 0; index < SESSION_CAP; index++) assert.ok(manager.createCodexChat(codex).ok);
  assert.deepEqual(manager.resumeCodexChat({ ...codex, sessionId: RESTORED_ID }), { ok: false, error: `Session cap reached (${SESSION_CAP}/${SESSION_CAP} running)` });
  assert.deepEqual(view(RESTORED_ID)?.state, { phase: 'ended', exitCode: 0 });
  assert.equal(view(RESTORED_ID)?.resumable, true);
  assert.equal(turns.length, 0);

  const running = manager.views().find((candidate) => candidate.id !== RESTORED_ID)!;
  assert.deepEqual(manager.resumeCodexChat({ ...codex, sessionId: running.id }), { ok: false, error: NOT_RESUMABLE_ERROR });
  assert.deepEqual(manager.resumeCodexChat({ ...codex, sessionId: '99999999-9999-4999-8999-999999999999' }), { ok: false, error: NOT_RESUMABLE_ERROR });
});

test('a resume is refused for a restored tab of another kind', () => {
  const { manager, codex } = harness();
  manager.restore({ sessionId: RESTORED_ID, worktreeId: 'w1', kind: 'chat', label: 'Chat 1', history: [] });
  assert.deepEqual(manager.resumeCodexChat({ ...codex, sessionId: RESTORED_ID }), { ok: false, error: NOT_RESUMABLE_ERROR });
});

test('closing a Codex tab forgets its record, whether it was resumed or not', async () => {
  const { manager, closed, codex } = harness();
  restoredCodexTab(manager, THREAD);
  await manager.close(RESTORED_ID);
  assert.deepEqual(closed, [RESTORED_ID]);
  assert.deepEqual(manager.views(), []);

  const created = manager.createCodexChat(codex);
  assert.ok(created.ok);
  await manager.close(created.session.id);
  assert.deepEqual(closed, [RESTORED_ID, created.session.id]);
});

test('no Codex tab can be resumed once the app is quitting', async () => {
  const { manager, codex } = harness();
  restoredCodexTab(manager, THREAD);
  await manager.closeAll();
  assert.deepEqual(manager.resumeCodexChat({ ...codex, sessionId: RESTORED_ID }), { ok: false, error: 'binnacle is quitting' });
});

test('a restored Codex tab cannot be resumed in an app that has no Codex starter', () => {
  const manager = new SessionManager(
    {
      spawnPty: () => {
        throw new Error('no pty in a Codex test');
      },
      killTree: async (pid) => ({ targets: [pid], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => '00000000-0000-4000-8000-000000000000',
      log: () => {},
    },
    { data: () => {}, state: () => {} },
  );
  restoredCodexTab(manager, THREAD);
  const resumed = manager.resumeCodexChat({ sessionId: RESTORED_ID, worktreeId: 'w1', cwd: '/repos/scratch', codexPath: '/opt/homebrew/bin/codex', env: ENV });
  assert.deepEqual(resumed, { ok: false, error: 'Codex is not available' });
  assert.equal(manager.views()[0]!.state.phase, 'ended');
});
