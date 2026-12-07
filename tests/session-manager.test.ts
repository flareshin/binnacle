import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionState } from '../src/shared/ipc.ts';
import type { KillReport } from '../src/main/processTree.ts';
import type { PtyExit, PtyProcess, PtySpawnOptions } from '../src/main/pty.ts';
import { SESSION_CAP, SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';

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

function harness() {
  let clock = 0;
  let nextPid = 1000;
  let nextId = 0;
  const ptys: FakePty[] = [];
  const killed: number[] = [];
  const states: Array<[string, SessionState]> = [];
  const data: Array<[string, string]> = [];
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        const pty = new FakePty(nextPid++, file, args, options);
        ptys.push(pty);
        return pty;
      },
      killTree: async (pid): Promise<KillReport> => {
        killed.push(pid);
        return { targets: [pid], escalated: false, survivors: [] };
      },
      now: () => clock,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => {},
    },
    { data: (id, chunk) => data.push([id, chunk]), state: (id, state) => states.push([id, state]) },
  );
  const create = (worktreeId = 'w1') =>
    manager.create({ worktreeId, cwd: '/repos/scratch', claudePath: '/Users/owner/.local/bin/claude', env: ENV, cols: 120, rows: 32 });
  return { manager, ptys, killed, states, data, create, advance: (ms: number) => (clock += ms) };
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

test('an exited session frees its slot, ends read-only and keeps its exit code', () => {
  const { manager, ptys, states, create } = harness();
  for (let index = 0; index < SESSION_CAP; index++) create();
  const first = ptys[0]!;
  first.exit(3);
  assert.deepEqual(states.at(-1)?.[1], { phase: 'ended', exitCode: 3 });
  manager.write(manager.views()[0]!.id, 'ignored');
  assert.deepEqual(first.written, []);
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

test('quitting kills every running tree once and leaves ended sessions alone', async () => {
  const { manager, ptys, killed, create } = harness();
  create();
  create('w2');
  create('w2');
  ptys[1]!.exit(0);
  await manager.closeAll();
  assert.deepEqual(killed.sort(), [ptys[0]!.pid, ptys[2]!.pid].sort());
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
