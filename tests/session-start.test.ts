import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { SessionState } from '../src/shared/ipc.ts';
import type { GateDetection } from '../src/main/gateCheck.ts';
import type { GatedRegistry } from '../src/main/gatedRegistry.ts';
import { SESSION_CAP, SessionManager } from '../src/main/sessionManager.ts';
import { startSession, type SessionStartDeps } from '../src/main/sessionStart.ts';
import { hooksDisabledIn, scanSettings, settingsSources, watchSettings } from '../src/main/settingsEnv.ts';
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
  writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'keel@keel': true } }));
  mkdirSync(worktree);
  const local = path.join(worktree, '.claude', 'settings.local.json');
  const writeLocal = (settings: unknown) => {
    mkdirSync(path.dirname(local), { recursive: true });
    writeFileSync(local, JSON.stringify(settings));
  };
  return { userDir, worktree, local, writeLocal };
}

interface KeelLess {
  registry: GatedRegistry;
  origin: string | null;
}

function harness(options: { isPackaged: boolean; gate: GateDetection; userDir: string; watchMs?: number; keelLess?: KeelLess }) {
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
      watchSettings: (files, handlers, scope) =>
        watchSettings(files, policy, handlers, { intervalMs: options.watchMs ?? 20, keelPluginFiles: scope.keelPluginFiles, keelUserSettingsFile: scope.keelUserSettingsFile }),
      startChat: chats.starter,
    },
    { data: () => {}, state: (id, state) => states.push([id, state]), permissionsOrHooksChanged: (id, file) => settingsChanges.push([id, file]) },
  );
  const deps: SessionStartDeps = {
    isPackaged: options.isPackaged,
    keelAbsence: async () => {
      events.push('keel');
      return options.keelLess === undefined ? null : { cause: 'not_installed', detail: 'keel CLI' };
    },
    readRegistry: () => {
      events.push('registry');
      return options.keelLess?.registry ?? { kind: 'none' };
    },
    originKey: async () => {
      events.push('origin');
      return options.keelLess?.origin ?? null;
    },
    detectGate: async () => {
      events.push('gate');
      return options.gate;
    },
    settingsFiles: (cwd) => settingsSources([options.userDir], cwd),
    keelUserSettingsFile: () => path.join(options.userDir, 'settings.json'),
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
  assert.deepEqual(events, ['keel', 'gate', 'scan']);
});

test('the gate check runs before the scan, and the spawn follows the scan', async (t) => {
  const dir = worktreeDir(t);
  const { sessions, events, deps } = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir: dir.userDir });
  await startSession(deps, request(dir.worktree));
  assert.deepEqual(events, ['keel', 'gate', 'scan', 'spawn']);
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

test('a packaged chat on a gated or unknown repo starts like a terminal does, after the settings scan; a dev build still refuses it', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  for (const gate of [{ kind: 'gated' }, { kind: 'unknown', detail: 'exit 3' }] as const) {
    const packaged = harness({ isPackaged: true, gate, userDir });
    t.after(() => packaged.sessions.closeAll());
    const result = await startSession(packaged.deps, request(worktree, 'chat'));
    assert.ok(result.ok);
    assert.equal(result.session.kind, 'chat');
    assert.equal(result.session.state.phase, 'waiting');
    assert.deepEqual(packaged.events, ['keel', 'gate', 'scan']);
    assert.equal(packaged.chats.started.length, 1);

    const dev = harness({ isPackaged: false, gate, userDir });
    const refused = await startSession(dev.deps, request(worktree, 'chat'));
    assert.ok(refused.ok);
    assert.equal(refused.session.state.phase === 'refused' && refused.session.state.refusal.kind, 'dev_build');
    assert.equal(dev.chats.started.length, 0);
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
  assert.deepEqual(ungated.events, ['keel', 'gate', 'scan']);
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

const LISTED: KeelLess = { registry: { kind: 'rows', keys: ['acme/app'] }, origin: 'acme/app' };
const BUILDS_AND_KINDS: Array<[boolean, 'terminal' | 'chat']> = [
  [true, 'terminal'],
  [true, 'chat'],
  [false, 'terminal'],
  [false, 'chat'],
];

test('a keel absence refuses a packaged terminal in a listed repo even where the keel gate says gated (unit; the end-to-end hole test is in controller.test.ts)', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  const { deps, ptys, events, sessions } = harness({ isPackaged: true, gate: { kind: 'gated' }, userDir, keelLess: LISTED });
  t.after(() => sessions.closeAll());
  const result = await startSession(deps, request(worktree));
  assert.ok(result.ok);
  assert.deepEqual(result.session.state, { phase: 'refused', refusal: { kind: 'keel_missing', cause: 'not_installed', causeDetail: 'keel CLI', reason: 'listed', detail: 'acme/app' } });
  assert.equal(ptys.length, 0);
  assert.deepEqual(events, ['keel', 'registry', 'origin']);
});

test('keel missing with a listed repo: no terminal or chat starts, packaged or dev, and nothing is scanned or spawned', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  for (const [isPackaged, kind] of BUILDS_AND_KINDS) {
    const { deps, ptys, chats, events, sessions } = harness({ isPackaged, gate: { kind: 'ungated' }, userDir, keelLess: LISTED });
    t.after(() => sessions.closeAll());
    const result = await startSession(deps, request(worktree, kind));
    assert.ok(result.ok);
    assert.deepEqual(result.session.state, { phase: 'refused', refusal: { kind: 'keel_missing', cause: 'not_installed', causeDetail: 'keel CLI', reason: 'listed', detail: 'acme/app' } }, `${kind} packaged=${isPackaged}`);
    assert.equal(ptys.length + chats.started.length, 0);
    assert.deepEqual(events, ['keel', 'registry', 'origin']);
  }
});

