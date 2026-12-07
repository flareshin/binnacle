import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { SessionState } from '../src/shared/ipc.ts';
import type { GateDetection } from '../src/main/gateCheck.ts';
import { SessionManager } from '../src/main/sessionManager.ts';
import { startSession, type SessionStartDeps } from '../src/main/sessionStart.ts';
import { scanSettings, settingsSources, watchSettings } from '../src/main/settingsEnv.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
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
  const policy = () => ({ userFiles: [path.join(options.userDir, 'settings.json')], confirmedPluginDirs: null });
  const ptys: FakePty[] = [];
  const killed: number[] = [];
  const states: Array<[string, SessionState]> = [];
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
      watchSettings: (files, onFinding) => watchSettings(files, policy, onFinding, { intervalMs: options.watchMs ?? 20 }),
    },
    { data: () => {}, state: (id, state) => states.push([id, state]) },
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
  return { sessions, ptys, killed, states, events, deps };
}

const request = (cwd: string) => ({ worktreeId: 'w1', cwd, claudePath: '/bin/claude', env: ENV, cols: 80, rows: 24 });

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
