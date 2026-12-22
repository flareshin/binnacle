import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { CODEX_CANDIDATES, codexTurnArgs, codexTurnStarter, findCodex, type CodexTurnEnd } from '../src/main/codex/codexTurn.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';

const ENV = { HOME: '/home/owner', PATH: '/usr/bin' } as never;

test('a turn runs codex read-only, without the user config and its MCP servers, with the account connectors, plugins and image generation off, never asking for approval, with web search off, in the worktree', () => {
  assert.deepEqual(codexTurnArgs('/repo/wt', null), ['exec', '--json', '--ignore-user-config', '--disable', 'apps', '--disable', 'plugins', '--disable', 'image_generation', '--sandbox', 'read-only', '--config', 'approval_policy="never"', '--config', 'web_search="disabled"', '--cd', '/repo/wt']);
});

test('a later turn resumes the thread with the same limits', () => {
  assert.deepEqual(codexTurnArgs('/repo/wt', 'thread-9'), ['exec', '--json', '--ignore-user-config', '--disable', 'apps', '--disable', 'plugins', '--disable', 'image_generation', '--sandbox', 'read-only', '--config', 'approval_policy="never"', '--config', 'web_search="disabled"', '--cd', '/repo/wt', 'resume', 'thread-9']);
});

test('no turn argument loosens the sandbox, skips approvals, trusts the project or makes a worktree', () => {
  const args = codexTurnArgs('/repo/wt', 'thread-9').join(' ');
  for (const refused of ['dangerously', 'workspace-write', 'danger-full-access', '--trust', '--worktree', '--approve', '--add-dir']) assert.equal(args.includes(refused), false, refused);
});

test('codex is looked for in the two install folders, in order', async () => {
  assert.deepEqual([...CODEX_CANDIDATES], ['/opt/homebrew/bin/codex', '/usr/local/bin/codex']);
  assert.equal(await findCodex(async () => true), '/opt/homebrew/bin/codex');
  assert.equal(await findCodex(async (file) => file === '/usr/local/bin/codex'), '/usr/local/bin/codex');
  assert.equal(await findCodex(async () => false), null);
});

class FakeChild extends EventEmitter {
  pid: number | undefined = 77;
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killedWith: string | null = null;
  kill(signal: string): boolean {
    this.killedWith = signal;
    return true;
  }
}

function startedTurn(child: FakeChild, groupGone = false) {
  const spawned: { command: string; args: readonly string[]; options: Record<string, unknown> }[] = [];
  const lines: string[] = [];
  const ends: CodexTurnEnd[] = [];
  const signalled: [number, string][] = [];
  const start = codexTurnStarter(
    (command, args, options) => {
      spawned.push({ command, args, options: options as Record<string, unknown> });
      return child as never;
    },
    (pid, signal) => {
      if (groupGone) throw new Error('kill ESRCH');
      signalled.push([pid, signal]);
    },
  );
  const turn = start({ codexPath: '/opt/homebrew/bin/codex', cwd: '/repo/wt', env: ENV, threadId: null, prompt: 'hello codex' }, { line: (line) => lines.push(line), done: (end) => ends.push(end) });
  return { turn, spawned, lines, ends, signalled };
}

