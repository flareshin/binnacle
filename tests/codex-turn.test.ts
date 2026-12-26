import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test, { type TestContext } from 'node:test';
import { configChangedText, HOOK_FAILED_TEXT, HOOK_NOT_REGISTERED_TEXT, unexpectedHookText, type CodexGuard } from '../src/main/codex/codexGuard.ts';
import type { CodexEvent } from '../src/main/codex/codexEvents.ts';
import { codexServerArgs } from '../src/main/codex/codexLimits.ts';
import { CODEX_CANDIDATES, CODEX_NO_THREAD_TEXT, CODEX_NOT_LIMITED_TEXT, CODEX_UNREADABLE_CONFIG_TEXT, codexTurnStarter, findCodex, mcpStartedText, type CodexTurnEnd } from '../src/main/codex/codexTurn.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';

const ENV = { HOME: '/home/owner', PATH: '/usr/bin' } as never;
const THREAD = '01a26d9e-9e66-7263-a188-580142d3960d';
const PROFILE = 'binnacle_test';
const GRACE_MS = 20;

type Message = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code: number } };
type Answers = Record<string, unknown>;

const LIMITED_THREAD = { thread: { id: THREAD }, sandbox: { type: 'readOnly', networkAccess: false }, activePermissionProfile: { id: PROFILE }, approvalPolicy: 'on-request', approvalsReviewer: 'user' };
const ANSWERS: Answers = {
  initialize: { codexHome: '/home/owner/.codex' },
  'config/read': { config: { mcp_servers: { notion: {} } } },
  'thread/start': LIMITED_THREAD,
  'thread/resume': LIMITED_THREAD,
  'turn/start': { turn: { id: 'turn-1' } },
  'turn/interrupt': {},
};

class FakeServer extends EventEmitter {
  pid: number | undefined = 77;
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killedWith: string[] = [];
  received: Message[] = [];
  #unread = '';

