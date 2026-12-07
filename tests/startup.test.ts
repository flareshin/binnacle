import assert from 'node:assert/strict';
import test from 'node:test';
import type { AppSnapshot } from '../src/shared/ipc.ts';
import { servicesWhileStarting, type StartedApp } from '../src/main/startup.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const READY_SNAPSHOT = { loginShell: { status: 'read', shell: '/bin/zsh', startupFiles: 'login only', values: {} } } as unknown as AppSnapshot;

function fakeStarted(calls: string[]): StartedApp {
  return {
    controller: {
      snapshot: () => READY_SNAPSHOT,
      addProjectFrom: async () => ({ ok: false, error: 'Git failed' }),
      createSession: async (worktreeId: string) => {
        calls.push(`createSession ${worktreeId}`);
        return { ok: false, error: 'stub' };
      },
      closeSession: async () => undefined,
      removeProject: async () => undefined,
      listBases: async () => ({ ok: false, error: 'stub' }),
      createWorktree: async () => ({ ok: false, error: 'stub' }),
      removalPlan: async () => ({ ok: false, error: 'stub' }),
      removeWorktree: async () => ({ ok: false, error: 'stub' }),
      confirmDataDirs: () => void calls.push('confirmDataDirs'),
      confirmPluginDirs: async () => true,
      confirmCredentialHelper: async () => true,
    },
    sessions: { write: () => undefined, resize: () => undefined, liveRoots: () => [{ sessionId: 's1', label: 'Agent terminal 1', pid: 4242 }] },
    gate: { snapshot: () => ({ gates: [], queue: [{ chainId: 'rv-1234567890', repo: 'o/r', worktreeIds: [] }] }), refresh: async () => undefined },
    titles: { read: async () => ({ w1: 'keel 업데이트 연동' }) },
  } as unknown as StartedApp;
}

function shell() {
  return {
    isPackaged: true,
    metrics: async () => ({ totalMb: 1, budgetMb: 1536, level: 'normal' as const, app: [], agents: { kind: 'read' as const, mb: 0, processes: [] } }),
    pickFolder: async () => null,
    quit: () => undefined,
    openApproval: async () => ({ ok: true as const }),
  };
}

test('before the runtime is ready the window gets a reading-login-shell snapshot, and session start waits for it', async () => {
  const starting = deferred<StartedApp>();
  const calls: string[] = [];
  const services = servicesWhileStarting(starting.promise, shell());

  const early = services.snapshot();
  assert.deepEqual(early.loginShell, { status: 'reading' });
  assert.equal(early.firstLaunch.dataDirsConfirmed, false);
  assert.deepEqual(early.projects, []);
  assert.deepEqual(early.binaries, []);
  assert.deepEqual(services.gateSnapshot(), { gates: [], queue: [], showUnread: [] });
  assert.deepEqual(await services.worktreeTitles(), {});
  assert.equal(await services.confirmPluginDirs(), false);
  assert.equal(await services.confirmCredentialHelper('apiKeyHelper'), false);
  services.confirmDataDirs();

  let settled = false;
  const created = services.createSession('w1', 80, 24).then((result) => {
    settled = true;
    return result;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  assert.deepEqual(calls, []);

  starting.resolve(fakeStarted(calls));
  assert.deepEqual(await created, { ok: false, error: 'stub' });
  assert.deepEqual(calls, ['createSession w1']);
  assert.equal(services.snapshot(), READY_SNAPSHOT);
  assert.equal(services.gateSnapshot().queue.length, 1);
  assert.deepEqual(await services.worktreeTitles(), { w1: 'keel 업데이트 연동' });
});

test('memory is read with no session roots while starting and with the live session roots once ready', async () => {
  const starting = deferred<StartedApp>();
  const seen: unknown[] = [];
  const services = servicesWhileStarting(starting.promise, { ...shell(), metrics: async (roots) => {
    seen.push(roots);
    return shell().metrics();
  } });
  await services.metrics();
  starting.resolve(fakeStarted([]));
  await starting.promise;
  await services.metrics();
  assert.deepEqual(seen, [[], [{ sessionId: 's1', label: 'Agent terminal 1', pid: 4242 }]]);
});
