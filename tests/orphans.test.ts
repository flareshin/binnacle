import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { osProcessControl } from '../src/main/processControl.ts';
import { killSessionTree, type KillReport } from '../src/main/processTree.ts';
import { parseProcessIdentities, processIdentity, psProcessLookup, reapOrphans, reapRecordedSessions, type ProcessIdentity } from '../src/main/orphans.ts';

const STARTED = 'Mon Dec 7 05:24:01 2026';

test('ps rows with lstart and a command containing spaces parse', () => {
  const rows = parseProcessIdentities('  412     1 Mon Dec  7 05:24:01 2026     /Users/o/Library/Application Support/x/claude\n  9 1 junk\n');
  assert.deepEqual(rows, [{ pid: 412, ppid: 1, startedAt: STARTED, command: '/Users/o/Library/Application Support/x/claude' }]);
});

test('only a recorded process with the same start time and a gone parent is reaped', async () => {
  const live: ProcessIdentity[] = [
    { pid: 100, ppid: 1, startedAt: STARTED, command: 'claude' },
    { pid: 101, ppid: 1, startedAt: 'Mon Dec 7 06:00:00 2026', command: 'claude' },
    { pid: 102, ppid: 555, startedAt: STARTED, command: 'claude' },
    { pid: 104, ppid: 1, startedAt: STARTED, command: 'claude' },
    { pid: 105, ppid: 1, startedAt: STARTED, command: '/bin/sleep' },
    { pid: 106, ppid: 1, startedAt: STARTED, command: 'claude' },
  ];
  const killed: number[] = [];
  const kill = async (pid: number): Promise<KillReport> => {
    killed.push(pid);
    return { targets: [pid], escalated: false, survivors: [] };
  };
  const records = [
    ...[100, 101, 102, 103, 105].map((pid) => ({ pid, startedAt: STARTED, sessionId: `s${pid}`, command: 'claude' })),
    { pid: 106, startedAt: STARTED, sessionId: 's106' },
  ];
  const outcomes = (await reapOrphans(records, async () => live, kill)).map((entry) => [entry.record.pid, entry.outcome]);
  assert.deepEqual(outcomes, [
    [100, 'reaped'],
    [101, 'pid_reused'],
    [102, 'parent_alive'],
    [103, 'gone'],
    [105, 'command_changed'],
    [106, 'command_changed'],
  ]);
  assert.deepEqual(killed, [100]);
});

test('a real orphan from an earlier run is killed and an unrecorded orphan is left alone', async (t) => {
  const spawnOrphan = () => Number(execFileSync('/bin/sh', ['-c', 'sleep 300 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).trim());
  const recorded = spawnOrphan();
  const stranger = spawnOrphan();
  t.after(() => {
    for (const pid of [recorded, stranger]) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  });
  const identity = await processIdentity(recorded);
  assert.ok(identity);
  assert.match(identity.command, /(^|\/)sleep$/);
  const entries = await reapOrphans([{ pid: recorded, ...identity, sessionId: 'earlier' }], psProcessLookup, (pid) => killSessionTree(pid, osProcessControl));
  assert.equal(entries[0]?.outcome, 'reaped');
  assert.deepEqual(entries[0]?.kill?.survivors, []);
  assert.equal(osProcessControl.isAlive(recorded), false);
  assert.equal(osProcessControl.isAlive(stranger), true);
});

test('spawn records are cleared after a scan, and kept when the process scan fails', async () => {
  const kill = async (pid: number): Promise<KillReport> => ({ targets: [pid], escalated: false, survivors: [] });
  const records = [{ pid: 100, startedAt: STARTED, sessionId: 's100' }];
  const store = () => {
    const state = { cleared: 0 };
    return { state, records: { list: () => records, clear: () => void state.cleared++ } };
  };
  const logged: string[] = [];
  const log = (event: string) => void logged.push(event);

  const failing = store();
  await reapRecordedSessions(failing.records, async () => Promise.reject(new Error('ps failed')), kill, log);
  assert.equal(failing.state.cleared, 0);
  assert.deepEqual(logged, ['orphan.scan_failed']);

  const scanned = store();
  await reapRecordedSessions(scanned.records, async () => [], kill, log);
  assert.equal(scanned.state.cleared, 1);
  assert.deepEqual(logged, ['orphan.scan_failed', 'orphan.left_alone']);
});