  constructor(answers: Answers = ANSWERS) {
    super();
    this.stdin.on('data', (chunk: Buffer) => {
      const lines = (this.#unread + chunk.toString()).split('\n');
      this.#unread = lines.pop() ?? '';
      for (const line of lines) {
        const message = JSON.parse(line) as Message;
        this.received.push(message);
        const answer = message.method === undefined ? undefined : answers[message.method];
        if (message.id === undefined || answer === undefined) continue;
        this.say(answer instanceof Error ? { id: message.id, error: { code: -32600, message: answer.message } } : { id: message.id, result: answer });
      }
    });
  }

  say(message: unknown): void {
    this.stdout.write(`${JSON.stringify(message)}\n`);
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    this.say({ method, params: { threadId: THREAD, ...params } });
  }

  methods(): (string | undefined)[] {
    return this.received.map((message) => message.method);
  }

  sent(method: string): Record<string, unknown> | undefined {
    return this.received.find((message) => message.method === method)?.params;
  }

  kill(signal: string): boolean {
    this.killedWith.push(signal);
    return true;
  }
}

function startedTurn(server = new FakeServer(), { threadId = null as string | null, groupGone = false, progressFile = undefined as string | undefined, env = ENV, guard = null as CodexGuard | null, cwd = '/repo/wt', newProfile = (): string => PROFILE } = {}) {
  const spawned: { command: string; args: readonly string[]; options: Record<string, unknown> }[] = [];
  const events: CodexEvent[] = [];
  const ends: CodexTurnEnd[] = [];
  const signalled: [number, string][] = [];
  const start = codexTurnStarter({
    spawnChild: (command, args, options) => {
      spawned.push({ command, args, options: options as Record<string, unknown> });
      return server as never;
    },
    signalGroup: (pid, signal) => {
      if (groupGone) throw new Error('kill ESRCH');
      signalled.push([pid, signal]);
    },
    graceMs: GRACE_MS,
    configPollMs: GRACE_MS,
    newProfile,
  });
  const turn = start(
    { codexPath: '/opt/homebrew/bin/codex', cwd, env, threadId, prompt: 'hello codex', guard, ...(progressFile !== undefined && { progressFile }) },
    { event: (event) => events.push(event), done: (end) => ends.push(end) },
  );
  return { server, turn, spawned, events, ends, signalled };
}

async function settled(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await new Promise((resolve) => setImmediate(resolve));
}

const pastGrace = () => new Promise((resolve) => setTimeout(resolve, GRACE_MS * 3));

test('codex is looked for in the two install folders, in order', async () => {
  assert.deepEqual([...CODEX_CANDIDATES], ['/opt/homebrew/bin/codex', '/usr/local/bin/codex']);
  assert.equal(await findCodex(async () => true), '/opt/homebrew/bin/codex');
  assert.equal(await findCodex(async (file) => file === '/usr/local/bin/codex'), '/usr/local/bin/codex');
  assert.equal(await findCodex(async () => false), null);
});

test('a first turn starts the pinned codex in the worktree, asks for a limited thread, and only then sends the prompt', async () => {
  const { server, turn, spawned, events } = startedTurn();
  await settled();
  assert.deepEqual(spawned, [{ command: '/opt/homebrew/bin/codex', args: codexServerArgs({ hooks: false }), options: { cwd: '/repo/wt', env: { HOME: '/home/owner', PATH: '/usr/bin' }, stdio: ['pipe', 'pipe', 'pipe'], detached: true } }]);
  assert.equal(turn.pid, 77);
  assert.deepEqual(server.methods(), ['initialize', 'initialized', 'config/read', 'thread/start', 'turn/start']);
  assert.deepEqual(server.sent('config/read'), { cwd: '/repo/wt', includeLayers: false });
  const thread = server.sent('thread/start')!;
  assert.deepEqual((thread.config as Record<string, unknown>).mcp_servers, { notion: { enabled: false } });
  assert.equal((thread.config as Record<string, unknown>).default_permissions, PROFILE);
  assert.deepEqual(server.sent('turn/start'), { threadId: THREAD, input: [{ type: 'text', text: 'hello codex', text_elements: [] }] });
  assert.deepEqual(events, [{ type: 'thread', threadId: THREAD }]);
});

test('a later turn resumes the thread and asks for the same limits again', async () => {
  const first = startedTurn();
  const later = startedTurn(new FakeServer(), { threadId: THREAD });
  await settled();
  assert.deepEqual(later.server.sent('thread/resume'), { ...first.server.sent('thread/start'), threadId: THREAD, excludeTurns: true });
  assert.equal(later.server.sent('thread/start'), undefined);
});

test('each turn names its permission profile anew, so a project config cannot add to it', async () => {
  const names = new Set<unknown>();
  for (const _turn of [1, 2]) {
    const server = new FakeServer();
    codexTurnStarter({ spawnChild: () => server as never, signalGroup: () => {} })({ codexPath: '/c', cwd: '/w', env: ENV, threadId: null, prompt: 'x', guard: null }, { event: () => {}, done: () => {} });
    await settled();
    const { default_permissions: name } = server.sent('thread/start')!.config as Record<string, unknown>;
    assert.match(String(name), /^binnacle_[0-9a-f]{24}$/);
    names.add(name);
    server.emit('close', 0);
  }
  assert.equal(names.size, 2);
});

test('a turn whose limits cannot be confirmed is ended before the prompt is sent, and says why', async () => {
  const cases: [string, Answers][] = [
    [CODEX_NOT_LIMITED_TEXT, { 'thread/start': { ...LIMITED_THREAD, sandbox: { type: 'workspaceWrite', networkAccess: false } } }],
    [CODEX_NOT_LIMITED_TEXT, { 'thread/start': { ...LIMITED_THREAD, approvalsReviewer: 'auto_review' } }],
    [CODEX_NOT_LIMITED_TEXT, { initialize: {} }],
    [CODEX_UNREADABLE_CONFIG_TEXT, { 'config/read': {} }],
    [CODEX_NO_THREAD_TEXT, { 'thread/start': { ...LIMITED_THREAD, thread: { id: '--last' } } }],
    ['no rollout found', { 'thread/start': new Error('no rollout found') }],
  ];
  for (const [text, changed] of cases) {
    const { server, events, signalled } = startedTurn(new FakeServer({ ...ANSWERS, ...changed }));
    await settled();
    assert.deepEqual(events, [{ type: 'failure', text }]);
    assert.deepEqual(signalled[0], [77, 'SIGTERM']);
    assert.equal(server.methods().includes('turn/start'), false);
    server.emit('close', null);
  }
});

test('an MCP server that starts anyway ends the turn; one codex reports as off does not', async () => {
  const { server, events, signalled } = startedTurn();
  await settled();
  server.say({ method: 'mcpServer/startupStatus/updated', params: { name: 'notion', status: 'cancelled' } });
  await settled();
  assert.deepEqual(signalled, []);
  server.say({ method: 'mcpServer/startupStatus/updated', params: { name: 'notion', status: 'starting' } });
  await settled();
  assert.deepEqual(events.at(-1), { type: 'failure', text: mcpStartedText('notion') });
  assert.deepEqual(signalled, [[77, 'SIGTERM']]);
  server.emit('close', null);
});

test('what this thread reports is handed on, what another thread reports is not, and the server is let go when the turn completes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, events, ends, signalled } = startedTurn();
  await settled();
  const item = { id: 'i', type: 'agentMessage', text: `before${String.fromCharCode(0x2028)}after` };
  server.notify('item/completed', { threadId: 'another', item });
  server.notify('turn/completed', { threadId: 'another', turn: { status: 'completed' } });
  server.notify('item/completed', { item });
  await settled();
  assert.deepEqual(events.slice(1), [{ type: 'item', completed: true, item }]);
  assert.equal(server.stdin.writableEnded, false);
  server.notify('turn/completed', { turn: { status: 'completed', error: null } });
  await settled();
  assert.equal(server.stdin.writableEnded, true);
  server.emit('close', 0);
  t.mock.timers.tick(GRACE_MS * 3);
  assert.deepEqual(ends, [{ exitCode: 0, stderrTail: '' }]);
  assert.deepEqual(signalled, []);
});

