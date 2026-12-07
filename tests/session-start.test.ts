import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { SessionState } from '../src/shared/ipc.ts';
import type { GateDetection } from '../src/main/gateCheck.ts';
import { SESSION_CAP, SessionManager } from '../src/main/sessionManager.ts';
import { CHAT_HOOKS_UNPROVEN, startSession, type SessionStartDeps } from '../src/main/sessionStart.ts';
import { scanSettings, settingsSources, watchSettings } from '../src/main/settingsEnv.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { fakeChatStarter } from './helpers/fakeChat.ts';
import { FakePty } from './helpers/fakePty.ts';

const ENV = buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);

function worktreeDir(t: test.TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-start-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const userDir = path.join(dir, 'home', '.claude');
  const worktree = path.join(dir, 'wt');
  mkdirSync(userDir, { recursive: true });
  mkdirSync(worktree);
  const local = path.join(worktree, '.claude', 'settings.local.json');
  const writeLocal = (settings: unknown) => {
    mkdirSync(path.dirname(local), { recursive: true });
    writeFileSync(local, JSON.stringify(settings));
  };
  return { userDir, worktree, local, writeLocal };
}

function harness(options: { isPackaged: boolean; gate: GateDetection; userDir: string; watchMs?: number }) {
  const policy = () => ({ userFiles: [path.join(options.userDir, 'settings.json')], confirmedPluginDirs: null, confirmedCredentialHelpers: [] });
  const ptys: FakePty[] = [];
  const chats = fakeChatStarter(6000);
  const killed: number[] = [];
  const states: Array<[string, SessionState]> = [];
  const settingsChanges: Array<[string, string]> = [];
  const events: string[] = [];
  let nextId = 0;
  const sessions = new SessionManager(
    {
      spawnPty: (file, args, spawnOptions) => {
        events.push('spawn');
        const pty = new FakePty(5000 + ptys.length, file, args, spawnOptions);
        ptys.push(pty);
        return pty;
      },
      killTree: async (pid) => {
        killed.push(pid);
        return { targets: [pid], escalated: false, survivors: [] };
      },
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => {},
      watchSettings: (files, handlers) => watchSettings(files, policy, handlers, { intervalMs: options.watchMs ?? 20 }),
      startChat: chats.starter,
    },
    { data: () => {}, state: (id, state) => states.push([id, state]), permissionsOrHooksChanged: (id, file) => settingsChanges.push([id, file]) },
  );
  const deps: SessionStartDeps = {
    isPackaged: options.isPackaged,
    detectGate: async () => {
      events.push('gate');
      return options.gate;
    },
    settingsFiles: (cwd) => settingsSources([options.userDir], cwd),
    scanSettings: (files) => {
      events.push('scan');
      return scanSettings(files, policy());
    },
    sessions,
    log: () => {},
  };
  return { sessions, ptys, chats, killed, states, settingsChanges, events, deps };
}

const request = (cwd: string, kind: 'terminal' | 'chat' = 'terminal') => ({ worktreeId: 'w1', kind, cwd, claudePath: '/bin/claude', env: ENV, cols: 80, rows: 24 });

test('a dev build refuses gated and unknown repos and spawns nothing', async (t) => {
  const dir = worktreeDir(t);
  for (const gate of [{ kind: 'gated' }, { kind: 'unknown', detail: 'exit 2: usage' }] as GateDetection[]) {
    const { ptys, deps } = harness({ isPackaged: false, gate, userDir: dir.userDir });
    const result = await startSession(deps, request(dir.worktree));
    assert.ok(result.ok);
    assert.equal(result.session.state.phase, 'refused');
    assert.deepEqual(result.session.state, {
      phase: 'refused',
      refusal: { kind: 'dev_build', gate: gate.kind, detail: gate.kind === 'unknown' ? 'exit 2: usage' : "this repo is in keel's registry" },
    });
    assert.equal(ptys.length, 0);
  }
});