function settled(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test('the turn starts the pinned codex in the worktree with the pinned environment and writes the prompt to its input', async () => {
  const child = new FakeChild();
  let written = '';
  child.stdin.on('data', (chunk: Buffer) => (written += chunk.toString()));
  const { turn, spawned } = startedTurn(child);
  await settled();
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0]?.command, '/opt/homebrew/bin/codex');
  assert.deepEqual(spawned[0]?.args, codexTurnArgs('/repo/wt', null));
  assert.deepEqual(spawned[0]?.options, { cwd: '/repo/wt', env: { HOME: '/home/owner', PATH: '/usr/bin' }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  assert.equal(written, 'hello codex');
  assert.equal(child.stdin.writableEnded, true);
  assert.equal(turn.pid, 77);
});

test('a turn is told the worktree\'s progress notes file in BINNACLE_PROGRESS_FILE, on a copy of the pinned environment, with the same arguments', () => {
  const pinned = buildSpawnEnv({ home: '/home/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);
  const spawned: { args: readonly string[]; options: Record<string, unknown> }[] = [];
  const start = codexTurnStarter((_command, args, options) => {
    spawned.push({ args, options: options as Record<string, unknown> });
    return new FakeChild() as never;
  });
  const progressFile = '/Users/owner/Library/Application Support/binnacle/progress/f0bc43e8d428ce97.md';
  start({ codexPath: '/opt/homebrew/bin/codex', cwd: '/repo/wt', env: pinned, threadId: null, prompt: 'hi', progressFile }, { line: () => {}, done: () => {} });
  assert.deepEqual(spawned[0]?.args, codexTurnArgs('/repo/wt', null));
  assert.deepEqual(spawned[0]?.options.env, { ...pinned, BINNACLE_PROGRESS_FILE: progressFile });
  assert.equal('BINNACLE_PROGRESS_FILE' in pinned, false);
  assert.equal(Object.isFrozen(pinned), true);
});

test('each output line is handed on, and the end carries the exit code and the tail of what codex wrote to stderr', async () => {
  const child = new FakeChild();
  const { lines, ends } = startedTurn(child);
  child.stdout.write('{"type":"thread.started","thread_id":"t"}\n{"type":"turn.started"}\n');
  child.stderr.write('Reading prompt from stdin...\n');
  child.stdout.end();
  await settled();
  child.emit('close', 1);
  assert.deepEqual(lines, ['{"type":"thread.started","thread_id":"t"}', '{"type":"turn.started"}']);
  assert.deepEqual(ends, [{ exitCode: 1, stderrTail: 'Reading prompt from stdin...\n' }]);
});

test('a codex that cannot be started ends the turn once with the reason, and stopping it afterwards signals nothing', async () => {
  const child = new FakeChild();
  child.pid = undefined;
  const { turn, ends, signalled } = startedTurn(child);
  child.emit('error', new Error('spawn /opt/homebrew/bin/codex ENOENT'));
  child.emit('close', null);
  await settled();
  assert.equal(turn.pid, null);
  assert.deepEqual(ends, [{ exitCode: null, stderrTail: 'spawn /opt/homebrew/bin/codex ENOENT' }]);
  turn.stop();
  assert.deepEqual(signalled, []);
  assert.equal(child.killedWith, null);
});

test('stop sends SIGTERM to the process group codex leads, so the commands it started end too; once the turn has ended it signals nothing', () => {
  const child = new FakeChild();
  const { turn, signalled } = startedTurn(child);
  turn.stop();
  assert.deepEqual(signalled, [[77, 'SIGTERM']]);
  assert.equal(child.killedWith, null);
  child.emit('close', null);
  turn.stop();
  assert.deepEqual(signalled, [[77, 'SIGTERM']]);
});

test('when the group cannot be signalled, stop signals codex itself', () => {
  const child = new FakeChild();
  const { turn } = startedTurn(child, true);
  turn.stop();
  assert.equal(child.killedWith, 'SIGTERM');
});

test('only the last 2000 characters of stderr are kept', async () => {
  const child = new FakeChild();
  const { ends } = startedTurn(child);
  child.stderr.write('a'.repeat(1500));
  child.stderr.write('b'.repeat(1500));
  await settled();
  child.emit('close', 3);
  assert.equal(ends[0]?.stderrTail, 'a'.repeat(500) + 'b'.repeat(1500));
});

test('a spawn error with no close after it still ends the turn once', async () => {
  const child = new FakeChild();
  const { ends } = startedTurn(child);
  child.emit('error', new Error('spawn EACCES'));
  await settled();
  assert.deepEqual(ends, [{ exitCode: null, stderrTail: 'spawn EACCES' }]);
});

test('a codex that closes its input early does not throw in the app', () => {
  const child = new FakeChild();
  startedTurn(child);
  assert.doesNotThrow(() => child.stdin.emit('error', new Error('write EPIPE')));
});

test('a turn with no pid that has not ended signals no process group on stop', () => {
  const child = new FakeChild();
  child.pid = undefined;
  const { turn, signalled } = startedTurn(child);
  turn.stop();
  assert.deepEqual(signalled, []);
});

test('the stderr tail is read as UTF-8 text, also when a character arrives split across two chunks', async () => {
  const child = new FakeChild();
  const { ends } = startedTurn(child);
  const bytes = Buffer.from('café', 'utf8');
  child.stderr.write(bytes.subarray(0, 4));
  child.stderr.write(bytes.subarray(4));
  await settled();
  child.emit('close', 1);
  assert.deepEqual(ends, [{ exitCode: 1, stderrTail: 'café' }]);
});

test('only a newline ends an output line: U+2028 and U+2029 stay inside it, and a last line without a newline is handed on before the end', async () => {
  const child = new FakeChild();
  const { lines, ends } = startedTurn(child);
  const reply = JSON.stringify({ type: 'item.completed', text: `before${String.fromCharCode(0x2028)}middle${String.fromCharCode(0x2029)}after` });
  child.stdout.write('{"type":"turn.started"}\r\n' + reply.slice(0, 40));
  child.stdout.write(reply.slice(40));
  child.stdout.end();
  await settled();
  child.emit('close', 0);
  assert.deepEqual(lines, ['{"type":"turn.started"}', reply]);
  assert.equal(ends.length, 1);
});