test('a server that does not leave after its turn is ended, then killed', async () => {
  const { server, signalled } = startedTurn();
  await settled();
  server.notify('turn/completed', { turn: { status: 'completed' } });
  await pastGrace();
  await pastGrace();
  assert.deepEqual(signalled, [[77, 'SIGTERM'], [77, 'SIGKILL']]);
  server.emit('close', null);
});

test('a request waits for the owner, and Deny declines it once', async () => {
  const { server, turn, events } = startedTurn();
  await settled();
  server.say({ id: 0, method: 'item/commandExecution/requestApproval', params: { threadId: THREAD, itemId: 'i', command: 'touch x' } });
  await settled();
  assert.deepEqual(events.at(-1), { type: 'asks', ask: { id: '0', wants: 'command', itemId: 'i', command: 'touch x', cwd: null, reason: null, input: { command: 'touch x' }, grantable: false } });
  assert.equal(server.received.some((message) => message.id === 0), false);
  assert.equal(turn.deny('9'), false);
  assert.equal(turn.deny('0'), true);
  assert.equal(turn.deny('0'), false);
  await settled();
  assert.deepEqual(server.received.at(-1), { id: 0, result: { decision: 'decline' } });
});

const FILE_CHANGE_ASK = 'item/fileChange/requestApproval';

test('a turn without a guard can allow a file change of its own thread once, and no other request', async () => {
  const { server, turn } = startedTurn();
  assert.deepEqual(Object.getOwnPropertyNames(Object.getPrototypeOf(turn)).sort(), ['allow', 'constructor', 'deny', 'interrupt', 'kill']);
  await settled();
  const asks: [string, Record<string, unknown>][] = [
    ['item/commandExecution/requestApproval', { threadId: THREAD, kind: 'command' }],
    ['item/permissions/requestApproval', { threadId: THREAD }],
    [FILE_CHANGE_ASK, { threadId: 'another-thread' }],
    [FILE_CHANGE_ASK, { threadId: THREAD, grantRoot: '/repo' }],
  ];
  asks.forEach(([method, params], id) => server.say({ id: `ask-${id}`, method, params: { itemId: 'i', ...params } }));
  server.say({ id: 'edit', method: FILE_CHANGE_ASK, params: { threadId: THREAD, itemId: 'i' } });
  await settled();
  asks.forEach((_ask, id) => assert.equal(turn.allow(`ask-${id}`), false, String(id)));
  assert.equal(turn.allow('unknown'), false);
  assert.equal(turn.allow('edit'), true);
  assert.equal(turn.allow('edit'), false);
  assert.equal(turn.deny('edit'), false);
  asks.forEach((_ask, id) => turn.deny(`ask-${id}`));
  await settled();
  assert.deepEqual(server.received.slice(-5).map((message) => message.result), [{ decision: 'accept' }, { decision: 'decline' }, { permissions: {}, scope: 'turn' }, { decision: 'decline' }, { decision: 'decline' }]);
});