test('a dev build hosts ungated repos and a packaged build hosts gated and unknown ones', async (t) => {
  const dir = worktreeDir(t);
  const cases: Array<[boolean, GateDetection]> = [
    [false, { kind: 'ungated' }],
    [true, { kind: 'gated' }],
    [true, { kind: 'unknown', detail: 'keel not found' }],
  ];
  for (const [isPackaged, gate] of cases) {
    const { sessions, ptys, deps } = harness({ isPackaged, gate, userDir: dir.userDir });
    const result = await startSession(deps, request(dir.worktree));
    assert.ok(result.ok);
    assert.equal(result.session.state.phase, 'starting');
    assert.equal(ptys.length, 1);
    await sessions.closeAll();
  }
});

test('a forbidden env in settings.local.json refuses the start with its file and variable', async (t) => {
  const dir = worktreeDir(t);
  dir.writeLocal({ env: { NODE_OPTIONS: '--require /tmp/evil.js' } });
  const { ptys, events, deps } = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir: dir.userDir });
  const result = await startSession(deps, request(dir.worktree));
  assert.ok(result.ok);
  assert.deepEqual(result.session.state, {
    phase: 'refused',
    refusal: { kind: 'settings', finding: { kind: 'forbidden_env', file: dir.local, variable: 'NODE_OPTIONS' } },
  });
  assert.equal(ptys.length, 0);
  assert.deepEqual(events, ['gate', 'scan']);
});

test('the gate check runs before the scan, and the spawn follows the scan', async (t) => {
  const dir = worktreeDir(t);
  const { sessions, events, deps } = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir: dir.userDir });
  await startSession(deps, request(dir.worktree));
  assert.deepEqual(events, ['gate', 'scan', 'spawn']);
  await sessions.closeAll();
});

test('a forbidden env written while the session runs stops it, keeps its tab and never restarts it', async (t) => {
  const dir = worktreeDir(t);
  const { sessions, ptys, killed, states, deps } = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir: dir.userDir });
  const result = await startSession(deps, request(dir.worktree));
  assert.ok(result.ok);
  ptys[0]!.emit('trust prompt');
  dir.writeLocal({ env: { DYLD_INSERT_LIBRARIES: '/tmp/x.dylib' } });

  for (let waited = 0; killed.length === 0 && waited < 2000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  const finding = { kind: 'forbidden_env', file: dir.local, variable: 'DYLD_INSERT_LIBRARIES' } as const;
  assert.deepEqual(killed, [ptys[0]!.pid]);
  assert.deepEqual(states.at(-1), [result.session.id, { phase: 'stopped', finding }]);

  ptys[0]!.exit(143);
  assert.deepEqual(sessions.views().map((view) => view.state), [{ phase: 'stopped', finding }]);
  assert.equal(sessions.runningCount(), 0);
  assert.equal(ptys.length, 1);
  sessions.write(result.session.id, 'ignored');
  assert.deepEqual(ptys[0]!.written, []);
});

test('a packaged chat is refused on a gated or unknown repo before any settings scan or spawn, naming the unproven hooks', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  for (const gate of [{ kind: 'gated' }, { kind: 'unknown', detail: 'exit 3' }] as const) {
    const { deps, chats, events } = harness({ isPackaged: true, gate, userDir });
    const result = await startSession(deps, request(worktree, 'chat'));
    assert.ok(result.ok);
    assert.equal(result.session.kind, 'chat');
    assert.deepEqual(result.session.state, { phase: 'refused', refusal: { kind: 'chat_gated', gate: gate.kind, detail: CHAT_HOOKS_UNPROVEN } });
    assert.deepEqual(events, ['gate']);
    assert.equal(chats.started.length, 0);
  }
});

test('a packaged terminal on a gated repo still starts; a chat on an ungated repo starts after the scan', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  const gated = harness({ isPackaged: true, gate: { kind: 'gated' }, userDir });
  assert.equal((await startSession(gated.deps, request(worktree))).ok && gated.ptys.length, 1);
  const ungated = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir });
  t.after(() => Promise.all([gated.sessions.closeAll(), ungated.sessions.closeAll()]));
  const result = await startSession(ungated.deps, request(worktree, 'chat'));
  assert.ok(result.ok);
  assert.deepEqual({ kind: result.session.kind, label: result.session.label }, { kind: 'chat', label: 'Chat 1' });
  assert.deepEqual(ungated.events, ['gate', 'scan']);
  assert.equal(ungated.chats.started.length, 1);
  assert.equal(ungated.chats.started[0]!.request.cwd, worktree);
});

