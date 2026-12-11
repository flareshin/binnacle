import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { spawnNodePty } from '../src/main/nodePty.ts';
import { osProcessControl, readForeground, type ForegroundRead, type PsForeground } from '../src/main/processControl.ts';
import { killSessionTree, type ProcessRow } from '../src/main/processTree.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';

function scripted(rows: Record<string, string | null>): { ps: PsForeground; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    ps: async (query, id) => {
      asked.push(`${query} ${id}`);
      return rows[`${query} ${id}`] ?? null;
    },
  };
}

const SHELL_ROW: ProcessRow = { pid: 500, ppid: 1, pgid: 500 };
const UNRELATED_ROW: ProcessRow = { pid: 900, ppid: 1, pgid: 900 };
const onlyTheShell = async () => [SHELL_ROW, UNRELATED_ROW];

async function nameRead(members: string | null): Promise<ForegroundRead> {
  return readForeground(500, scripted({ 'tpgid 500': '612', 'group-members 612': members }).ps, onlyTheShell);
}

async function promptRead(rows: readonly ProcessRow[], members: Record<string, string | null> = {}): Promise<{ read: ForegroundRead; asked: string[] }> {
  const { ps, asked } = scripted({ 'tpgid 500': '500', ...members });
  return { read: await readForeground(500, ps, async () => [SHELL_ROW, UNRELATED_ROW, ...rows]), asked };
}

test('a shell whose terminal foreground group is its own is idle; another group is running; a group that cannot be read is unknown', async () => {
  const idle = scripted({ 'tpgid 500': '  500\n' });
  assert.deepEqual(await readForeground(500, idle.ps, onlyTheShell), { kind: 'idle' });
  assert.deepEqual(idle.asked, ['tpgid 500']);

  const running = scripted({ 'tpgid 500': '612\n', 'group-members 612': '  612 /bin/sleep\n' });
  assert.deepEqual(await readForeground(500, running.ps, onlyTheShell), { kind: 'running', name: 'sleep', background: 0 });
  assert.deepEqual(running.asked, ['tpgid 500', 'group-members 612']);

  for (const unreadable of [null, '', '0', '-1', 'abc', '612 613', '6e2']) {
    const read = scripted({ 'tpgid 500': unreadable });
    assert.deepEqual(await readForeground(500, read.ps, onlyTheShell), { kind: 'unknown' }, String(unreadable));
    assert.deepEqual(read.asked, ['tpgid 500']);
  }
});

test('the running command is named by the group leader while it lives, else by the member with the lowest pid; nothing readable leaves it unnamed', async () => {
  assert.deepEqual(await nameRead('  613 cat\n  612 /bin/sleep\n'), { kind: 'running', name: 'sleep', background: 0 });
  assert.deepEqual(await nameRead('  600 cat\n  612 /bin/sleep\n'), { kind: 'running', name: 'sleep', background: 0 });
  assert.deepEqual(await nameRead('  700 /usr/bin/less\n  613 /bin/sleep\n'), { kind: 'running', name: 'sleep', background: 0 });
  assert.deepEqual(await nameRead('99999 tail\n    7 /usr/bin/less\n'), { kind: 'running', name: 'less', background: 0 });
  assert.deepEqual(await nameRead('  612 -zsh\n'), { kind: 'running', name: 'zsh', background: 0 });
  assert.deepEqual(await nameRead('  612 /Applications/Some App.app/Contents/MacOS/Some App\n'), { kind: 'running', name: 'Some App', background: 0 });
  assert.deepEqual(await nameRead(`  612 /opt/${'n'.repeat(60)}\n`), { kind: 'running', name: 'n'.repeat(40), background: 0 });
  for (const unnamed of [null, '', '  \n', 'sleep\n', '  612   \n', '  612 /\n']) assert.deepEqual(await nameRead(unnamed), { kind: 'running', name: null, background: 0 }, String(unnamed));
});

