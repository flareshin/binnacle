import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { spawnNodePty } from '../src/main/nodePty.ts';
import { osProcessControl } from '../src/main/processControl.ts';
import { killSessionTree, sessionTree } from '../src/main/processTree.ts';
import { SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';

const FAKE_CLAUDE = [
  '#!/bin/sh',
  'sleep 300 &',
  "/usr/bin/perl -e 'use POSIX; POSIX::setsid(); sleep 300' &",
  'echo "fake claude $*"',
  'wait',
].join('\n');

function realManager() {
  const output: string[] = [];
  const rootPids: number[] = [];
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        const pty = spawnNodePty(file, args, options);
        rootPids.push(pty.pid);
        return pty;
      },
      killTree: (pid) => killSessionTree(pid, osProcessControl),
      now: () => performance.now(),
      newSessionId: randomUUID,
      log: () => {},
    },
    { data: (_id, data) => output.push(data), state: () => {} },
  );
  return { manager, output, rootPids };
}

async function liveTree(rootPid: number, count: number): Promise<number[]> {
  for (let attempt = 0; attempt < 150; attempt++) {
    const tree = sessionTree(await osProcessControl.list(), rootPid);
    if (tree.length >= count) return tree.map((row) => row.pid);
    await sleep(20);
  }
  throw new Error(`session tree of ${rootPid} never reached ${count} processes`);
}

async function survivors(pids: number[]): Promise<number[]> {
  return (await osProcessControl.list()).filter((row) => pids.includes(row.pid)).map((row) => row.pid);
}

test('closing a real PTY session and quitting leave no child of the fake claude alive', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-session-kill-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claude = path.join(dir, 'claude');
  writeFileSync(claude, FAKE_CLAUDE);
  chmodSync(claude, 0o755);
  const env = buildSpawnEnv({ home: os.homedir(), user: os.userInfo().username, shell: '/bin/zsh', tmpdir: os.tmpdir() }, {}, []);
  const { manager, output, rootPids } = realManager();
  t.after(() => manager.closeAll());
  const request = { worktreeId: 'w1', cwd: dir, claudePath: claude, env, cols: 80, rows: 24 };

  const closed = manager.create(request);
  const quitA = manager.create(request);
  const quitB = manager.create(request);
  assert.ok(closed.ok && quitA.ok && quitB.ok);

  assert.equal(rootPids.length, 3);
  const trees = await Promise.all(rootPids.map((rootPid) => liveTree(rootPid, 3)));
  const everyPid = trees.flat();
  assert.ok(everyPid.length >= 9, `expected 3 trees of 3, got ${everyPid.length}`);

  await manager.close(closed.session.id);
  assert.deepEqual(await survivors(trees[0]!), []);
  assert.equal((await survivors(trees[1]!)).length, trees[1]!.length);

  await manager.closeAll();
  assert.deepEqual(await survivors(everyPid), []);
  assert.match(output.join(''), /fake claude --session-id [0-9a-f-]{36}/);
});

test('a fake claude that exits on its own leaves no HUP-ignoring child alive', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-session-exit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claude = path.join(dir, 'claude');
  writeFileSync(claude, ['#!/bin/sh', "(trap '' HUP; exec sleep 300) &", 'echo "child $!"', 'sleep 0.3', 'exit 0'].join('\n'));
  chmodSync(claude, 0o755);
  const env = buildSpawnEnv({ home: os.homedir(), user: os.userInfo().username, shell: '/bin/zsh', tmpdir: os.tmpdir() }, {}, []);
  const { manager, output } = realManager();
  t.after(() => manager.closeAll());
  const created = manager.create({ worktreeId: 'w1', cwd: dir, claudePath: claude, env, cols: 80, rows: 24 });
  assert.ok(created.ok);

  let child: number | null = null;
  for (let attempt = 0; attempt < 150 && child === null; attempt++) {
    const match = /child (\d+)/.exec(output.join(''));
    child = match ? Number(match[1]) : null;
    if (child === null) await sleep(20);
  }
  assert.ok(child !== null, 'fake claude never printed its child pid');
  t.after(() => {
    try {
      process.kill(child!, 'SIGKILL');
    } catch {}
  });
  for (let attempt = 0; attempt < 150 && manager.views()[0]?.state.phase !== 'ended'; attempt++) await sleep(20);
  assert.equal(manager.views()[0]?.state.phase, 'ended');
  for (let attempt = 0; attempt < 150 && (await survivors([child])).length > 0; attempt++) await sleep(20);
  assert.deepEqual(await survivors([child]), []);
});