test('keel missing with no registry: every repo runs, terminal or chat, packaged or dev, without reading the origin or the keel gate', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  for (const [isPackaged, kind] of BUILDS_AND_KINDS) {
    const run = harness({ isPackaged, gate: { kind: 'unknown', detail: 'keel not found' }, userDir, keelLess: { registry: { kind: 'none' }, origin: null } });
    t.after(() => run.sessions.closeAll());
    const result = await startSession(run.deps, request(worktree, kind));
    assert.ok(result.ok);
    assert.notEqual(result.session.state.phase, 'refused', `${kind} packaged=${isPackaged}`);
    assert.equal(run.ptys.length + run.chats.started.length, 1);
    assert.deepEqual(run.events.filter((event) => event !== 'spawn'), ['keel', 'registry', 'scan']);
  }
});

test('keel missing with a registry that does not list the repo: it runs, packaged or dev', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  for (const [isPackaged, kind] of BUILDS_AND_KINDS) {
    const run = harness({ isPackaged, gate: { kind: 'gated' }, userDir, keelLess: { registry: LISTED.registry, origin: 'team/tool' } });
    t.after(() => run.sessions.closeAll());
    const result = await startSession(run.deps, request(worktree, kind));
    assert.ok(result.ok);
    assert.notEqual(result.session.state.phase, 'refused', `${kind} packaged=${isPackaged}`);
    assert.equal(run.ptys.length + run.chats.started.length, 1);
  }
});

test('keel missing with a broken registry refuses every repo, listed or not', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  for (const [isPackaged, kind] of BUILDS_AND_KINDS) {
    const run = harness({ isPackaged, gate: { kind: 'ungated' }, userDir, keelLess: { registry: { kind: 'broken', detail: 'the first line does not start with origin' }, origin: 'team/tool' } });
    t.after(() => run.sessions.closeAll());
    const result = await startSession(run.deps, request(worktree, kind));
    assert.ok(result.ok);
    assert.deepEqual(result.session.state, {
      phase: 'refused',
      refusal: { kind: 'keel_missing', cause: 'not_installed', causeDetail: 'keel CLI', reason: 'registry_broken', detail: 'the first line does not start with origin' },
    });
    assert.equal(run.ptys.length + run.chats.started.length, 0);
    assert.deepEqual(run.events, ['keel', 'registry']);
  }
});

test('keel missing with registry rows and an origin that cannot be read refuses that worktree', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  const run = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir, keelLess: { registry: LISTED.registry, origin: null } });
  t.after(() => run.sessions.closeAll());
  const result = await startSession(run.deps, request(worktree));
  assert.ok(result.ok);
  assert.deepEqual(result.session.state, {
    phase: 'refused',
    refusal: { kind: 'keel_missing', cause: 'not_installed', causeDetail: 'keel CLI', reason: 'origin_unknown', detail: 'the origin remote could not be read' },
  });
  assert.equal(run.ptys.length, 0);
});

test('keel present: the registry and origin are not read and the keel gate decides as before', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  const dev = harness({ isPackaged: false, gate: { kind: 'gated' }, userDir });
  t.after(() => dev.sessions.closeAll());
  const result = await startSession(dev.deps, request(worktree));
  assert.ok(result.ok);
  assert.equal(result.session.state.phase === 'refused' && result.session.state.refusal.kind, 'dev_build');
  assert.deepEqual(dev.events, ['keel', 'gate']);
});