test('a forbidden settings env refuses a chat at start and stops a running chat, killing its process group', async (t) => {
  const { userDir, worktree, writeLocal } = worktreeDir(t);
  writeLocal({ env: { NODE_OPTIONS: '--require x' } });
  const refused = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir });
  const result = await startSession(refused.deps, request(worktree, 'chat'));
  assert.ok(result.ok);
  assert.equal(result.session.state.phase, 'refused');
  assert.equal(refused.chats.started.length, 0);

  writeLocal({});
  const running = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir, watchMs: 10 });
  t.after(() => running.sessions.closeAll());
  const started = await startSession(running.deps, request(worktree, 'chat'));
  assert.ok(started.ok);
  writeLocal({ env: { HOME: '/tmp/evil' } });
  await waitUntil(() => running.states.some(([, state]) => state.phase === 'stopped'));
  assert.deepEqual(running.states.at(-1)?.[1], { phase: 'stopped', finding: { kind: 'forbidden_env', file: path.join(worktree, '.claude', 'settings.local.json'), variable: 'HOME' } });
  await waitUntil(() => running.killed.length > 0);
  assert.deepEqual(running.killed, [6000]);
  assert.equal(running.chats.started[0]!.query.closed, 1);
});

async function waitUntil(condition: () => boolean): Promise<void> {
  for (let waited = 0; waited < 2000 && !condition(); waited += 10) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(condition(), 'condition not reached in 2 s');
}

test('chats share the session cap with terminals, list their pid as a live root, and close by killing their process group', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  const { sessions, deps, killed, chats } = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir });
  t.after(() => sessions.closeAll());
  const chat = await startSession(deps, request(worktree, 'chat'));
  assert.ok(chat.ok);
  assert.deepEqual(sessions.liveRoots(), [{ sessionId: chat.session.id, label: 'Chat 1', pid: 6000 }]);
  for (let index = 1; index < SESSION_CAP; index++) assert.ok((await startSession(deps, request(worktree))).ok);
  assert.deepEqual(await startSession(deps, request(worktree, 'chat')), { ok: false, error: `Session cap reached (${SESSION_CAP}/${SESSION_CAP} running)` });
  await sessions.close(chat.session.id);
  assert.deepEqual(killed, [6000]);
  assert.equal(chats.started[0]!.query.closed, 1);
  assert.equal(sessions.isRunning(chat.session.id), false);
});

test('a permissions or hooks change in local settings flags a running terminal and chat without stopping either', async (t) => {
  const { userDir, worktree, local, writeLocal } = worktreeDir(t);
  writeLocal({ permissions: { allow: ['Read'] } });
  const run = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir, watchMs: 10 });
  t.after(() => run.sessions.closeAll());
  const terminal = await startSession(run.deps, request(worktree));
  const chat = await startSession(run.deps, request(worktree, 'chat'));
  assert.ok(terminal.ok && chat.ok);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(run.settingsChanges, []);

  writeLocal({ permissions: { allow: ['Read', 'Bash'] }, hooks: { PreToolUse: [] } });
  await waitUntil(() => run.settingsChanges.length === 2);
  assert.deepEqual(new Set(run.settingsChanges), new Set([[terminal.session.id, local], [chat.session.id, local]]));
  assert.deepEqual(run.killed, []);
  assert.equal(run.sessions.isRunning(terminal.session.id), true);
  assert.equal(run.sessions.isRunning(chat.session.id), true);
  assert.equal(run.states.some(([, state]) => state.phase === 'stopped'), false);

  writeLocal({ permissions: { allow: ['Read', 'Bash'] }, env: { NODE_OPTIONS: '--require x' } });
  await waitUntil(() => run.killed.length === 2);
  assert.equal(run.sessions.runningCount(), 0);
});
