import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionState } from '../src/shared/ipc.ts';
import type { KillReport } from '../src/main/processTree.ts';
import type { PtyExit, PtyProcess, PtySpawnOptions } from '../src/main/pty.ts';
import { SESSION_CAP, SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { fakeChatStarter, flush } from './helpers/fakeChat.ts';

class FakePty implements PtyProcess {
  readonly written: string[] = [];
  readonly sizes: Array<[number, number]> = [];
  #data: Array<(data: string) => void> = [];
  #exit: Array<(exit: PtyExit) => void> = [];
  readonly pid: number;
  readonly file: string;
  readonly args: readonly string[];
  readonly options: PtySpawnOptions;
  constructor(pid: number, file: string, args: readonly string[], options: PtySpawnOptions) {
    this.pid = pid;
    this.file = file;
    this.args = args;
    this.options = options;
  }
  onData(listener: (data: string) => void) {
    this.#data.push(listener);
  }
  onExit(listener: (exit: PtyExit) => void) {
    this.#exit.push(listener);
  }
  write(data: string) {
    this.written.push(data);
  }
  resize(cols: number, rows: number) {
    this.sizes.push([cols, rows]);
  }
  emit(data: string) {
    for (const listener of this.#data) listener(data);
  }
  exit(exitCode: number) {
    for (const listener of this.#exit) listener({ exitCode });
  }
}

const ENV = buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);

function harness({ holdKills = false } = {}) {
  const heldKills = new Map<number, () => void>();
  let clock = 0;
  let nextPid = 1000;
  let nextId = 0;
  const ptys: FakePty[] = [];
  const killed: number[] = [];
  const states: Array<[string, SessionState]> = [];
  const data: Array<[string, string]> = [];
  const logs: Array<[string, Record<string, unknown> | undefined]> = [];
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        const pty = new FakePty(nextPid++, file, args, options);
        ptys.push(pty);
        return pty;
      },
      killTree: (pid): Promise<KillReport> => {
        killed.push(pid);
        const report = { targets: [pid], escalated: false, survivors: [] };
        if (!holdKills) return Promise.resolve(report);
        return new Promise((resolve) => heldKills.set(pid, () => resolve(report)));
      },
      now: () => clock,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: (event, fields) => logs.push([event, fields]),
    },
    { data: (id, chunk) => data.push([id, chunk]), state: (id, state) => states.push([id, state]) },
  );
  const create = (worktreeId = 'w1') =>
    manager.create({ worktreeId, cwd: '/repos/scratch', claudePath: '/Users/owner/.local/bin/claude', env: ENV, cols: 120, rows: 32 });
  return { manager, ptys, killed, heldKills, states, data, logs, create, advance: (ms: number) => (clock += ms) };
}

test('a session spawns claude directly with its own session id, in the worktree, with the allowlisted env', () => {
  const { ptys, create } = harness();
  const result = create();
  assert.ok(result.ok);
  const [pty] = ptys;
  assert.equal(pty?.file, '/Users/owner/.local/bin/claude');
  assert.deepEqual(pty?.args, ['--session-id', result.session.id]);
  assert.equal(pty?.options.cwd, '/repos/scratch');
  assert.equal(pty?.options.env, ENV);
  assert.deepEqual(result.session.state, { phase: 'starting' });
  assert.equal(result.session.label, 'Agent terminal 1');
});

test('the ninth running session is refused', () => {
  const { manager, create } = harness();
  for (let index = 0; index < SESSION_CAP; index++) assert.equal(create().ok, true);
  assert.equal(SESSION_CAP, 8);
  assert.deepEqual(create(), { ok: false, error: 'Session cap reached (8/8 running)' });
  assert.equal(manager.runningCount(), 8);
});

test('a closed session holds its cap slot until its process tree is dead', async () => {
  const { manager, heldKills, create } = harness({ holdKills: true });
  for (let index = 0; index < SESSION_CAP; index++) create();
  const closing = manager.close(manager.views()[0]!.id);
  assert.deepEqual(create(), { ok: false, error: 'Session cap reached (8/8 running)' });
  heldKills.get(1000)!();
  await closing;
  assert.equal(create().ok, true);
});