test('a session admitted with keel present stops when a project or local file disables keel@keel mid-session', async (t) => {
  for (const file of ['settings.json', 'settings.local.json']) {
    const { userDir, worktree } = worktreeDir(t);
    for (const [kind, gate] of [['terminal', { kind: 'gated' }], ['chat', { kind: 'ungated' }], ['chat', { kind: 'gated' }]] as const) {
      const run = harness({ isPackaged: true, gate, userDir });
      t.after(() => run.sessions.closeAll());
      const result = await startSession(run.deps, request(worktree, kind));
      assert.ok(result.ok);
      assert.notEqual(result.session.state.phase, 'refused');
      const target = path.join(worktree, '.claude', file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, JSON.stringify({ enabledPlugins: { 'keel@keel': false } }));
      await waitUntil(() => run.states.some(([, state]) => state.phase === 'stopped'));
      const stopped = run.states.find(([, state]) => state.phase === 'stopped')![1];
      assert.deepEqual(stopped, { phase: 'stopped', finding: { kind: 'keel_plugin_disabled', file: target } }, `${file} ${kind}`);
      rmSync(target);
    }
  }
});

test('a session admitted with keel present stops when the user, project or local file sets disableAllHooks mid-session', async (t) => {
  for (const source of ['user', 'settings.json', 'settings.local.json'] as const) {
    for (const kind of ['terminal', 'chat'] as const) {
      const { userDir, worktree } = worktreeDir(t);
      const run = harness({ isPackaged: true, gate: { kind: 'gated' }, userDir });
      t.after(() => run.sessions.closeAll());
      const result = await startSession(run.deps, request(worktree, kind));
      assert.ok(result.ok);
      assert.notEqual(result.session.state.phase, 'refused');
      const target = source === 'user' ? path.join(userDir, 'settings.json') : path.join(worktree, '.claude', source);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, JSON.stringify({ enabledPlugins: { 'keel@keel': true }, disableAllHooks: true }));
      await waitUntil(() => run.states.some(([, state]) => state.phase === 'stopped'));
      assert.deepEqual(run.states.find(([, state]) => state.phase === 'stopped')![1], { phase: 'stopped', finding: { kind: 'hooks_disabled', file: target } }, `${source} ${kind}`);
    }
  }
});

test('the watcher leaves disableAllHooks alone when keel is not watched, and reads only values other than false as on', () => {
  const settings = new Map<string, unknown>([
    ['/u/settings.json', { disableAllHooks: false }],
    ['/w/.claude/settings.json', { disableAllHooks: 'false' }],
    ['/w/.claude/settings.local.json', { hooks: {} }],
  ]);
  const read = (file: string) => (settings.has(file) ? JSON.stringify(settings.get(file)) : null);
  const files = [...settings.keys()];
  assert.equal(hooksDisabledIn(files, read), null);
  settings.set('/w/.claude/settings.local.json', { disableAllHooks: 'yes' });
  assert.equal(hooksDisabledIn(files, read), '/w/.claude/settings.local.json');

  const findings: unknown[] = [];
  const policy = () => ({ userFiles: ['/u/settings.json'], confirmedPluginDirs: null, confirmedCredentialHelpers: [] });
  const stop = watchSettings(files, policy, { finding: (finding) => findings.push(finding), permissionsOrHooksChanged: () => {} }, { read, signature: () => 'same' });
  stop();
  assert.deepEqual(findings, []);
});

test('enabling keel@keel or another plugin in a project file does not stop a session', async (t) => {
  const { userDir, worktree, writeLocal } = worktreeDir(t);
  const run = harness({ isPackaged: true, gate: { kind: 'gated' }, userDir });
  t.after(() => run.sessions.closeAll());
  const result = await startSession(run.deps, request(worktree));
  assert.ok(result.ok);
  writeLocal({ enabledPlugins: { 'keel@keel': true, 'other@market': false } });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(run.states.some(([, state]) => state.phase === 'stopped'), false);
  assert.equal(run.killed.length, 0);
});

test('a session admitted without keel is not stopped by a keel disable already in its project file', async (t) => {
  const { userDir, worktree, writeLocal } = worktreeDir(t);
  writeLocal({ enabledPlugins: { 'keel@keel': false } });
  const run = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir, keelLess: { registry: { kind: 'none' }, origin: null } });
  t.after(() => run.sessions.closeAll());
  const result = await startSession(run.deps, request(worktree));
  assert.ok(result.ok);
  assert.notEqual(result.session.state.phase, 'refused');
  writeLocal({ enabledPlugins: { 'keel@keel': false }, permissions: { allow: ['Read'] } });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(run.states.some(([, state]) => state.phase === 'stopped'), false);
});

