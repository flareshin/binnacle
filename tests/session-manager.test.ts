import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPTY_DELIVERY } from '../src/shared/delivery.ts';
import type { SessionState } from '../src/shared/ipc.ts';
import type { Transcript } from '../src/main/chat/transcript.ts';
import type { CodexSessionRequest } from '../src/main/codex/codexSession.ts';
import type { KillReport } from '../src/main/processTree.ts';
import type { PtyExit, PtyProcess, PtySpawnOptions } from '../src/main/pty.ts';
import { SESSION_CAP, SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { fakeChatStarter, flush } from './helpers/fakeChat.ts';
import type { ForegroundRead, ForegroundReader } from '../src/main/processControl.ts';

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

function harness({ holdKills = false, readForeground }: { holdKills?: boolean; readForeground?: ForegroundReader } = {}) {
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
      ...(readForeground ? { readForeground } : {}),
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
  manager.write(result.session.id, '\u001b[O');
  assert.equal(manager.ownerTypedInto(result.session.id), false);
  manager.write(result.session.id, 'y');
  assert.equal(manager.ownerTypedInto(result.session.id), true);
  advance(100);
  ptys[0]!.emit('y');
  assert.deepEqual(states.at(-1)?.[1], { phase: 'waiting', estimated: true });
  assert.deepEqual(ptys[0]!.written, ['\u001b[O', 'y']);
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

function shellHarness(readForeground?: ForegroundReader) {
  const base = harness({ readForeground });
  const createShell = (worktreeId = 'w1') => base.manager.createShell({ worktreeId, cwd: '/repos/scratch', shellPath: '/bin/zsh', env: ENV, cols: 100, rows: 30 });
  return { ...base, createShell };
}

test('a shell tab runs the login shell in the worktree with the allowlisted env, is open at once and is named Shell', () => {
  const { ptys, createShell } = shellHarness();
  const result = createShell();
  assert.ok(result.ok);
  const [pty] = ptys;
  assert.equal(pty?.file, '/bin/zsh');
  assert.deepEqual(pty?.args, ['-l']);
  assert.equal(pty?.options.cwd, '/repos/scratch');
  assert.equal(pty?.options.env, ENV);
  assert.deepEqual([pty?.options.cols, pty?.options.rows], [100, 30]);
  assert.equal(result.session.kind, 'shell');
  assert.equal(result.session.label, 'Shell 1');
  assert.deepEqual(result.session.state, { phase: 'open' });
  assert.equal(createShell().ok && createShell('w2').ok, true);
});

test('a shell tab never reads as working or waiting: its output and keys leave it open, and its exit ends it with nothing to resume', () => {
  const { manager, ptys, states, data, createShell, advance } = shellHarness();
  const result = createShell();
  assert.ok(result.ok);
  const id = result.session.id;
  ptys[0]!.emit('owner@host scratch % ');
  advance(60_000);
  manager.refreshEstimates();
  manager.write(id, 'ls\r');
  ptys[0]!.emit('README.md\r\n');
  assert.deepEqual(ptys[0]!.written, ['ls\r']);
  assert.deepEqual(data.map(([, chunk]) => chunk), ['owner@host scratch % ', 'README.md\r\n']);
  assert.deepEqual(states, []);
  assert.deepEqual(manager.views()[0]!.state, { phase: 'open' });
  ptys[0]!.exit(0);
  assert.deepEqual(states, [[id, { phase: 'ended', exitCode: 0 }]]);
  assert.equal(manager.views()[0]!.resumable, undefined);
  assert.deepEqual(manager.resume({ sessionId: id, worktreeId: 'w1', cwd: '/repos/scratch', claudePath: '/c', env: ENV, cols: 1, rows: 1 }), { ok: false, error: 'This session cannot be resumed' });
});

test('a shell tab counts toward the session cap, its close kills its process tree, and none starts while quitting', async () => {
  const { manager, killed, ptys, create, createShell } = shellHarness();
  for (let index = 0; index < SESSION_CAP - 1; index++) assert.equal(create().ok, true);
  const shell = createShell();
  assert.ok(shell.ok);
  assert.deepEqual(createShell(), { ok: false, error: 'Session cap reached (8/8 running)' });
  await manager.close(shell.session.id);
  assert.deepEqual(killed, [ptys.at(-1)!.pid]);
  await manager.closeAll();
  assert.deepEqual(createShell(), { ok: false, error: 'binnacle is quitting' });
});

test('the running Shell tabs are counted apart, so the quit question can name them; an ended one is not counted', () => {
  const { manager, ptys, create, createShell } = shellHarness();
  assert.equal(manager.liveShellCount(), 0);
  assert.equal(create().ok && createShell().ok && createShell('w2').ok, true);
  assert.equal(manager.liveShellCount(), 2);
  assert.equal(manager.liveCount(), 3);
  ptys[1]!.exit(0);
  assert.equal(manager.liveShellCount(), 1);
});

test('a shell tab is not written to the open tabs record, so a relaunch brings none back', () => {
  const opened: string[] = [];
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => new FakePty(1, file, args, options),
      killTree: (pid): Promise<KillReport> => Promise.resolve({ targets: [pid], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => '00000000-0000-4000-8000-000000000000',
      log: () => {},
      openTabs: { opened: (record) => opened.push(record.kind), closed: () => {} },
    },
    { data: () => {}, state: () => {} },
  );
  assert.equal(manager.createShell({ worktreeId: 'w1', cwd: '/repos/scratch', shellPath: '/bin/zsh', env: ENV, cols: 100, rows: 30 }).ok, true);
  assert.deepEqual(opened, []);
});

test('the shell tabs of one worktree are read with their output and exit code; agent terminals and other worktrees are left out', () => {
  const { manager, ptys } = shellHarness();
  const shell = manager.createShell({ worktreeId: 'w1', shellPath: '/bin/zsh', cwd: '/repo', env: ENV, cols: 80, rows: 24 });
  manager.createShell({ worktreeId: 'w2', shellPath: '/bin/zsh', cwd: '/other', env: ENV, cols: 80, rows: 24 });
  assert.ok(shell.ok);
  ptys[0]!.emit('$ echo hi\r\nhi\r\n');
  ptys[1]!.emit('other worktree\r\n');
  assert.deepEqual(manager.shellTabs('w1', 10), [{ label: 'Shell 1', exitCode: null, text: '$ echo hi\nhi' }]);
  assert.deepEqual(manager.shellTabs('w1', 1), [{ label: 'Shell 1', exitCode: null, text: '[older output was left out]\nhi' }]);
  ptys[0]!.exit(3);
  assert.deepEqual(manager.shellTabs('w1', 10), [{ label: 'Shell 1', exitCode: 3, text: '$ echo hi\nhi' }]);
  assert.deepEqual(manager.shellTabs('w3', 10), []);
});

test('a chat is handed a reader for the shell tabs of its own worktree only, and a shell that failed to start is not listed', () => {
  const chats = fakeChatStarter(7300);
  const readers: Array<(lines: number) => unknown> = [];
  const ptys: FakePty[] = [];
  let nextId = 0;
  let spawnFails = false;
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        if (spawnFails) throw new Error('no pty');
        const pty = new FakePty(7400 + ptys.length, file, args, options);
        ptys.push(pty);
        return pty;
      },
      killTree: (target): Promise<KillReport> => Promise.resolve({ targets: [target], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => undefined,
      startChat: (request, events) => {
        readers.push(request.readShellTabs);
        return chats.starter(request, events);
      },
    },
    { data: () => undefined, state: () => undefined },
  );
  const shellIn = (worktreeId: string) => manager.createShell({ worktreeId, shellPath: '/bin/zsh', cwd: '/repos/scratch', env: ENV, cols: 80, rows: 24 });
  shellIn('w1');
  shellIn('w2');
  ptys[0]!.emit('in w1\r\n');
  ptys[1]!.emit('in w2\r\n');
  spawnFails = true;
  shellIn('w2');
  for (const worktreeId of ['w1', 'w2']) manager.createChat({ worktreeId, cwd: '/repos/scratch', claudePath: '/Users/owner/.local/bin/claude', env: ENV });
  assert.deepEqual(readers.map((read) => read(10)), [[{ label: 'Shell 1', exitCode: null, text: 'in w1' }], [{ label: 'Shell 1', exitCode: null, text: 'in w2' }]]);
});

test('closing a Shell tab is held only while its foreground is not the shell itself, and nothing else is ever read or held', async () => {
  const asked: number[] = [];
  const foreground: { read: ForegroundRead } = { read: { kind: 'idle' } };
  const { manager, ptys, create, createShell } = shellHarness(async (pid) => {
    asked.push(pid);
    return foreground.read;
  });
  const shell = createShell();
  const terminal = create();
  assert.ok(shell.ok && terminal.ok);
  assert.equal(await manager.closeHold(shell.session.id), null);
  assert.deepEqual(asked, [ptys[0]!.pid]);
  foreground.read = { kind: 'running', name: 'sleep', background: 0 };
  assert.deepEqual(await manager.closeHold(shell.session.id), { kind: 'running', name: 'sleep', background: 0 });
  foreground.read = { kind: 'background', name: 'sleep', count: 1, stopped: 0 };
  assert.deepEqual(await manager.closeHold(shell.session.id), { kind: 'background', name: 'sleep', count: 1, stopped: 0 });
  foreground.read = { kind: 'unknown' };
  assert.deepEqual(await manager.closeHold(shell.session.id), { kind: 'unknown' });
  asked.length = 0;
  assert.equal(await manager.closeHold(terminal.session.id), null);
  assert.equal(await manager.closeHold('00000000-0000-4000-8000-999999999999'), null);
  assert.deepEqual(asked, []);
  assert.equal(manager.views().length, 2, 'asking closes nothing');
});

test('a Shell that ends while its foreground is being read is not held, and a manager with no reader holds nothing', async () => {
  const reading: { finish: ((read: ForegroundRead) => void) | null } = { finish: null };
  const { manager, ptys, createShell } = shellHarness(() => new Promise((resolve) => (reading.finish = resolve)));
  const shell = createShell();
  assert.ok(shell.ok);
  const hold = manager.closeHold(shell.session.id);
  ptys[0]!.exit(0);
  reading.finish!({ kind: 'unknown' });
  assert.equal(await hold, null);

  const plain = shellHarness();
  const other = plain.createShell();
  assert.ok(other.ok);
  assert.equal(await plain.manager.closeHold(other.session.id), null);
});

test('a new Shell tab takes the lowest number no Shell tab of its worktree holds, so closing tabs does not push the numbers up; an ended Shell still holds its number', async () => {
  const { lowestFreeNumber } = await import('../src/main/sessionManager.ts');
  assert.equal(lowestFreeNumber([]), 1);
  assert.equal(lowestFreeNumber([1, 2]), 3);
  assert.equal(lowestFreeNumber([2, 3]), 1);
  assert.equal(lowestFreeNumber([1, 3]), 2);
  assert.equal(lowestFreeNumber([0, 1]), 2);

  const { manager, ptys, createShell } = shellHarness();
  const labelOf = (created: ReturnType<typeof createShell>) => (created.ok ? created.session.label : 'refused');
  const idOf = (created: ReturnType<typeof createShell>) => (created.ok ? created.session.id : '');
  const first = createShell();
  const second = createShell();
  const third = createShell();
  assert.deepEqual([first, second, third].map(labelOf), ['Shell 1', 'Shell 2', 'Shell 3']);
  assert.equal(labelOf(createShell('w2')), 'Shell 1');

  ptys[1]!.exit(0);
  assert.equal(labelOf(createShell()), 'Shell 4');

  const closingFirst = manager.close(idOf(first));
  ptys[0]!.exit(0);
  await closingFirst;
  await manager.close(idOf(second));
  assert.equal(labelOf(createShell()), 'Shell 1');
  assert.equal(labelOf(createShell()), 'Shell 2');
  assert.equal(labelOf(createShell()), 'Shell 5');

  const mixed = shellHarness();
  const terminal = mixed.manager.create({ worktreeId: 'w1', cwd: '/repos/scratch', claudePath: '/Users/owner/.local/bin/claude', env: ENV, cols: 120, rows: 32 });
  assert.equal(terminal.ok && terminal.session.label, 'Agent terminal 1');
  assert.equal(labelOf(mixed.createShell()), 'Shell 1');
});

test('an open Shell reads as busy while a command runs in its foreground: the read follows output or keys, waits two seconds between reads, repeats while busy and stops when the shell is idle and quiet', async () => {
  const reads: number[] = [];
  let foreground: Awaited<ReturnType<ForegroundReader>> = { kind: 'idle' };
  const { manager, ptys, states, createShell, advance } = shellHarness((pid) => {
    reads.push(pid);
    return Promise.resolve(foreground);
  });
  const shell = createShell();
  assert.ok(shell.ok);
  const id = shell.session.id;
  const tick = async (ms: number) => {
    advance(ms);
    manager.refreshEstimates();
    await flush();
  };

  await tick(0);
  assert.equal(reads.length, 1, 'a new Shell is read once');
  await tick(5000);
  assert.equal(reads.length, 1, 'an idle Shell with no output and no keys is not read again');

  foreground = { kind: 'running', name: 'sleep', background: 0 };
  manager.write(id, 'sleep 60\r');
  await tick(500);
  assert.equal(reads.length, 2);
  assert.deepEqual(states, [[id, { phase: 'open', busy: true }]]);
  assert.deepEqual(manager.views()[0]!.state, { phase: 'open', busy: true });

  await tick(1500);
  assert.equal(reads.length, 2, 'no second read within two seconds of the last');
  await tick(500);
  assert.equal(reads.length, 3, 'a busy Shell is read again with no output, so a silent finish is seen');
  assert.equal(states.length, 1, 'the same answer sends no state');

  foreground = { kind: 'background', name: 'sleep', count: 1, stopped: 0 };
  ptys[0]!.emit('owner@host scratch % ');
  await tick(2000);
  assert.deepEqual(states.at(-1), [id, { phase: 'open' }], 'a command left in the background does not hold the mark');
  assert.equal(reads.length, 4, 'the read that found the Shell idle followed its output');
  await tick(10_000);
  assert.equal(reads.length, 4, 'and no read follows it while nothing happens');

  foreground = { kind: 'unknown' };
  ptys[0]!.emit('x');
  await tick(2000);
  assert.deepEqual(manager.views()[0]!.state, { phase: 'open' }, 'a read that could not tell does not claim a command runs');
  assert.equal(reads.length, 5, 'output alone, on an idle Shell, asks for a read');

  foreground = { kind: 'running', name: 'vim', background: 0 };
  manager.write(id, 'vim\r');
  manager.refreshEstimates();
  advance(2000);
  manager.refreshEstimates();
  ptys[0]!.exit(0);
  await flush();
  assert.deepEqual(manager.views()[0]!.state, { phase: 'ended', exitCode: 0 }, 'a read that returns after the shell ended changes nothing');
  const sentAfterExit = states.length;
  const readsAtExit = reads.length;
  ptys[0]!.emit('output that arrives after the exit');
  await tick(5000);
  assert.deepEqual([states.length, reads.length], [sentAfterExit, readsAtExit], 'an ended Shell is not read');

  let answer: (read: Awaited<ReturnType<ForegroundReader>>) => void = () => undefined;
  const closing = shellHarness(() => new Promise((resolve) => (answer = resolve)));
  const closed = closing.createShell();
  assert.ok(closed.ok);
  closing.manager.refreshEstimates();
  const closeDone = closing.manager.close(closed.session.id);
  closing.ptys[0]!.exit(0);
  await closeDone;
  const sentAtClose = closing.states.length;
  answer({ kind: 'running', name: 'sleep', background: 0 });
  await flush();
  assert.equal(closing.states.length, sentAtClose, 'a read that returns after the tab closed sends no state');

  const terminals = harness({ readForeground: () => Promise.reject(new Error('an agent terminal is never read')) });
  assert.equal(terminals.create().ok, true);
  terminals.advance(5000);
  terminals.manager.refreshEstimates();
  await flush();
});

test('the Shell busy watch asks for a read after activity or while busy, never during a read and never within two seconds of the last', async () => {
  const { ShellBusyWatch, SHELL_BUSY_READ_GAP_MS } = await import('../src/main/shellBusyWatch.ts');
  assert.equal(SHELL_BUSY_READ_GAP_MS, 2000);
  const watch = new ShellBusyWatch();
  assert.equal(watch.readIsDue(0, false), true);
  watch.readStarted(0);
  assert.equal(watch.readIsDue(5000, true), false, 'a read is running');
  watch.readFinished();
  assert.equal(watch.readIsDue(5000, false), false, 'nothing happened since the read');
  assert.equal(watch.readIsDue(1999, true), false);
  assert.equal(watch.readIsDue(2000, true), true);
  watch.noteActivity();
  assert.equal(watch.readIsDue(1999, false), false);
  assert.equal(watch.readIsDue(2000, false), true);
  watch.readStarted(2000);
  watch.readFinished();
  assert.equal(watch.readIsDue(9000, false), false);
});

test('an ended Shell starts again in its own tab: same id and label, a new login shell in the given folder, open state, and it reads as busy again', async () => {
  let foreground: Awaited<ReturnType<ForegroundReader>> = { kind: 'idle' };
  const { manager, ptys, states, data, createShell, advance } = shellHarness(() => Promise.resolve(foreground));
  const shell = createShell();
  assert.ok(shell.ok);
  const id = shell.session.id;
  const again = { sessionId: id, worktreeId: 'w1', shellPath: '/bin/zsh', cwd: '/repos/scratch', env: ENV, cols: 90, rows: 30 };

  assert.deepEqual(manager.restartShell(again), { ok: false, error: 'This session cannot be resumed' }, 'a live Shell is not started twice');
  assert.equal(ptys.length, 1);

  ptys[0]!.exit(3);
  assert.deepEqual(manager.restartShell({ ...again, sessionId: 'unknown' }), { ok: false, error: 'This session cannot be resumed' });
  assert.deepEqual(manager.restartShell({ ...again, worktreeId: 'w2' }), { ok: false, error: 'This session cannot be resumed' }, 'the worktree must be the tab’s own');
  assert.equal(ptys.length, 1);

  const restarted = manager.restartShell(again);
  assert.ok(restarted.ok);
  assert.deepEqual([restarted.session.id, restarted.session.label, restarted.session.kind, restarted.session.state], [id, shell.session.label, 'shell', { phase: 'open' }]);
  assert.equal(ptys.length, 2);
  assert.deepEqual([ptys[1]!.file, ptys[1]!.args, ptys[1]!.options.cwd, ptys[1]!.options.cols, ptys[1]!.options.rows], ['/bin/zsh', ['-l'], '/repos/scratch', 90, 30]);
  assert.deepEqual(states.slice(-2), [[id, { phase: 'ended', exitCode: 3 }], [id, { phase: 'open' }]]);
  assert.equal(manager.views().length, 1);

  ptys[1]!.emit('again % ');
  assert.equal(data.at(-1)![1], 'again % ');
  foreground = { kind: 'running', name: 'top', background: 0 };
  advance(2000);
  manager.refreshEstimates();
  await flush();
  assert.deepEqual(manager.views()[0]!.state, { phase: 'open', busy: true });
  ptys[1]!.exit(0);
  assert.deepEqual(manager.views()[0]!.state, { phase: 'ended', exitCode: 0 });

  const terminals = harness();
  const terminal = terminals.create();
  assert.ok(terminal.ok);
  terminals.ptys[0]!.exit(0);
  assert.deepEqual(terminals.manager.restartShell({ ...again, sessionId: terminal.session.id }), { ok: false, error: 'This session cannot be resumed' }, 'an agent terminal is never restarted as a shell');
});

test('an ended Shell is not started again at the session cap or while quitting, a start that fails sends the error state, and each start is logged', async () => {
  const { manager, ptys, logs, createShell } = shellHarness();
  const first = createShell();
  assert.ok(first.ok);
  const again = { sessionId: first.session.id, worktreeId: 'w1', shellPath: '/bin/zsh', cwd: '/repos/scratch', env: ENV, cols: 80, rows: 24 };
  ptys[0]!.exit(0);
  await flush();
  for (let count = 0; count < 8; count += 1) assert.equal(createShell().ok, true);
  assert.deepEqual(manager.restartShell(again), { ok: false, error: 'Session cap reached (8/8 running)' });
  assert.equal(ptys.length, 9);
  ptys[8]!.exit(0);
  await flush();
  assert.equal(manager.restartShell(again).ok, true, 'seven running leaves room for one');
  assert.deepEqual(logs.at(-1), ['shell.restarted', { sessionId: first.session.id, cwd: '/repos/scratch', started: true }]);

  ptys[9]!.exit(0);
  await manager.closeAll();
  const refused = manager.restartShell(again);
  assert.deepEqual([refused.ok, ptys.length], [false, 10], 'nothing starts while the app quits');
  assert.match(refused.ok ? '' : refused.error, /quit/i);

  let spawnFails = false;
  const sent: Array<[string, SessionState]> = [];
  const failing: FakePty[] = [];
  const logged: Array<[string, Record<string, unknown> | undefined]> = [];
  const fragile = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        if (spawnFails) throw new Error('no pty');
        const pty = new FakePty(7700 + failing.length, file, args, options);
        failing.push(pty);
        return pty;
      },
      killTree: (target): Promise<KillReport> => Promise.resolve({ targets: [target], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => '00000000-0000-4000-8000-000000000077',
      log: (event, fields) => logged.push([event, fields]),
    },
    { data: () => undefined, state: (id, state) => sent.push([id, state]) },
  );
  const shell = fragile.createShell({ worktreeId: 'w1', shellPath: '/bin/zsh', cwd: '/repos/scratch', env: ENV, cols: 80, rows: 24 });
  assert.ok(shell.ok);
  failing[0]!.exit(0);
  await flush();
  spawnFails = true;
  const failed = fragile.restartShell({ ...again, sessionId: shell.session.id });
  assert.ok(failed.ok);
  assert.deepEqual(failed.session.state, { phase: 'error', message: 'no pty' });
  assert.deepEqual(sent.at(-1), [shell.session.id, { phase: 'error', message: 'no pty' }], 'the tab is told the start failed');
  assert.deepEqual(logged.at(-1), ['shell.restarted', { sessionId: shell.session.id, cwd: '/repos/scratch', started: false }]);
  assert.deepEqual(fragile.restartShell({ ...again, sessionId: shell.session.id }), { ok: false, error: 'This session cannot be resumed' }, 'a Shell that failed to start is closed, not started again');
});

