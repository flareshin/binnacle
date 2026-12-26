import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { MAX_HOOK_BODY_BYTES, terminalEventFrom, TerminalHooks, type TerminalEvent } from '../src/main/terminalHooks.ts';
import type { SessionState } from '../src/shared/ipc.ts';
import { FakePty } from './helpers/fakePty.ts';

const BASH = { tool_name: 'Bash', tool_input: { command: 'npm test', timeout: 1 } };

function urlIn(settings: string): string {
  return JSON.parse(settings).hooks.Stop[0].hooks[0].url;
}

async function post(url: string, body: string): Promise<{ status: number; text: string }> {
  const response = await fetch(url, { method: 'POST', body });
  return { status: response.status, text: await response.text() };
}

async function startedHooks(): Promise<TerminalHooks> {
  const hooks = await TerminalHooks.start(() => {});
  assert.ok(hooks);
  return hooks;
}

test('each hook payload is read as the event the state needs, and anything else as none', () => {
  const read = (input: unknown) => terminalEventFrom(JSON.stringify(input));
  assert.deepEqual(read({ hook_event_name: 'UserPromptSubmit' }), { kind: 'turn_started' });
  const asks = read({ hook_event_name: 'PermissionRequest', ...BASH });
  const done = read({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { timeout: 1, command: 'npm test' } });
  assert.ok(asks?.kind === 'asks' && done?.kind === 'tool_done');
  assert.equal(asks.call, done.call);
  assert.equal(done.mainThread, true);
  assert.equal(read({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' })?.kind, 'asks');
  assert.deepEqual(read({ hook_event_name: 'PostToolUseFailure', agent_id: 'a1', ...BASH }), { ...done, mainThread: false });
  assert.deepEqual(read({ hook_event_name: 'Notification', notification_type: 'idle_prompt' }), { kind: 'turn_ended' });
  assert.equal(read({ hook_event_name: 'Notification', notification_type: 'elicitation_dialog' })?.kind, 'asks');
  assert.deepEqual(read({ hook_event_name: 'Stop' }), { kind: 'turn_ended' });
  assert.deepEqual(read({ hook_event_name: 'StopFailure' }), { kind: 'turn_ended' });
  assert.equal(read({ hook_event_name: 'Stop', agent_id: 'a1' }), null);
  for (const body of ['', 'not json', '[]', 'null', '{}', '{"hook_event_name":"SessionStart"}']) assert.equal(terminalEventFrom(body), null, body);
});

test('the server answers a hook with an empty 200, so it never decides anything, and only the address of a live session is known', async () => {
  const hooks = await startedHooks();
  const seen: TerminalEvent[] = [];
  const hook = hooks.listen((event) => seen.push(event));
  const url = urlIn(hook.settings);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}$/);
  assert.notEqual(url, urlIn(hooks.listen(() => {}).settings));
  assert.deepEqual(await post(url, '{"hook_event_name":"PermissionRequest"}'), { status: 200, text: '' });
  assert.deepEqual(await post(url, 'broken'), { status: 200, text: '' });
  assert.equal((await post(new URL('/other', url).href, '{"hook_event_name":"Stop"}')).status, 404);
  assert.equal((await fetch(url)).status, 404);
  hook.stop();
  assert.equal((await post(url, '{"hook_event_name":"Stop"}')).status, 404);
  assert.equal(seen.length, 1);
  hooks.close();
});

test('a payload over the size limit is dropped, and claude still gets its answer', async () => {
  const hooks = await startedHooks();
  const seen: TerminalEvent[] = [];
  const url = urlIn(hooks.listen((event) => seen.push(event)).settings);
  const body = JSON.stringify({ hook_event_name: 'Stop', padding: 'x'.repeat(MAX_HOOK_BODY_BYTES) });
  assert.equal((await post(url, body)).status, 200);
  assert.deepEqual(seen, []);
  hooks.close();
});

test('an agent terminal starts claude with its hooks and takes its state from them; a shell gets none, and the address dies with the process', async () => {
  const hooks = await startedHooks();
  const ptys: FakePty[] = [];
  const states: SessionState[] = [];
  let nextId = 0;
  const manager = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        const pty = new FakePty(1000 + ptys.length, file, args, options);
        ptys.push(pty);
        return pty;
      },
      killTree: async (pid) => ({ targets: [pid], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => `s${nextId++}`,
      log: () => {},
      terminalHooks: hooks,
    },
    { data: () => {}, state: (_id, state) => states.push(state) },
  );
  const place = { worktreeId: 'w1', cwd: '/x', env: buildSpawnEnv({ home: '/h', user: 'u', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []), cols: 80, rows: 24 };
  manager.start('terminal', { ...place, claudePath: '/c' });
  manager.start('shell', { ...place, shellPath: '/bin/zsh' });
  assert.deepEqual(ptys[0]!.args.slice(0, 3), ['--session-id', 's0', '--settings']);
  assert.deepEqual(ptys[1]!.args, ['-l']);

  const url = urlIn(ptys[0]!.args[3]!);
  states.length = 0;
  await post(url, '{"hook_event_name":"UserPromptSubmit"}');
  await post(url, JSON.stringify({ hook_event_name: 'PermissionRequest', ...BASH }));
  await post(url, JSON.stringify({ hook_event_name: 'PostToolUse', ...BASH }));
  await post(url, '{"hook_event_name":"Stop"}');
  assert.deepEqual(states, [{ phase: 'working' }, { phase: 'waiting', estimated: false, decision: true }, { phase: 'working' }, { phase: 'waiting', estimated: false }]);

  ptys[0]!.exit(0);
  assert.equal((await post(url, '{"hook_event_name":"UserPromptSubmit"}')).status, 404);
  assert.equal(manager.resume('terminal', 's0', { ...place, claudePath: '/c' }).ok, true);
  assert.deepEqual(ptys[2]!.args.slice(0, 3), ['--resume', 's0', '--settings']);
  assert.notEqual(urlIn(ptys[2]!.args[3]!), url);
  hooks.close();
});