test('an exited session ends read-only, keeps its exit code and frees its slot once its tree is killed', async () => {
  const { manager, ptys, states, create } = harness();
  for (let index = 0; index < SESSION_CAP; index++) create();
  const first = ptys[0]!;
  first.exit(3);
  assert.deepEqual(states.at(-1)?.[1], { phase: 'ended', exitCode: 3 });
  manager.write(manager.views()[0]!.id, 'ignored');
  assert.deepEqual(first.written, []);
  assert.equal(create().ok, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(create().ok, true);
});

test('output marks the session working and silence marks it waiting (estimated)', () => {
  const { manager, ptys, states, data, create, advance } = harness();
  const result = create();
  assert.ok(result.ok);
  ptys[0]!.emit('hello');
  assert.deepEqual(data, [[result.session.id, 'hello']]);
  assert.deepEqual(states.at(-1)?.[1], { phase: 'working' });
  advance(3000);
  manager.refreshEstimates();
  assert.deepEqual(states.at(-1)?.[1], { phase: 'waiting', estimated: true });
  manager.write(result.session.id, 'y');
  advance(100);
  ptys[0]!.emit('y');
  assert.deepEqual(states.at(-1)?.[1], { phase: 'waiting', estimated: true });
  assert.deepEqual(ptys[0]!.written, ['y']);
});

test('closing a tab kills its process tree and removes it', async () => {
  const { manager, ptys, killed, create } = harness();
  const result = create();
  assert.ok(result.ok);
  await manager.close(result.session.id);
  assert.deepEqual(killed, [ptys[0]!.pid]);
  assert.deepEqual(manager.views(), []);
  assert.equal(manager.runningCount(), 0);
});

test('a session that exits on its own has its process group killed once', async () => {
  const { manager, ptys, killed, states, create } = harness();
  const result = create();
  assert.ok(result.ok);
  ptys[0]!.exit(0);
  await manager.closeAll();
  assert.deepEqual(killed, [ptys[0]!.pid]);
  assert.deepEqual(states.at(-1)?.[1], { phase: 'ended', exitCode: 0 });
  assert.equal(manager.runningCount(), 0);
});

test('quitting kills each live tree once and waits for kills already in flight', async () => {
  const pending = new Map<number, () => void>();
  const killed: number[] = [];
  let nextPid = 1;
  let nextId = 0;
  const ptys: FakePty[] = [];
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        const pty = new FakePty(nextPid++, file, args, options);
        ptys.push(pty);
        return pty;
      },
      killTree: (pid) =>
        new Promise<KillReport>((resolve) => {
          killed.push(pid);
          pending.set(pid, () => resolve({ targets: [pid], escalated: false, survivors: [] }));
        }),
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => {},
    },
    { data: () => {}, state: () => {} },
  );
  const request = { worktreeId: 'w1', cwd: '/x', claudePath: '/c', env: ENV, cols: 80, rows: 24 };
  const first = manager.create(request);
  manager.create(request);
  manager.create(request);
  assert.ok(first.ok);
  void manager.close(first.session.id);
  ptys[1]!.exit(0);
  assert.equal(manager.liveCount(), 1, 'a closed tab and an exited session whose kills are still running are not live');
  assert.equal(manager.runningCount(), 3);

  let quitDone = false;
  const quitting = manager.closeAll().then(() => (quitDone = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...killed].sort(), [1, 2, 3]);
  pending.get(3)!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(quitDone, false);
  pending.get(1)!();
  pending.get(2)!();
  await quitting;
  assert.equal(quitDone, true);
});

test('one failing kill does not stop closeAll from killing and waiting for the rest', async () => {
  const killed: number[] = [];
  let nextPid = 1;
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => new FakePty(nextPid++, file, args, options),
      killTree: async (pid) => {
        killed.push(pid);
        if (pid === 1) throw new Error('ps failed');
        return { targets: [pid], escalated: false, survivors: [] };
      },
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => {},
    },
    { data: () => {}, state: () => {} },
  );
  const request = { worktreeId: 'w1', cwd: '/x', claudePath: '/c', env: ENV, cols: 80, rows: 24 };
  manager.create(request);
  manager.create(request);
  await manager.closeAll();
  assert.deepEqual(killed, [1, 2]);
  assert.equal(manager.runningCount(), 0);
});