test('nothing can be allowed once the owner has pressed Stop', async () => {
  const { server, turn } = startedTurn();
  await settled();
  server.say({ id: 'edit', method: FILE_CHANGE_ASK, params: { threadId: THREAD, itemId: 'i' } });
  await settled();
  turn.interrupt();
  assert.equal(turn.allow('edit'), false);
  await settled();
  assert.equal(server.received.some((message) => message.id === 'edit'), false);
  server.emit('close', 0);
});

test('a request binnacle has no card for is refused at once, and one codex resolves itself can no longer be denied', async () => {
  const { server, turn, events } = startedTurn();
  await settled();
  server.say({ id: 'x', method: 'mcpServer/elicitation/request', params: { threadId: THREAD } });
  await settled();
  assert.equal(server.received.at(-1)?.error?.code, -32601);
  server.say({ id: 3, method: 'item/fileChange/requestApproval', params: { threadId: THREAD, itemId: 'i' } });
  server.notify('serverRequest/resolved', { requestId: 3 });
  await settled();
  assert.deepEqual(events.at(-1), { type: 'settled', askId: '3' });
  assert.equal(turn.deny('3'), false);
});

test('interrupting asks codex to stop the turn, and signals nothing when codex does', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, turn, signalled } = startedTurn();
  await settled();
  turn.interrupt();
  await settled();
  assert.deepEqual(server.sent('turn/interrupt'), { threadId: THREAD, turnId: 'turn-1' });
  server.notify('turn/completed', { turn: { status: 'interrupted' } });
  await settled();
  server.emit('close', 0);
  t.mock.timers.tick(GRACE_MS * 3);
  assert.deepEqual(signalled, []);
});

test('interrupting ends the process group when the turn has not begun, codex refuses, or codex does not answer in time', async () => {
  const early = startedTurn();
  early.turn.interrupt();
  assert.deepEqual(early.signalled, [[77, 'SIGTERM']]);
  early.server.emit('close', null);

  const refused = startedTurn(new FakeServer({ ...ANSWERS, 'turn/interrupt': new Error('no active turn') }));
  await settled();
  refused.turn.interrupt();
  await settled();
  assert.deepEqual(refused.signalled[0], [77, 'SIGTERM']);
  refused.server.emit('close', null);

  const silent = startedTurn(new FakeServer({ ...ANSWERS, 'turn/interrupt': undefined }));
  await settled();
  silent.turn.interrupt();
  await settled();
  await pastGrace();
  assert.deepEqual(silent.signalled[0], [77, 'SIGTERM']);
  silent.server.emit('close', null);
});

