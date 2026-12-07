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
      confirmPluginDirs: () => true,
    },
    sessions: { write: () => undefined, resize: () => undefined },
    gate: { snapshot: () => ({ gates: [], queue: [{ chainId: 'rv-1234567890', repo: 'o/r', worktreeIds: [] }] }), refresh: async () => undefined },
  } as unknown as StartedApp;
}

function shell() {
  return {
    isPackaged: true,
    metrics: () => ({ totalMb: 1 }),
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
  assert.deepEqual(services.gateSnapshot(), { gates: [], queue: [] });
  assert.equal(services.confirmPluginDirs('/x'), false);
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
});