test('a spawn failure becomes an error session that holds no slot', () => {
  const manager = new SessionManager(
    {
      spawnPty: () => {
        throw new Error('posix_spawnp failed');
      },
      killTree: async (pid) => ({ targets: [pid], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => '00000000-0000-4000-8000-000000000001',
      log: () => {},
    },
    { data: () => {}, state: () => {} },
  );
  const result = manager.create({ worktreeId: 'w1', cwd: '/x', claudePath: '/missing/claude', env: ENV, cols: 80, rows: 24 });
  assert.ok(result.ok);
  assert.deepEqual(result.session.state, { phase: 'error', message: 'posix_spawnp failed' });
  assert.equal(manager.runningCount(), 0);
});

test('once closeAll has started, create and createRefused refuse and spawn nothing', async () => {
  const { manager, ptys, create } = harness({ holdKills: true });
  create();
  const closing = manager.closeAll();
  assert.deepEqual(create(), { ok: false, error: 'binnacle is quitting' });
  assert.deepEqual(manager.createRefused('w1', 'terminal', { kind: 'dev_build', gate: 'gated', detail: 'x' }), { ok: false, error: 'binnacle is quitting' });
  assert.equal(ptys.length, 1);
  assert.deepEqual(manager.views(), []);
  void closing;
});

test('the spawn log carries the terminal size, and a resize is logged only when the size changes', () => {
  const { manager, ptys, logs, create } = harness();
  const result = create();
  assert.ok(result.ok);
  const id = result.session.id;
  assert.deepEqual(logs.find(([event]) => event === 'session.spawned')?.[1], { sessionId: id, pid: 1000, cwd: '/repos/scratch', cols: 120, rows: 32 });
  manager.resize(id, 120, 32);
  manager.resize(id, 97, 41);
  manager.resize(id, 97, 41);
  assert.deepEqual(ptys[0]?.sizes, [[120, 32], [97, 41], [97, 41]]);
  assert.deepEqual(logs.filter(([event]) => event === 'session.resized'), [['session.resized', { sessionId: id, from: [120, 32], to: [97, 41] }]]);
});

function chatManager(pid: number) {
  const chats = fakeChatStarter(pid);
  const killed: number[] = [];
  const manager = new SessionManager(
    {
      spawnPty: () => {
        throw new Error('a chat never opens a PTY');
      },
      killTree: (target): Promise<KillReport> => {
        killed.push(target);
        return Promise.resolve({ targets: [target], escalated: false, survivors: [] });
      },
      now: () => 0,
      newSessionId: () => '00000000-0000-4000-8000-0000000000c9',
      log: () => undefined,
      startChat: chats.starter,
    },
    { data: () => undefined, state: () => undefined },
  );
  const result = manager.createChat({ worktreeId: 'w1', cwd: '/repos/scratch', claudePath: '/Users/owner/.local/bin/claude', env: ENV });
  assert.ok(result.ok);
  return { manager, killed, id: result.session.id, query: () => chats.started[0]!.query };
}

test('a worktree lists a Chat for its title only once a prompt was sent in it, keeps it after the tab closes, and never lists a terminal', async () => {
  const { manager, id } = chatManager(7100);
  await flush();
  assert.deepEqual(manager.promptedChatIdsEverIn('w1'), []);
  assert.equal(manager.chat(id)!.send('hello'), true);
  assert.deepEqual(manager.promptedChatIdsEverIn('w1'), [id]);
  assert.deepEqual(manager.promptedChatIdsEverIn('w2'), []);
  await manager.close(id);
  assert.deepEqual(manager.promptedChatIdsEverIn('w1'), [id]);

  const terminals = harness();
  assert.ok(terminals.create('w1').ok);
  terminals.ptys[0]!.emit('output');
  assert.equal(terminals.manager.sessionIdsEverIn('w1').length, 1);
  assert.deepEqual(terminals.manager.promptedChatIdsEverIn('w1'), []);
});

test('a chat\'s claude process group is killed when the tab closes, when the app quits and when its stream ends', async () => {
  const closed = chatManager(7101);
  assert.deepEqual(closed.manager.liveRoots().map((root) => root.pid), [7101]);
  await closed.manager.close(closed.id);
  assert.deepEqual(closed.killed, [7101]);

  const quit = chatManager(7102);
  await quit.manager.closeAll();
  assert.deepEqual(quit.killed, [7102]);

  const ended = chatManager(7103);
  ended.query().stream.end();
  await flush();
  await flush();
  assert.deepEqual(ended.killed, [7103]);
  assert.equal(ended.manager.views()[0]!.state.phase, 'ended');
});