test('a shell at its prompt with processes it started is read as background: one job is named, several are counted by process group', async () => {
  const oneJob = await promptRead([{ pid: 612, ppid: 500, pgid: 612 }], { 'group-members 612': '  612 /bin/sleep\n' });
  assert.deepEqual(oneJob.read, { kind: 'background', name: 'sleep', count: 1, stopped: 0 });
  assert.deepEqual(oneJob.asked, ['tpgid 500', 'group-members 612', 'group-states 612']);

  const pipeline = await promptRead(
    [
      { pid: 612, ppid: 500, pgid: 612 },
      { pid: 613, ppid: 500, pgid: 612 },
    ],
    { 'group-members 612': '  613 cat\n  612 /bin/sleep\n' },
  );
  assert.deepEqual(pipeline.read, { kind: 'background', name: 'sleep', count: 1, stopped: 0 });

  const grandchild = await promptRead([{ pid: 700, ppid: 612, pgid: 700 }, { pid: 612, ppid: 500, pgid: 612 }]);
  assert.deepEqual(grandchild.read, { kind: 'background', name: null, count: 2, stopped: 0 });
  assert.deepEqual(grandchild.asked, ['tpgid 500', 'group-states 700', 'group-states 612']);

  const unnamed = await promptRead([{ pid: 612, ppid: 500, pgid: 612 }]);
  assert.deepEqual(unnamed.read, { kind: 'background', name: null, count: 1, stopped: 0 });

  const inTheShellsGroup = await promptRead([{ pid: 640, ppid: 500, pgid: 500 }], { 'group-members 500': '  500 -zsh\n  640 helper\n' });
  assert.deepEqual(inTheShellsGroup.read, { kind: 'background', name: null, count: 1, stopped: 0 });
  assert.deepEqual(inTheShellsGroup.asked, ['tpgid 500', 'group-states 500']);
});

test('a running command is read with the count of the other process groups the shell started', async () => {
  const ps = scripted({ 'tpgid 500': '612', 'group-members 612': '  612 /bin/sleep\n' }).ps;
  const foreground = { pid: 612, ppid: 500, pgid: 612 };
  const alone = await readForeground(500, ps, async () => [SHELL_ROW, UNRELATED_ROW, foreground]);
  assert.deepEqual(alone, { kind: 'running', name: 'sleep', background: 0 }, 'the foreground group is not counted as background');
  const jobs = [{ pid: 700, ppid: 500, pgid: 700 }, { pid: 701, ppid: 500, pgid: 700 }, { pid: 710, ppid: 500, pgid: 710 }];
  const withJobs = await readForeground(500, ps, async () => [SHELL_ROW, UNRELATED_ROW, foreground, ...jobs]);
  assert.deepEqual(withJobs, { kind: 'running', name: 'sleep', background: 2 });
  const innerShell = { pid: 600, ppid: 500, pgid: 600 };
  const insideInnerShell = await readForeground(500, ps, async () => [SHELL_ROW, UNRELATED_ROW, innerShell, { pid: 612, ppid: 600, pgid: 612 }]);
  assert.deepEqual(insideInnerShell, { kind: 'running', name: 'sleep', background: 0 }, 'a shell started inside the shell that runs the foreground command is not a background command');
  const innerShellWithJob = await readForeground(500, ps, async () => [SHELL_ROW, innerShell, { pid: 612, ppid: 600, pgid: 612 }, { pid: 640, ppid: 600, pgid: 640 }, jobs[2]!]);
  assert.deepEqual(innerShellWithJob, { kind: 'running', name: 'sleep', background: 2 }, 'jobs of the inner shell and of the outer shell are both counted');
  const cycle = await readForeground(500, ps, async () => [SHELL_ROW, { pid: 612, ppid: 613, pgid: 612 }, { pid: 613, ppid: 612, pgid: 613 }]);
  assert.deepEqual(cycle, { kind: 'running', name: 'sleep', background: 0 }, 'rows whose parents point at each other end the walk');
  const unlisted = await readForeground(500, ps, async () => {
    throw new Error('ps failed');
  });
  assert.deepEqual(unlisted, { kind: 'running', name: 'sleep', background: 0 }, 'a process list that cannot be read still names the running command');
});

