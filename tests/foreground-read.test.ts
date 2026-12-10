import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { spawnNodePty } from '../src/main/nodePty.ts';
import { osProcessControl, readForeground, type ForegroundRead, type PsForeground } from '../src/main/processControl.ts';
import { killSessionTree } from '../src/main/processTree.ts';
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

async function nameRead(members: string | null): Promise<ForegroundRead> {
  return readForeground(500, scripted({ 'tpgid 500': '612', 'group-members 612': members }).ps);
}

test('a shell whose terminal foreground group is its own is idle; another group is running; a group that cannot be read is unknown', async () => {
  const idle = scripted({ 'tpgid 500': '  500\n' });
  assert.deepEqual(await readForeground(500, idle.ps), { kind: 'idle' });
  assert.deepEqual(idle.asked, ['tpgid 500']);

  const running = scripted({ 'tpgid 500': '612\n', 'group-members 612': '  612 /bin/sleep\n' });
  assert.deepEqual(await readForeground(500, running.ps), { kind: 'running', name: 'sleep' });
  assert.deepEqual(running.asked, ['tpgid 500', 'group-members 612']);

  for (const unreadable of [null, '', '0', '-1', 'abc', '612 613', '6e2']) {
    const read = scripted({ 'tpgid 500': unreadable });
    assert.deepEqual(await readForeground(500, read.ps), { kind: 'unknown' }, String(unreadable));
    assert.deepEqual(read.asked, ['tpgid 500']);
  }
});

test('the running command is named by the group leader while it lives, else by the member with the lowest pid; nothing readable leaves it unnamed', async () => {
  assert.deepEqual(await nameRead('  613 cat\n  612 /bin/sleep\n'), { kind: 'running', name: 'sleep' });
  assert.deepEqual(await nameRead('  600 cat\n  612 /bin/sleep\n'), { kind: 'running', name: 'sleep' });
  assert.deepEqual(await nameRead('  700 /usr/bin/less\n  613 /bin/sleep\n'), { kind: 'running', name: 'sleep' });
  assert.deepEqual(await nameRead('99999 tail\n    7 /usr/bin/less\n'), { kind: 'running', name: 'less' });
  assert.deepEqual(await nameRead('  612 -zsh\n'), { kind: 'running', name: 'zsh' });
  assert.deepEqual(await nameRead('  612 /Applications/Some App.app/Contents/MacOS/Some App\n'), { kind: 'running', name: 'Some App' });
  assert.deepEqual(await nameRead(`  612 /opt/${'n'.repeat(60)}\n`), { kind: 'running', name: 'n'.repeat(40) });
  for (const unnamed of [null, '', '  \n', 'sleep\n', '  612   \n', '  612 /\n']) assert.deepEqual(await nameRead(unnamed), { kind: 'running', name: null }, String(unnamed));
});

async function readUntil(pid: number, wanted: ForegroundRead['kind']): Promise<ForegroundRead> {
  for (let attempt = 0; attempt < 150; attempt++) {
    const read = await readForeground(pid);
    if (read.kind === wanted) return read;
    await sleep(20);
  }
  throw new Error(`the foreground of ${pid} never read as ${wanted}`);
}

test('a real shell in a PTY reads idle at its prompt, running sleep while sleep runs, and unknown once it is gone', async (t) => {
  const env = buildSpawnEnv({ home: process.env.HOME ?? '/', user: 'owner', shell: '/bin/sh', tmpdir: '/tmp' }, {}, []);
  const pty = spawnNodePty('/bin/sh', [], { cwd: '/', env, cols: 80, rows: 24 });
  t.after(() => killSessionTree(pty.pid, osProcessControl));
  assert.deepEqual(await readUntil(pty.pid, 'idle'), { kind: 'idle' });
  pty.write('sleep 30\r');
  assert.deepEqual(await readUntil(pty.pid, 'running'), { kind: 'running', name: 'sleep' });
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