test('a session admitted with keel present stops when the user settings change keel@keel from true to anything else', async (t) => {
  for (const [name, settings] of [
    ['false', { enabledPlugins: { 'keel@keel': false } }],
    ['removed', { enabledPlugins: {} }],
    ['not an object', { enabledPlugins: null }],
  ] as const) {
    const { userDir, worktree } = worktreeDir(t);
    const userFile = path.join(userDir, 'settings.json');
    writeFileSync(userFile, JSON.stringify({ enabledPlugins: { 'keel@keel': true } }));
    const run = harness({ isPackaged: true, gate: { kind: 'gated' }, userDir });
    t.after(() => run.sessions.closeAll());
    const result = await startSession(run.deps, request(worktree));
    assert.ok(result.ok);
    assert.notEqual(result.session.state.phase, 'refused');
    writeFileSync(userFile, JSON.stringify(settings));
    await waitUntil(() => run.states.some(([, state]) => state.phase === 'stopped'));
    assert.deepEqual(run.states.find(([, state]) => state.phase === 'stopped')![1], { phase: 'stopped', finding: { kind: 'keel_plugin_disabled', file: userFile } }, name);
  }
});

test('a user settings change that keeps keel@keel true, or any change for a session admitted keel-less, does not stop it', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  const userFile = path.join(userDir, 'settings.json');
  writeFileSync(userFile, JSON.stringify({ enabledPlugins: { 'keel@keel': true } }));
  const present = harness({ isPackaged: true, gate: { kind: 'gated' }, userDir });
  t.after(() => present.sessions.closeAll());
  assert.ok((await startSession(present.deps, request(worktree))).ok);
  writeFileSync(userFile, JSON.stringify({ enabledPlugins: { 'keel@keel': true, 'other@market': true } }));
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(present.states.some(([, state]) => state.phase === 'stopped'), false);

  writeFileSync(userFile, '{}');
  const keelLess = harness({ isPackaged: true, gate: { kind: 'ungated' }, userDir, keelLess: { registry: { kind: 'none' }, origin: null } });
  t.after(() => keelLess.sessions.closeAll());
  assert.ok((await startSession(keelLess.deps, request(worktree))).ok);
  writeFileSync(userFile, JSON.stringify({ enabledPlugins: { 'keel@keel': false } }));
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(keelLess.states.some(([, state]) => state.phase === 'stopped'), false);
});

test('the user keel watch has no baseline: a session admitted with keel present stops on the first tick when user keel@keel is already not true', async (t) => {
  const { userDir, worktree } = worktreeDir(t);
  const userFile = path.join(userDir, 'settings.json');
  writeFileSync(userFile, JSON.stringify({ enabledPlugins: { 'keel@keel': false } }));
  const run = harness({ isPackaged: true, gate: { kind: 'gated' }, userDir, watchMs: 60_000 });
  t.after(() => run.sessions.closeAll());
  const result = await startSession(run.deps, request(worktree));
  assert.ok(result.ok);
  await waitUntil(() => run.states.some(([, state]) => state.phase === 'stopped'));
  assert.deepEqual(run.states.find(([, state]) => state.phase === 'stopped')![1], { phase: 'stopped', finding: { kind: 'keel_plugin_disabled', file: userFile } });
});

function scriptedUserFileWatch(t: test.TestContext, script: Array<string | null>) {
  const userFile = '/cfg/settings.json';
  let tick = -1;
  const findings: unknown[] = [];
  const stop = watchSettings(
    [userFile],
    () => ({ userFiles: [userFile], confirmedPluginDirs: null, confirmedCredentialHelpers: [] }),
    { finding: (finding) => findings.push(finding), permissionsOrHooksChanged: () => {} },
    {
      intervalMs: 5,
      keelUserSettingsFile: userFile,
      signature: () => String(++tick),
      read: () => script[Math.min(tick, script.length - 1)] ?? null,
    },
  );
  t.after(stop);
  return { userFile, findings, ticks: () => tick };
}

const KEEL_ON = JSON.stringify({ enabledPlugins: { 'keel@keel': true } });

test('a user settings.json that is briefly empty or missing and then recovers keeps the session running', async (t) => {
  for (const blank of ['', null, '  \n']) {
    const watch = scriptedUserFileWatch(t, [KEEL_ON, blank, KEEL_ON]);
    await waitUntil(() => watch.ticks() >= 6);
    assert.deepEqual(watch.findings, [], JSON.stringify(blank));
  }
});

test('a user settings.json that stays empty or missing stops the session after the same grace as an unreadable file', async (t) => {
  for (const blank of ['', null]) {
    const watch = scriptedUserFileWatch(t, [KEEL_ON, blank]);
    await waitUntil(() => watch.findings.length > 0);
    assert.deepEqual(watch.findings, [{ kind: 'keel_plugin_disabled', file: watch.userFile }], JSON.stringify(blank));
    assert.equal(watch.ticks(), 2, 'stops on the second blank tick');
  }
  const off = scriptedUserFileWatch(t, [KEEL_ON, JSON.stringify({ enabledPlugins: { 'keel@keel': false } })]);
  await waitUntil(() => off.findings.length > 0);
  assert.equal(off.ticks(), 1, 'an explicit non-true value stops at once');
});