test('a background job counts as stopped when every process of its group is stopped', async () => {
  const job = { pid: 612, ppid: 500, pgid: 612 };
  const members = { 'group-members 612': '  612 /bin/sleep\n' };
  const stopped = await promptRead([job], { ...members, 'group-states 612': 'T\n' });
  assert.deepEqual(stopped.read, { kind: 'background', name: 'sleep', count: 1, stopped: 1 });
  assert.deepEqual(stopped.asked, ['tpgid 500', 'group-members 612', 'group-states 612']);
  const stoppedWithFlags = await promptRead([job], { ...members, 'group-states 612': '  TN+\n' });
  assert.deepEqual(stoppedWithFlags.read, { kind: 'background', name: 'sleep', count: 1, stopped: 1 });
  const partlyStopped = await promptRead([job, { pid: 613, ppid: 500, pgid: 612 }], { ...members, 'group-states 612': 'T\nS\n' });
  assert.deepEqual(partlyStopped.read, { kind: 'background', name: 'sleep', count: 1, stopped: 0 });
  const sleepingWithTraceFlag = await promptRead([job], { ...members, 'group-states 612': 'ST\n' });
  assert.deepEqual(sleepingWithTraceFlag.read, { kind: 'background', name: 'sleep', count: 1, stopped: 0 }, 'only the first letter is the run state');
  const oneOfTwo = await promptRead([job, { pid: 700, ppid: 500, pgid: 700 }], { 'group-states 612': 'T\n', 'group-states 700': 'S\n' });
  assert.deepEqual(oneOfTwo.read, { kind: 'background', name: null, count: 2, stopped: 1 });
  const unreadStates = await promptRead([job], members);
  assert.deepEqual(unreadStates.read, { kind: 'background', name: 'sleep', count: 1, stopped: 0 }, 'states that cannot be read leave the job described as running');
});

test('a process list that cannot be read leaves a shell at its prompt unknown', async () => {
  const { ps } = scripted({ 'tpgid 500': '500' });
  const read = await readForeground(500, ps, async () => {
    throw new Error('ps failed');
  });
  assert.deepEqual(read, { kind: 'unknown' });
});

async function readUntil(pid: number, wanted: ForegroundRead['kind'], jobs = 1, stoppedJobs = 0): Promise<ForegroundRead> {
  for (let attempt = 0; attempt < 150; attempt++) {
    const read = await readForeground(pid);
    if (read.kind === wanted && (read.kind !== 'background' || (read.count === jobs && read.stopped === stoppedJobs))) return read;
    await sleep(20);
  }
  throw new Error(`the foreground of ${pid} never read as ${wanted}`);
}

test('a real shell in a PTY reads idle at its prompt, running sleep while sleep runs, background with jobs started by &, a stopped job as stopped, and unknown once it is gone', async (t) => {
  const env = buildSpawnEnv({ home: process.env.HOME ?? '/', user: 'owner', shell: '/bin/sh', tmpdir: '/tmp' }, {}, []);
  const pty = spawnNodePty('/bin/sh', [], { cwd: '/', env, cols: 80, rows: 24 });
  t.after(() => killSessionTree(pty.pid, osProcessControl));
  assert.deepEqual(await readUntil(pty.pid, 'idle'), { kind: 'idle' });
  pty.write('sleep 30\r');
  assert.deepEqual(await readUntil(pty.pid, 'running'), { kind: 'running', name: 'sleep', background: 0 });
  pty.write('\x03');
  await readUntil(pty.pid, 'idle');
  pty.write('sleep 30 &\r');
  assert.deepEqual(await readUntil(pty.pid, 'background'), { kind: 'background', name: 'sleep', count: 1, stopped: 0 });
  pty.write('sleep 32\r');
  assert.deepEqual(await readUntil(pty.pid, 'running'), { kind: 'running', name: 'sleep', background: 1 });
  pty.write('\x03');
  await readUntil(pty.pid, 'background');
  pty.write('kill -STOP %1\r');
  assert.deepEqual(await readUntil(pty.pid, 'background', 1, 1), { kind: 'background', name: 'sleep', count: 1, stopped: 1 });
  pty.write('kill -CONT %1\r');
  await readUntil(pty.pid, 'background', 1, 0);
  pty.write('sleep 31 &\r');
  assert.deepEqual(await readUntil(pty.pid, 'background', 2), { kind: 'background', name: null, count: 2, stopped: 0 });
  await killSessionTree(pty.pid, osProcessControl);
  assert.deepEqual(await readUntil(pty.pid, 'unknown'), { kind: 'unknown' });
});

test('a pipeline whose first command has already ended is named by the command still running', async (t) => {
  const env = buildSpawnEnv({ home: process.env.HOME ?? '/', user: 'owner', shell: '/bin/sh', tmpdir: '/tmp' }, {}, []);
  const pty = spawnNodePty('/bin/sh', [], { cwd: '/', env, cols: 80, rows: 24 });
  t.after(() => killSessionTree(pty.pid, osProcessControl));
  await readUntil(pty.pid, 'idle');
  pty.write('true | sleep 30\r');
  for (let attempt = 0; attempt < 150; attempt++) {
    const read = await readForeground(pty.pid);
    if (read.kind === 'running' && read.name === 'sleep') return;
    await sleep(20);
  }
  assert.fail('the pipeline never read as running sleep');
});