test('a Shell started again is read at once: the two seconds since the ended shell’s last read do not hold the new shell’s first read back', async () => {
  const reads: number[] = [];
  const { manager, ptys, createShell } = shellHarness((pid) => {
    reads.push(pid);
    return Promise.resolve({ kind: 'running', name: 'top', background: 0 });
  });
  const shell = createShell();
  assert.ok(shell.ok);
  manager.refreshEstimates();
  await flush();
  assert.deepEqual(reads, [ptys[0]!.pid]);
  ptys[0]!.exit(0);
  await flush();

  assert.equal(manager.restartShell({ sessionId: shell.session.id, worktreeId: 'w1', shellPath: '/bin/zsh', cwd: '/repos/scratch', env: ENV, cols: 80, rows: 24 }).ok, true);
  manager.refreshEstimates();
  await flush();
  assert.deepEqual(reads, [ptys[0]!.pid, ptys[1]!.pid], 'no time has passed since the first read');
  assert.deepEqual(manager.views()[0]!.state, { phase: 'open', busy: true });
});

test('a chat signs the progress notes it adds with its own tab name, in its own worktree, and a Codex chat is told the notes file of its worktree', () => {
  const chats = fakeChatStarter(7500);
  const codexRequests: CodexSessionRequest[] = [];
  const calls: string[] = [];
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: () => assert.fail('no terminal'),
      killTree: (target): Promise<KillReport> => Promise.resolve({ targets: [target], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => undefined,
      startChat: chats.starter,
      startCodex: (request) => {
        codexRequests.push(request);
        return { items: () => [], delivery: () => EMPTY_DELIVERY, close: () => undefined } as unknown as Transcript;
      },
      progress: {
        view: (worktreeId) => {
          calls.push(`view ${worktreeId}`);
          return { kind: 'read', notes: [], file: `/data/progress/${worktreeId}.md` };
        },
        add: (worktreeId, who, text) => {
          calls.push(`add ${worktreeId} ${who}: ${text}`);
          return { ok: true };
        },
        file: (worktreeId) => (worktreeId === 'w1' ? '/data/progress/f0bc43e8d428ce97.md' : null),
      },
    },
    { data: () => undefined, state: () => undefined },
  );
  for (const worktreeId of ['w1', 'w1', 'w2']) manager.createChat({ worktreeId, cwd: `/repos/${worktreeId}`, claudePath: '/Users/owner/.local/bin/claude', env: ENV });
  const progressOf = (index: number) => chats.started[index]!.query.request.progress!;
  progressOf(1).add('second chat in w1');
  progressOf(2).add('first chat in w2');
  assert.deepEqual(progressOf(0).read(), { kind: 'read', notes: [], file: '/data/progress/w1.md' });
  assert.deepEqual(calls, ['add w1 Chat 2: second chat in w1', 'add w2 Chat 1: first chat in w2', 'view w1']);

  manager.createCodexChat({ worktreeId: 'w1', cwd: '/repos/w1', codexPath: '/opt/homebrew/bin/codex', env: ENV });
  manager.createCodexChat({ worktreeId: 'w9', cwd: '/repos/w9', codexPath: '/opt/homebrew/bin/codex', env: ENV });
  assert.equal(codexRequests[0]?.progressFile, '/data/progress/f0bc43e8d428ce97.md');
  assert.equal('progressFile' in codexRequests[1]!, false);
  assert.equal(codexRequests[0]?.env, ENV);
});

test('without progress notes a chat gets no progress tools and a Codex chat no notes file', () => {
  const chats = fakeChatStarter(7600);
  const codexRequests: CodexSessionRequest[] = [];
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: () => assert.fail('no terminal'),
      killTree: (target): Promise<KillReport> => Promise.resolve({ targets: [target], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => undefined,
      startChat: chats.starter,
      startCodex: (request) => {
        codexRequests.push(request);
        return { items: () => [], delivery: () => EMPTY_DELIVERY, close: () => undefined } as unknown as Transcript;
      },
    },
    { data: () => undefined, state: () => undefined },
  );
  manager.createChat({ worktreeId: 'w1', cwd: '/repos/w1', claudePath: '/Users/owner/.local/bin/claude', env: ENV });
  manager.createCodexChat({ worktreeId: 'w1', cwd: '/repos/w1', codexPath: '/opt/homebrew/bin/codex', env: ENV });
  assert.equal('progress' in chats.started[0]!.query.request, false);
  assert.equal('progressFile' in codexRequests[0]!, false);
});