test('a turn is told the worktree\'s progress notes file in BINNACLE_PROGRESS_FILE, on a copy of the pinned environment, with the same arguments', () => {
  const pinned = buildSpawnEnv({ home: '/home/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []);
  const progressFile = '/Users/owner/Library/Application Support/binnacle/progress/f0bc43e8d428ce97.md';
  const { spawned } = startedTurn(new FakeServer(), { env: pinned as never, progressFile });
  assert.deepEqual(spawned[0]?.args, codexServerArgs({ hooks: false }));
  assert.deepEqual(spawned[0]?.options.env, { ...pinned, BINNACLE_PROGRESS_FILE: progressFile });
  assert.equal('BINNACLE_PROGRESS_FILE' in pinned, false);
  assert.equal(Object.isFrozen(pinned), true);
});

test('a codex that cannot be started ends the turn once with the reason, and stopping it afterwards signals nothing', async () => {
  const server = new FakeServer({});
  server.pid = undefined;
  const { turn, ends, signalled } = startedTurn(server);
  server.emit('error', new Error('spawn /opt/homebrew/bin/codex ENOENT'));
  server.emit('close', null);
  await settled();
  assert.equal(turn.pid, null);
  assert.deepEqual(ends, [{ exitCode: null, stderrTail: 'spawn /opt/homebrew/bin/codex ENOENT' }]);
  turn.interrupt();
  turn.kill();
  assert.deepEqual(signalled, []);
  assert.deepEqual(server.killedWith, []);
});

test('kill signals the process group codex leads, so the commands it started end too; once the turn has ended it signals nothing', () => {
  const { server, turn, signalled } = startedTurn();
  turn.kill();
  assert.deepEqual(signalled, [[77, 'SIGTERM']]);
  server.emit('close', null);
  turn.kill();
  assert.deepEqual(signalled, [[77, 'SIGTERM']]);
});

test('when the group cannot be signalled, kill signals codex itself', () => {
  const { server, turn } = startedTurn(new FakeServer(), { groupGone: true });
  turn.kill();
  assert.deepEqual(server.killedWith, ['SIGTERM']);
  server.emit('close', null);
});

test('only the last 2000 characters of stderr are kept, read as UTF-8 also when a character is split across two chunks', async () => {
  const { server, ends } = startedTurn(new FakeServer({}));
  const bytes = Buffer.from('é', 'utf8');
  server.stderr.write('a'.repeat(1500));
  server.stderr.write(bytes.subarray(0, 1));
  server.stderr.write(bytes.subarray(1));
  server.stderr.write('b'.repeat(1499));
  await settled();
  server.emit('close', 3);
  assert.deepEqual(ends, [{ exitCode: 3, stderrTail: `${'a'.repeat(500)}é${'b'.repeat(1499)}` }]);
});

test('a codex that closes its input early, or prints a line that is not a message, does not throw in the app', async () => {
  const { server, events } = startedTurn();
  assert.doesNotThrow(() => server.stdin.emit('error', new Error('write EPIPE')));
  await settled();
  server.stdout.write('not json\n[1,2]\nnull\n{"id":99,"result":{}}\n');
  await settled();
  assert.deepEqual(events, [{ type: 'thread', threadId: THREAD }]);
});

function guardedTurn(t: TestContext, change: (keel: Record<string, unknown>) => unknown[] = (keel) => [keel]) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'binnacle-turn-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const guard: CodexGuard = { hooksFile: path.join(cwd, 'hooks.json'), hooksText: '{}', scripts: [] };
  writeFileSync(guard.hooksFile, guard.hooksText);
  const keel = { key: 'keel', sourcePath: guard.hooksFile, eventName: 'preToolUse', handlerType: 'command', matcher: 'Bash|apply_patch', enabled: true, currentHash: 'sha256:1' };
  const answers: Answers = { ...ANSWERS, 'hooks/list': { data: [{ hooks: change(keel) }] } };
  const started = startedTurn(new FakeServer(answers), { guard, cwd });
  t.after(() => started.server.emit('close', null));
  const hookRan = (callId: string, changed: Record<string, unknown> = {}) =>
    started.server.notify('hook/completed', { run: { id: `pre-tool-use:0:${guard.hooksFile}:${callId}`, eventName: 'preToolUse', sourcePath: guard.hooksFile, displayOrder: 0, status: 'completed', entries: [], ...changed } });
  const ask = (id: string, itemId: string, method = COMMAND_ASK) => started.server.say({ id, method, params: { threadId: THREAD, kind: 'command', itemId, command: 'touch x', cwd } });
  return { ...started, guard, answers, hookRan, ask };
}

const COMMAND_ASK = 'item/commandExecution/requestApproval';

test("a guarded turn turns hooks on, trusts only keel's, and sends the prompt after codex has listed it twice", async (t) => {
  const { server, spawned } = guardedTurn(t, (keel) => [keel, { ...keel, key: 'mine', sourcePath: '/elsewhere' }]);
  await settled();
  assert.deepEqual(spawned[0]?.args, codexServerArgs({ hooks: true }));
  assert.deepEqual(server.methods(), ['initialize', 'initialized', 'config/read', 'hooks/list', 'thread/start', 'hooks/list', 'turn/start']);
  assert.deepEqual((server.sent('thread/start')!.config as Record<string, unknown>).hooks, { state: { keel: { enabled: true, trusted_hash: 'sha256:1' }, mine: { enabled: false } } });
});

test("a guarded turn is ended before the prompt when keel's hook is not listed, or the list changes while the thread opens", async (t) => {
  const missing = guardedTurn(t, () => []);
  const changing = guardedTurn(t);
  changing.server.stdin.on('data', (chunk: Buffer) => {
    if (chunk.toString().includes('"thread/start"')) changing.answers['hooks/list'] = { data: [{ hooks: [] }] };
  });
  await settled();
  for (const { server, events, signalled } of [missing, changing]) {
    assert.deepEqual(events, [{ type: 'failure', text: HOOK_NOT_REGISTERED_TEXT }]);
    assert.deepEqual(signalled[0], [77, 'SIGTERM']);
    assert.equal(server.methods().includes('turn/start'), false);
  }
});

test('a guarded turn can allow only a request whose own call the hook let pass, once for each pass', async (t) => {
  const { server, turn, hookRan, ask, events } = guardedTurn(t);
  await settled();
  hookRan('call_1');
  hookRan('call_2');
  ask('judged', 'call_1');
  ask('again', 'call_1');
  ask('unjudged', 'call_3');
  ask('edit', 'call_2', FILE_CHANGE_ASK);
  ask('unjudged-edit', 'call_4', FILE_CHANGE_ASK);
  await settled();
  assert.deepEqual(events.flatMap((event) => (event.type === 'asks' ? [event.ask.grantable] : [])), [true, false, false, true, false]);
  assert.deepEqual(['judged', 'again', 'unjudged', 'edit', 'unjudged-edit'].map((id) => turn.allow(id)), [true, false, false, true, false]);
  await settled();
  assert.deepEqual(server.received.slice(-2), [{ id: 'judged', result: { decision: 'accept' } }, { id: 'edit', result: { decision: 'accept' } }]);
});

test('what the hook blocks is handed on and the turn goes on; a hook that fails or is not keel’s ends the turn', async (t) => {
  const blocked = guardedTurn(t);
  await settled();
  blocked.hookRan('call_1', { status: 'blocked', entries: [{ kind: 'feedback', text: '[F-hookskip] git-guard: blocked' }] });
  await settled();
  assert.deepEqual(blocked.events.at(-1), { type: 'blocked', id: `pre-tool-use:0:${blocked.guard.hooksFile}:call_1`, hook: 'git-guard', ruleId: 'F-hookskip', reason: '[F-hookskip] git-guard: blocked' });
  assert.deepEqual(blocked.signalled, []);

  for (const [changed, text] of [[{ status: 'failed' }, HOOK_FAILED_TEXT], [{ sourcePath: '/elsewhere' }, unexpectedHookText('/elsewhere')]] as const) {
    const { turn, hookRan, ask, events, signalled } = guardedTurn(t);
    await settled();
    hookRan('call_1', changed);
    ask('0', 'call_1');
    await settled();
    assert.deepEqual(events.at(-1), { type: 'failure', text });
    assert.deepEqual(signalled[0], [77, 'SIGTERM']);
    assert.equal(turn.allow('0'), false);
  }
});

test('a guarded turn ends when the hook or the Codex config changes, at the latest when Allow is pressed', async (t) => {
  const pressed = guardedTurn(t);
  await settled();
  pressed.hookRan('call_1');
  pressed.ask('0', 'call_1');
  await settled();
  writeFileSync(pressed.guard.hooksFile, '{ }');
  assert.equal(pressed.turn.allow('0'), false);
  assert.deepEqual(pressed.events.at(-1), { type: 'failure', text: configChangedText(pressed.guard.hooksFile) });
  assert.equal(pressed.server.received.some((message) => message.id === '0'), false);

  const idle = guardedTurn(t);
  await settled();
  const config = path.join(path.dirname(idle.guard.hooksFile), 'config.toml');
  writeFileSync(config, 'model = "x"\n');
  await pastGrace();
  assert.deepEqual(idle.events.at(-1), { type: 'failure', text: configChangedText(config) });
  assert.deepEqual(idle.signalled[0], [77, 'SIGTERM']);
});
