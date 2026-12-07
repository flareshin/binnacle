import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { osProcessControl } from '../src/main/processControl.ts';
import { killSessionTree, parsePsRows, sessionTree, type ProcessControl, type ProcessRow } from '../src/main/processTree.ts';

const ROWS: ProcessRow[] = [
  { pid: 1, ppid: 0, pgid: 1 },
  { pid: 100, ppid: 50, pgid: 100 },
  { pid: 101, ppid: 100, pgid: 100 },
  { pid: 102, ppid: 101, pgid: 102 },
  { pid: 103, ppid: 102, pgid: 102 },
  { pid: 104, ppid: 1, pgid: 100 },
  { pid: 200, ppid: 50, pgid: 200 },
];

test('the session tree is the root group plus every descendant, including ones that left the group', () => {
  assert.deepEqual(
    sessionTree(ROWS, 100).map((row) => row.pid),
    [100, 101, 102, 103, 104],
  );
});

test('ps output parses into rows and skips malformed lines', () => {
  assert.deepEqual(parsePsRows('  100    50   100\n 101 100 100\nbad line\n\n'), [
    { pid: 100, ppid: 50, pgid: 100 },
    { pid: 101, ppid: 100, pgid: 100 },
  ]);
});

function fakeControl(rows: ProcessRow[], stubborn: Set<number>) {
  const alive = new Set(rows.map((row) => row.pid));
  const signals: Array<[number, string]> = [];
  const control: ProcessControl = {
    list: async () => rows,
    signal: (target, signal) => {
      signals.push([target, signal]);
      if (target < 0) return;
      if (!alive.has(target)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
      if (signal === 'SIGKILL' || !stubborn.has(target)) alive.delete(target);
    },
    isAlive: (pid) => alive.has(pid),
    sleep: async () => {},
  };
  return { control, signals, alive };
}

test('a tree that obeys SIGTERM is not escalated', async () => {
  const { control, signals } = fakeControl(ROWS, new Set());
  const report = await killSessionTree(100, control);
  assert.deepEqual(report, { targets: [100, 101, 102, 103, 104], escalated: false, survivors: [] });
  assert.deepEqual(signals[0], [-100, 'SIGTERM']);
  assert.equal(signals.some(([, signal]) => signal === 'SIGKILL'), false);
  assert.equal(signals.some(([target]) => target === 200 || target === 1), false);
});

test('a process that ignores SIGTERM gets SIGKILL after the grace period', async () => {
  const { control, signals, alive } = fakeControl(ROWS, new Set([103]));
  const report = await killSessionTree(100, control);
  assert.equal(report.escalated, true);
  assert.deepEqual(report.survivors, []);
  assert.ok(signals.some(([target, signal]) => target === 103 && signal === 'SIGKILL'));
  assert.equal(alive.has(103), false);
  assert.equal(alive.has(200), true);
});

async function waitForDescendants(rootPid: number, count: number): Promise<ProcessRow[]> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const tree = sessionTree(await osProcessControl.list(), rootPid);
    if (tree.length >= count) return tree;
    await sleep(20);
  }
  throw new Error(`process tree of ${rootPid} never reached ${count} processes`);
}

const TREE_SCRIPT = [
  'sleep 300 &',
  "/usr/bin/perl -e 'use POSIX; POSIX::setsid(); sleep 300' &",
  "trap '' TERM; sleep 300 &",
  'wait',
].join('\n');

test('a real detached tree, including a setsid child and a TERM-ignoring child, leaves no survivor', async () => {
  const root = spawn('/bin/sh', ['-c', TREE_SCRIPT], { detached: true, stdio: 'ignore' });
  const rootPid = root.pid;
  assert.ok(rootPid);
  const tree = await waitForDescendants(rootPid, 4);
  const pids = tree.map((row) => row.pid);

  const report = await killSessionTree(rootPid, osProcessControl);

  assert.deepEqual(report.survivors, []);
  const remaining = (await osProcessControl.list()).filter((row) => pids.includes(row.pid));
  assert.deepEqual(remaining, []);
});
