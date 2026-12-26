import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  const hangUps: boolean[] = [];
  const logged: Array<{ event: string; fields: Record<string, unknown> }> = [];
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        const pty = spawnNodePty(file, args, options);
        rootPids.push(pty.pid);
        return pty;
      },
      killTree: (pid, options) => {
        hangUps.push(options.hangUpFirst);
        return killSessionTree(pid, osProcessControl, options);
      },
      now: () => performance.now(),
      newSessionId: randomUUID,
      log: (event, fields) => logged.push({ event, fields }),
    },
    { data: (_id, data) => output.push(data), state: () => {} },
  );
  return { manager, output, rootPids, hangUps, logged };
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
  const { manager, output, rootPids, hangUps } = realManager();
  t.after(() => manager.closeAll());
  const request = { worktreeId: 'w1', cwd: dir, claudePath: claude, env, cols: 80, rows: 24 };

  const closed = manager.start('terminal', request);
  const quitA = manager.start('terminal', request);
  const quitB = manager.start('terminal', request);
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
  assert.deepEqual(hangUps, [false, false, false], 'only a Shell tab is hung up first');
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
  const created = manager.start('terminal', { worktreeId: 'w1', cwd: dir, claudePath: claude, env, cols: 80, rows: 24 });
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

for (const ending of ['closing its tab', 'quitting'] as const) {
  test(`a real zsh keeps its history and a nohup child is gone after ${ending}`, async (t) => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'binnacle-shell-history-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const historyFile = path.join(home, 'history');
    writeFileSync(path.join(home, '.zshrc'), `HISTFILE=${historyFile}\nHISTSIZE=100\nSAVEHIST=100\nunsetopt share_history inc_append_history\nPROMPT="at-prompt "\n`);
    const env = buildSpawnEnv({ home, user: os.userInfo().username, shell: '/bin/zsh', tmpdir: os.tmpdir() }, {}, []);
    const { manager, output, rootPids, logged } = realManager();
    t.after(() => manager.closeAll());
    const created = manager.start('shell', { worktreeId: 'w1', cwd: home, shellPath: '/bin/zsh', env, cols: 80, rows: 24 });
    assert.ok(created.ok);
    await printed(output, /at-prompt/);
    manager.write(created.session.id, 'nohup sleep 300 >/dev/null 2>&1 & echo child=$!\r');
    const child = Number((await printed(output, /child=(\d+)/))[1]);
    t.after(() => {
      try {
        process.kill(child, 'SIGKILL');
      } catch {}
    });

    if (ending === 'quitting') await manager.closeAll();
    else await manager.close(created.session.id);

    assert.match(readFileSync(historyFile, 'utf8'), /nohup sleep 300/);
    assert.deepEqual(await survivors([rootPids[0]!, child]), []);
    assert.equal(logged.find(({ event }) => event === 'session.killed')?.fields.escalated, false);
  });
}

test('the app ends a session tree with the options it is asked for, so a closed Shell tab is hung up first', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes('const killTree = (pid: number, options?: KillOptions) => killSessionTree(pid, osProcessControl, options);\n'));
});

async function printed(output: readonly string[], pattern: RegExp): Promise<RegExpExecArray> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const match = pattern.exec(output.join(''));
    if (match) return match;
    await sleep(20);
  }
  throw new Error(`${pattern} never appeared in the session output`);
}
