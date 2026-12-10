import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { spawnNodePty } from '../src/main/nodePty.ts';
import { osProcessControl, readForeground, type ForegroundRead, type PsOneRow } from '../src/main/processControl.ts';
import { killSessionTree } from '../src/main/processTree.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';

function scripted(rows: Record<string, string | null>): { ps: PsOneRow; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    ps: async (column, pid) => {
      asked.push(`${column} ${pid}`);
      return rows[`${column} ${pid}`] ?? null;
    },
  };
}

test('a shell whose terminal foreground group is its own is idle; another group is running, named by its leader; a group that cannot be read is unknown', async () => {
  const idle = scripted({ 'tpgid 500': '  500\n' });
  assert.deepEqual(await readForeground(500, idle.ps), { kind: 'idle' });
  assert.deepEqual(idle.asked, ['tpgid 500']);

  const running = scripted({ 'tpgid 500': '612\n', 'comm 612': '/bin/sleep\n' });
  assert.deepEqual(await readForeground(500, running.ps), { kind: 'running', name: 'sleep' });
  assert.deepEqual(running.asked, ['tpgid 500', 'comm 612']);

  assert.deepEqual(await readForeground(500, scripted({ 'tpgid 500': '612', 'comm 612': '-zsh\n' }).ps), { kind: 'running', name: 'zsh' });
  assert.deepEqual(await readForeground(500, scripted({ 'tpgid 500': '612', 'comm 612': `/opt/${'n'.repeat(60)}\n` }).ps), { kind: 'running', name: 'n'.repeat(40) });
  assert.deepEqual(await readForeground(500, scripted({ 'tpgid 500': '612' }).ps), { kind: 'running', name: null });
  assert.deepEqual(await readForeground(500, scripted({ 'tpgid 500': '612', 'comm 612': '  \n' }).ps), { kind: 'running', name: null });

  for (const unreadable of [null, '', '0', '-1', 'abc', '612 613', '6e2']) {
    const read = scripted({ 'tpgid 500': unreadable });
    assert.deepEqual(await readForeground(500, read.ps), { kind: 'unknown' }, String(unreadable));
    assert.deepEqual(read.asked, ['tpgid 500']);
  }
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
