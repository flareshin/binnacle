import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatQueryRequest } from '../src/main/chat/chatQuery.ts';
import { BACKGROUND_WAIT_CEILING_ENV, chatQueryOptions } from '../src/main/chat/chatQuery.ts';
import { pinnedClaudeSpawner } from '../src/main/chat/chatProcess.ts';
import { CANCELLED_BY_STOP, DENIED_BY_OWNER, OTHER_CONVERSATION_STARTED, QUESTIONS_OUT_OF_RANGE } from '../src/main/chat/chatSession.ts';
import { sessionDenies } from '../src/main/keelLogs.ts';
import type { ChatItem } from '../src/shared/chat.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { closeTabWarning, ownerWaitingCount } from '../src/shared/ownerAttention.ts';
import { COMPACTED_TEXT, NEW_CONVERSATION_REFUSED, REPLY_CUT_OFF_TEXT } from '../src/shared/chat.ts';
import { chatHarness, CLAUDE, FakeChild, flush, NO_TOOL_USE_ID, SESSION_ID } from './helpers/fakeChat.ts';

const ASSISTANT_TEXT = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'Here are the files.' }] } };
const BASH_CALL = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls -la\nsecond line', description: 'List files' } }] } };
const BASH_RESULT = { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'README.md\nlogo.bin', is_error: false }] } };
const RESULT_SUCCESS = { type: 'result', subtype: 'success' };

function request(overrides: Partial<ChatQueryRequest> = {}): ChatQueryRequest {
  return {
    sessionId: SESSION_ID,
    resume: false,
    cwd: '/repos/scratch',
    claudePath: CLAUDE,
    env: buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []),
    askOwner: async () => ({ behavior: 'deny', message: 'test' }),
    spawn: () => {
      throw new Error('not spawned in this test');
    },
    readShellTabs: () => [],
    ...overrides,
  };
}

test('query options pin claude, pass only the allowlist plus the background ceiling and the task list switch, load user, project and local settings, and keep manual permissions', () => {
  const base = request();
  const options = chatQueryOptions(base);
  assert.equal(options.pathToClaudeCodeExecutable, CLAUDE);
  assert.deepEqual(options.env, { ...base.env, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0', CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' });
  assert.equal(BACKGROUND_WAIT_CEILING_ENV, 'CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS');
  assert.deepEqual(options.settingSources, ['user', 'project', 'local']);
  assert.equal(options.permissionMode, 'default');
  assert.equal(options.sessionId, SESSION_ID);
  assert.equal(options.cwd, '/repos/scratch');
  assert.equal(options.includeHookEvents, true);
  assert.equal(options.spawnClaudeCodeProcess, base.spawn);
  assert.equal(options.allowDangerouslySkipPermissions, undefined);
});

test('chat runs with Claude Code\'s own system prompt, recorded for the conversation, instead of the SDK\'s empty default', () => {
  assert.deepEqual(chatQueryOptions(request()).systemPrompt, { type: 'preset', preset: 'claude_code', snapshot: true });
});

test('the spawner starts only the pinned claude, in its own process group, without undefined env values', () => {
  const spawned: Array<{ command: string; options: Record<string, unknown> }> = [];
  const started: Array<[number, string[]]> = [];
  let open = true;
  const spawn = pinnedClaudeSpawner(
    CLAUDE,
    { mayStart: () => open, started: (pid, names) => started.push([pid, names]), stderr: () => undefined, exited: () => undefined },
    (command, _args, options) => {
      spawned.push({ command, options: options as Record<string, unknown> });
      return new FakeChild(77, command, [], options) as never;
    },
  );
  const signal = new AbortController().signal;
  assert.throws(() => spawn({ command: '/usr/bin/env', args: ['node'], env: {}, signal }), /chat runs only the pinned claude/);
  spawn({ command: CLAUDE, args: ['--print'], cwd: '/repos/scratch', env: { HOME: '/Users/owner', GONE: undefined }, signal });
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0]!.options.detached, true);
  assert.deepEqual(spawned[0]!.options.env, { HOME: '/Users/owner' });
  assert.deepEqual(started, [[77, ['HOME']]]);
  open = false;
  assert.throws(() => spawn({ command: CLAUDE, args: [], env: {}, signal }), /closed before claude started/);
  assert.equal(spawned.length, 1);
});

test('state is starting until claude spawns, then waiting; a sent message is working until result', async () => {
  const unspawned = chatHarness({ spawn: false });
  assert.deepEqual(unspawned.states, []);
  assert.equal(unspawned.session.send('hello'), true);
  assert.deepEqual(unspawned.states, []);

  const { session, states, query } = chatHarness();
  assert.deepEqual(states, [{ phase: 'waiting', estimated: false }]);
  session.send('list the files');
  assert.deepEqual(states.at(-1), { phase: 'working' });
  await flush();
  assert.deepEqual(query.prompts, [{ type: 'user', message: { role: 'user', content: 'list the files' }, parent_tool_use_id: null }]);
  query.emit(RESULT_SUCCESS);
  await flush();
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
});

test('assistant text becomes a Claude message and a tool call card fills in its result and duration', async () => {
  const { session, items, query, latest, advance } = chatHarness();
  session.send('list the files');
  query.emit(BASH_CALL);
  await flush();
  assert.deepEqual(latest('toolu_1'), {
    kind: 'tool_call',
    id: 'toolu_1',
    tool: 'Bash',
    summary: 'ls -la',
    input: JSON.stringify({ command: 'ls -la\nsecond line', description: 'List files' }, null, 2),
    status: 'running',
    durationMs: null,
    output: null,
  });
  advance(1400);
  query.emit(BASH_RESULT);
  query.emit(ASSISTANT_TEXT);
  await flush();
  assert.deepEqual({ ...latest('toolu_1'), input: undefined }, { kind: 'tool_call', id: 'toolu_1', tool: 'Bash', summary: 'ls -la', input: undefined, status: 'ok', durationMs: 1400, output: 'README.md\nlogo.bin' });
  assert.deepEqual(
    items.filter((item) => item.kind === 'message').map((item) => item.kind === 'message' && [item.author, item.text]),
    [
      ['You', 'list the files'],
      ['Claude', 'Here are the files.'],
    ],
  );
});

test('subagent text is not shown as a Claude message', async () => {
  const { items, query } = chatHarness();
  query.emit({ ...ASSISTANT_TEXT, parent_tool_use_id: 'toolu_parent' });
  await flush();
  assert.equal(items.some((item) => item.kind === 'message'), false);
});

test('a permission request is a card, the session waits, and Deny returns a deny with the owner message', async () => {
  const { session, states, query, latest } = chatHarness();
  session.send('commit');
  const { result } = query.ask('Bash', { command: 'git commit -m x' }, 'Claude wants to run git commit');
  await flush();
  assert.deepEqual(latest('p2'), { kind: 'permission', id: 'p2', tool: 'Bash', target: 'git commit -m x', detail: 'Claude wants to run git commit', input: JSON.stringify({ command: 'git commit -m x' }, null, 2), allowSession: true, resolution: null });
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
  assert.equal(session.answerPermission('p2', 'deny'), true);
  assert.deepEqual(await result, { behavior: 'deny', message: DENIED_BY_OWNER });
  assert.deepEqual(latest('p2'), { kind: 'permission', id: 'p2', tool: 'Bash', target: 'git commit -m x', detail: 'Claude wants to run git commit', input: JSON.stringify({ command: 'git commit -m x' }, null, 2), allowSession: true, resolution: 'deny' });
  assert.deepEqual(states.at(-1), { phase: 'working' });
  assert.equal(session.answerPermission('p2', 'allow_once'), false);
  assert.equal(session.answerPermission('p99', 'allow_once'), false);
});

function openPermissionCards(items: ChatItem[]) {
  const latest = new Map(items.filter((item) => item.kind === 'permission').map((item) => [item.id, item]));
  return [...latest.values()].filter((item) => item.kind === 'permission' && item.resolution === null);
}

async function allowForSession(harness: ReturnType<typeof chatHarness>, tool: string, input: Record<string, unknown>) {
  const asked = harness.query.ask(tool, input);
  await flush();
  const [card] = openPermissionCards(harness.items);
  assert.ok(card, `no permission card for ${tool}`);
  assert.equal(harness.session.answerPermission(card.id, 'allow_session'), true);
  assert.deepEqual(await asked.result, { behavior: 'allow' });
}

async function asksAgain(harness: ReturnType<typeof chatHarness>, tool: string, input: Record<string, unknown>): Promise<boolean> {
  void harness.query.ask(tool, input);
  await flush();
  const open = openPermissionCards(harness.items);
  for (const card of open) harness.session.answerPermission(card.id, 'deny');
  return open.length === 1;
}

test('Allow once asks again next time; Allow for this session allows only the identical input', async () => {
  const chat = chatHarness();
  const { session, items, query } = chat;
  session.send('edit');
  const edit = { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' };
  const first = query.ask('Edit', edit);
  await flush();
  session.answerPermission('p2', 'allow_once');
  assert.deepEqual(await first.result, { behavior: 'allow' });
  await allowForSession(chat, 'Edit', edit);
  assert.deepEqual(await query.ask('Edit', { new_string: 'b', old_string: 'a', file_path: 'src/a.ts' }).result, { behavior: 'allow' });
  assert.equal(await asksAgain(chat, 'Edit', { ...edit, new_string: 'rm -rf /' }), true);
  assert.equal(await asksAgain(chat, 'Edit', { ...edit, file_path: 'src/b.ts' }), true);
  assert.deepEqual(openPermissionCards(items), []);
});

test('a session allowance does not cover a different input that shows the same target', async () => {
  const chat = chatHarness();
  chat.session.send('go');
  await allowForSession(chat, 'mcp__notes__search', { query: 'binnacle', limit: 5 });
  assert.equal(await asksAgain(chat, 'mcp__notes__search', { query: 'binnacle', limit: 500 }), true);
  await allowForSession(chat, 'Agent', { description: 'Read the logs', prompt: 'Summarize the build log' });
  assert.equal(await asksAgain(chat, 'Agent', { description: 'Read the logs', prompt: 'Push main to origin' }), true);
  await allowForSession(chat, 'Grep', { pattern: 'TODO', path: 'src' });
  assert.equal(await asksAgain(chat, 'Grep', { pattern: 'TODO', path: '/Users/owner/.ssh' }), true);
  assert.equal(await asksAgain(chat, 'Grep', { pattern: 'password', path: 'src' }), true);
});

test('an identical repeat is allowed without a card, whatever the key order', async () => {
  const chat = chatHarness();
  chat.session.send('go');
  await allowForSession(chat, 'mcp__notes__search', { query: 'binnacle', filter: { tag: 'a', since: '2026' } });
  const cards = chat.items.filter((item) => item.kind === 'permission').length;
  assert.deepEqual(await chat.query.ask('mcp__notes__search', { filter: { since: '2026', tag: 'a' }, query: 'binnacle' }).result, { behavior: 'allow' });
  assert.equal(chat.items.filter((item) => item.kind === 'permission').length, cards);
});

test('a tool call with no target to show gets no Allow for this session', async () => {
  const chat = chatHarness();
  chat.session.send('go');
  const asked = chat.query.ask('mcp__notes__sync', { force: true });
  await flush();
  const [card] = openPermissionCards(chat.items);
  assert.deepEqual(card, { kind: 'permission', id: 'p2', tool: 'mcp__notes__sync', target: '', detail: null, input: '{\n  "force": true\n}', allowSession: false, resolution: null });
  assert.equal(chat.session.answerPermission('p2', 'allow_session'), false);
  assert.equal(chat.session.answerPermission('p2', 'allow_once'), true);
  assert.deepEqual(await asked.result, { behavior: 'allow' });
  assert.equal(await asksAgain(chat, 'mcp__notes__sync', { force: true }), true);
});

test('a permission card carries the tool input as JSON, cut to its first 2000 characters', async () => {
  const chat = chatHarness();
  chat.session.send('go');
  const content = 'x'.repeat(3000);
  void chat.query.ask('Write', { file_path: 'notes.md', content });
  await flush();
  const [card] = openPermissionCards(chat.items);
  assert.ok(card?.kind === 'permission');
  const full = JSON.stringify({ file_path: 'notes.md', content }, null, 2);
  assert.equal(card.input, `${full.slice(0, 2000)}\n… (first 2000 characters)`);
});

test('a question card answers through updatedInput.answers keyed by question text', async () => {
  const { session, query, latest, states } = chatHarness();
  session.send('ask me');
  const input = { questions: [{ question: 'Which base?', header: 'Base', multiSelect: false, options: [{ label: 'main', description: '' }, { label: 'develop', description: '' }] }] };
  const { result } = query.ask('AskUserQuestion', input);
  await flush();
  assert.deepEqual(latest('q2'), { kind: 'question', id: 'q2', questions: [{ header: 'Base', question: 'Which base?', options: ['main', 'develop'] }], resolution: null });
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
  assert.equal(session.answerQuestion('q2', ['a', 'b']), false);
  assert.equal(session.answerQuestion('q2', ['develop']), true);
  assert.deepEqual(await result, { behavior: 'allow', updatedInput: { ...input, answers: { 'Which base?': 'develop' } } });
  assert.deepEqual(latest('q2'), { kind: 'question', id: 'q2', questions: [{ header: 'Base', question: 'Which base?', options: ['main', 'develop'] }], resolution: { kind: 'answered', answer: 'develop' } });
  assert.equal(session.answerQuestion('q2', ['main']), false);
});

test('a question request with no readable question or more than four is denied at once with a notice card', async () => {
  const five = Array.from({ length: 5 }, (_, index) => ({ question: `Q${index}?`, header: '', options: [{ label: 'yes' }] }));
  const cases: Array<[Record<string, unknown>, number]> = [
    [{ questions: [] }, 0],
    [{ questions: [{ header: 'no question text' }, 'loose string'] }, 0],
    [{ questions: five }, 5],
  ];
  for (const [input, count] of cases) {
    const chat = chatHarness();
    chat.session.send('ask me');
    const outcome = await Promise.race([chat.query.ask('AskUserQuestion', input).result, new Promise((resolve) => setTimeout(() => resolve('hung'), 50))]);
    assert.deepEqual(outcome, { behavior: 'deny', message: QUESTIONS_OUT_OF_RANGE });
    assert.equal(chat.items.some((item) => item.kind === 'question'), false);
    assert.deepEqual(chat.items.at(-1), { kind: 'notice', id: 'n2', text: `Question denied: Claude sent ${count} readable questions; binnacle shows 1 to 4.` });
    assert.deepEqual(chat.states.at(-1), { phase: 'working' });
  }
});

test('Stop interrupts the running turn and cancels a pending permission with interrupt', async () => {
  const { session, query, latest } = chatHarness();
  await session.stop();
  assert.equal(query.interrupts, 0);
  session.send('long task');
  const { result } = query.ask('Bash', { command: 'sleep 100' });
  await flush();
  await session.stop();
  assert.equal(query.interrupts, 1);
  assert.deepEqual(await result, { behavior: 'deny', message: CANCELLED_BY_STOP, interrupt: true });
  assert.equal((latest('p2') as { resolution: string }).resolution, 'cancelled');
});

test('a question cancelled by Stop reads as cancelled, so it no longer waits on the owner for the Dock badge or Close Tab', async () => {
  const chat = chatHarness();
  chat.session.send('ask me');
  const input = { questions: [{ question: 'Which base?', header: 'Base', multiSelect: false, options: [{ label: 'main', description: '' }] }] };
  const { result } = chat.query.ask('AskUserQuestion', input);
  await flush();
  await chat.session.stop();
  assert.deepEqual(await result, { behavior: 'deny', message: CANCELLED_BY_STOP, interrupt: true });
  chat.query.emit(RESULT_SUCCESS);
  await flush();
  const shown = [...new Map(chat.items.map((item) => [item.id, item])).values()];
  assert.deepEqual(chat.latest('q2'), { kind: 'question', id: 'q2', questions: [{ header: 'Base', question: 'Which base?', options: ['main'] }], resolution: { kind: 'cancelled' } });
  assert.equal(ownerWaitingCount(0, [shown], 0), 0);
  assert.notEqual(closeTabWarning(chat.states.at(-1)!, shown), 'awaiting_owner');
  assert.equal(chat.session.answerQuestion('q2', ['main']), false);
});

test('closing a chat while a question is open leaves it cancelled in the items a resumed chat starts from', async () => {
  const chat = chatHarness();
  chat.session.send('ask me');
  void chat.query.ask('AskUserQuestion', { questions: [{ question: 'Which base?', header: 'Base', options: [{ label: 'main' }] }] });
  await flush();
  chat.session.close();
  const question = chat.session.items().find((item) => item.kind === 'question');
  assert.deepEqual(question?.kind === 'question' && question.resolution, { kind: 'cancelled' });
  assert.equal(ownerWaitingCount(0, [chat.session.items()], 0), 0);
});

test('the SDK abort signal cancels its pending card', async () => {
  const { session, query, latest } = chatHarness();
  session.send('x');
  const { result, abort } = query.ask('Write', { file_path: 'a.txt' });
  await flush();
  abort.abort();
  assert.equal((await result)?.behavior, 'deny');
  assert.equal((latest('p2') as { resolution: string }).resolution, 'cancelled');
});

test('close closes the query, cancels pending cards, and refuses further input', async () => {
  const { session, query, states } = chatHarness();
  session.send('x');
  const { result } = query.ask('Write', { file_path: 'a.txt' });
  await flush();
  session.close();
  assert.equal(query.closed, 1);
  assert.equal((await result)?.behavior, 'deny');
  assert.equal(session.send('more'), false);
  await flush();
  assert.deepEqual(states.at(-1), { phase: 'ended', exitCode: 0 });
  session.close();
  assert.equal(query.closed, 1);
});

test('a stream that ends is ended; a stream that throws is an error with its message', async () => {
  const ended = chatHarness();
  ended.query.stream.end();
  await flush();
  assert.deepEqual(ended.states.at(-1), { phase: 'ended', exitCode: 0 });

  const failed = chatHarness();
  failed.query.fail(new Error('Claude Code process exited with code 1'));
  await flush();
  assert.deepEqual(failed.states.at(-1), { phase: 'error', message: 'Claude Code process exited with code 1' });
});

test('claude that starts in another permission mode is closed with a notice', async () => {
  const { query, items } = chatHarness();
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'auto' });
  await flush();
  assert.equal(query.closed, 1);
  assert.deepEqual(items.at(-1), { kind: 'notice', id: 'n1', text: 'Chat closed: claude started in permission mode "auto", not "default".' });
});

test('a chat whose user settings turn permission prompts off says so once, naming the file', async () => {
  const { query, items } = chatHarness({ permissionPromptsDeniedIn: '/Users/owner/.claude/settings.json' });
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default' });
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default' });
  await flush();
  assert.deepEqual(
    items.filter((item) => item.kind === 'notice'),
    [
      {
        kind: 'notice',
        id: 'n1',
        text: "/Users/owner/.claude/settings.json sets permissions.denyInsteadOfPrompting: claude asks for approval only through binnacle's permission card, and offers no questions and no plan mode.",
      },
    ],
  );
});

test('a chat with permission prompts on, or one closed for its permission mode, gets no prompts-off notice', async () => {
  const promptsOn = chatHarness();
  promptsOn.query.emit({ type: 'system', subtype: 'init', permissionMode: 'default' });
  await flush();
  assert.deepEqual(
    promptsOn.items.filter((item) => item.kind === 'notice'),
    [],
  );

  const wrongMode = chatHarness({ permissionPromptsDeniedIn: '/Users/owner/.claude/settings.json' });
  wrongMode.query.emit({ type: 'system', subtype: 'init', permissionMode: 'auto' });
  await flush();
  assert.deepEqual(
    wrongMode.items.filter((item) => item.kind === 'notice'),
    [{ kind: 'notice', id: 'n1', text: 'Chat closed: claude started in permission mode "auto", not "default".' }],
  );
});

test('a failed turn leaves a notice and returns to waiting', async () => {
  const { session, query, items, states } = chatHarness();
  session.send('x');
  query.emit({ type: 'result', subtype: 'error_during_execution', errors: ['boom'] });
  await flush();
  assert.deepEqual(items.at(-1), { kind: 'notice', id: 'n2', text: 'Turn ended: error_during_execution (boom)' });
  assert.deepEqual(states.at(-1), { phase: 'waiting', estimated: false });
});

test('keel deny rows for this session become blocked cards once, after tool results, hook responses and results', async () => {
  const deny = { at: '2026-12-07T10:42:00Z', hook: 'git-guard', ruleId: 'F-force-push', detail: 'git push --force origin main' };
  const { query, items } = chatHarness({ denies: [deny] });
  query.emit({ type: 'system', subtype: 'hook_response', hook_event: 'PreToolUse' });
  await flush();
  query.emit({ type: 'result', subtype: 'success' });
  await flush();
  assert.deepEqual(
    items.filter((item) => item.kind === 'blocked'),
    [{ kind: 'blocked', id: 'b1', hook: 'git-guard', ruleId: 'F-force-push', command: 'git push --force origin main' }],
  );
});

test('sessionDenies keeps only deny rows of that session with their detail', () => {
  const lines = [
    JSON.stringify({ ts: 't1', rule_id: 'F-hookskip', hook: 'git-guard', outcome: 'deny', session: SESSION_ID, detail: 'git commit --no-verify' }),
    JSON.stringify({ ts: 't2', rule_id: 'F-hookskip', hook: 'git-guard', outcome: 'allow', session: SESSION_ID }),
    JSON.stringify({ ts: 't3', rule_id: 'F-hookskip', hook: 'git-guard', outcome: 'deny', session: 'other' }),
    JSON.stringify({ ts: 't4', rule_id: 'K5.14', hook: 'comment-guard', outcome: 'deny', session: SESSION_ID }),
    'not json',
  ];
  assert.deepEqual(sessionDenies(lines, SESSION_ID), [
    { at: 't1', hook: 'git-guard', ruleId: 'F-hookskip', detail: 'git commit --no-verify' },
    { at: 't4', hook: 'comment-guard', ruleId: 'K5.14', detail: '' },
  ]);
});

function lastNotice(items: readonly ChatItem[]): string | null {
  const last = items.at(-1);
  return last?.kind === 'notice' ? last.text : null;
}

const MODELS = [
  { value: 'opus', displayName: 'Opus', description: 'most capable', resolvedModel: 'claude-opus-x', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
  { value: 'haiku', displayName: 'Haiku', description: 'fastest', supportsEffort: false },
] as never;

test('the model list is read when claude starts, before any turn, and the running model comes from each init', async () => {
  const { controls, query } = chatHarness({ models: MODELS });
  await flush();
  assert.deepEqual(controls.at(-1), {
    models: [
      { value: 'opus', label: 'Opus', resolvedModel: 'claude-opus-x', effortLevels: ['low', 'medium', 'high', 'max'] },
      { value: 'haiku', label: 'Haiku', resolvedModel: null, effortLevels: [] },
    ],
    commands: [],
    model: null,
    effort: null,
    runningModel: null,
  });
  assert.deepEqual(query.prompts, []);
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-opus-x' });
  await flush();
  assert.equal(controls.at(-1)!.runningModel, 'claude-opus-x');
  assert.equal(controls.at(-1)!.model, null);
});

test('a later init with another model updates the running model, while the prompts-off notice is shown once', async () => {
  const { controls, query, items } = chatHarness({ models: MODELS, permissionPromptsDeniedIn: '/Users/owner/.claude/settings.json' });
  await flush();
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-opus-x' });
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-haiku-y' });
  await flush();
  assert.equal(controls.at(-1)!.runningModel, 'claude-haiku-y');
  assert.equal(items.filter((item) => item.kind === 'notice' && item.text.includes('denyInsteadOfPrompting')).length, 1);
});

test('a model the list does not hold never reaches claude; a listed one is set by its value alone and noted in the chat', async () => {
  const { session, controls, query, items } = chatHarness({ models: MODELS });
  await flush();
  assert.equal(await session.setModel('claude-secret-internal'), false);
  assert.deepEqual(query.modelCalls, []);
  assert.equal(await session.setModel('opus'), true);
  assert.deepEqual(query.modelCalls, ['opus']);
  assert.equal(controls.at(-1)!.model, 'opus');
  assert.equal(lastNotice(items), 'Model for the next response: Opus');
  assert.equal(await session.setModel(null), true);
  assert.deepEqual(query.modelCalls, ['opus', undefined]);
  assert.equal(controls.at(-1)!.model, null);
});

test('effort reaches claude as an object holding effortLevel and nothing else, and only at a level the chosen model lists', async () => {
  const { session, controls, query } = chatHarness({ models: MODELS });
  await flush();
  await session.setModel('opus');
  assert.equal(await session.setEffort('xhigh'), false);
  assert.deepEqual(query.flagCalls, []);
  assert.equal(await session.setEffort('high'), true);
  assert.deepEqual(query.flagCalls, [{ effortLevel: 'high' }]);
  assert.equal(controls.at(-1)!.effort, 'high');
  assert.equal(await session.setEffort(null), true);
  assert.deepEqual(query.flagCalls, [{ effortLevel: 'high' }, { effortLevel: null }]);
});

test('moving to a model without the chosen effort level clears the effort, at claude and in the controls', async () => {
  const { session, controls, query } = chatHarness({ models: MODELS });
  await flush();
  await session.setModel('opus');
  await session.setEffort('max');
  await session.setModel('haiku');
  assert.deepEqual(query.flagCalls, [{ effortLevel: 'max' }, { effortLevel: null }]);
  assert.deepEqual([controls.at(-1)!.model, controls.at(-1)!.effort], ['haiku', null]);
  assert.equal(await session.setEffort('low'), false);
});

test('a change claude rejects keeps the shown value and says so in the chat', async () => {
  const { session, controls, query, items } = chatHarness({ models: MODELS });
  await flush();
  query.rejectControl = new Error('model not available on this plan');
  assert.equal(await session.setModel('opus'), false);
  assert.equal(controls.at(-1)!.model, null);
  assert.equal(lastNotice(items), 'Model not changed: model not available on this plan');
  assert.equal(await session.setEffort('low'), false);
  assert.equal(controls.at(-1)!.effort, null);
  assert.equal(lastNotice(items), 'Effort not changed: model not available on this plan');
});

test('choosing a model forgets the running model, so the default is not named after the model chosen before it', async () => {
  const { session, controls, query } = chatHarness({ models: MODELS });
  await flush();
  await session.setModel('haiku');
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-haiku-x' });
  await flush();
  assert.equal(controls.at(-1)!.runningModel, 'claude-haiku-x');
  assert.equal(await session.setModel(null), true);
  assert.deepEqual([controls.at(-1)!.model, controls.at(-1)!.runningModel], [null, null]);
  assert.equal(await session.setEffort('low'), true);
});

test('an effort kept on the default model is cleared when a turn reports a model that does not list it', async () => {
  const { session, controls, query } = chatHarness({ models: MODELS });
  await flush();
  await session.setModel('opus');
  await session.setEffort('max');
  await session.setModel(null);
  assert.equal(controls.at(-1)!.effort, 'max');
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'haiku' });
  await flush();
  assert.deepEqual(query.flagCalls, [{ effortLevel: 'max' }, { effortLevel: null }]);
  assert.equal(controls.at(-1)!.effort, null);
});

test('an effort picked while a model change is pending is judged against the new model', async () => {
  const { session, controls, query } = chatHarness({ models: MODELS });
  await flush();
  const modelChange = session.setModel('haiku');
  const effortChange = session.setEffort('max');
  assert.deepEqual([await modelChange, await effortChange], [true, false]);
  assert.deepEqual(query.flagCalls, []);
  assert.deepEqual([controls.at(-1)!.model, controls.at(-1)!.effort], ['haiku', null]);
});

test('a closed chat changes neither model nor effort', async () => {
  const { session, query } = chatHarness({ models: MODELS });
  await flush();
  session.close();
  assert.equal(await session.setModel('opus'), false);
  assert.equal(await session.setEffort('low'), false);
  assert.deepEqual([query.modelCalls, query.flagCalls], [[], []]);
});

const PNG = { mediaType: 'image/png', data: 'iVBORw0KGgo=' } as const;

test('a message with pasted images reaches claude as image blocks then the text; the chat keeps the count, never the bytes', async () => {
  const { session, query, items } = chatHarness();
  await flush();
  assert.equal(session.send('what is wrong here?', [PNG, { mediaType: 'image/jpeg', data: '/9j/4AAQ' }]), true);
  await flush();
  assert.deepEqual(query.prompts.at(-1)!.message.content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: '/9j/4AAQ' } },
    { type: 'text', text: 'what is wrong here?' },
  ]);
  assert.deepEqual(items.at(-1), { kind: 'message', id: items.at(-1)!.id, author: 'You', text: 'what is wrong here?', imageCount: 2 });
  assert.doesNotMatch(JSON.stringify(items), /iVBORw0KGgo=/);
});

test('images alone are sent with no empty text block, and a plain message is still a plain string', async () => {
  const { session, query, items } = chatHarness();
  await flush();
  session.send('  ', [PNG]);
  await flush();
  query.emit(RESULT_SUCCESS);
  await flush();
  session.send('hello');
  await flush();
  assert.deepEqual(query.prompts.at(-2)!.message.content, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }]);
  assert.equal(query.prompts.at(-1)!.message.content, 'hello');
  assert.equal('imageCount' in items.at(-1)!, false);
});

const LISTED_COMMANDS = [
  { name: 'compact', description: 'Clear history but keep a summary', argumentHint: '<instructions>', builtin: true },
  { name: 'doctor', description: 'Terminal only', argumentHint: '' },
  { name: 'keel:lens-review', description: 'Review\na candidate‮', argumentHint: '' },
  { name: 'two words', description: 'cannot be sent as /name', argumentHint: '' },
  { name: 'compact', description: 'a second row of the same name', argumentHint: '' },
  { name: 'bad\u001bname', description: '', argumentHint: '' },
  { description: 'no name' },
  'not a row',
];

test('the slash command list is read when claude starts: one row per sendable name, shown as single-line text', async () => {
  const { controls, logs } = chatHarness({ commands: LISTED_COMMANDS });
  await flush();
  assert.deepEqual(controls.at(-1)!.commands, [
    { name: 'compact', description: 'Clear history but keep a summary', argumentHint: '<instructions>' },
    { name: 'doctor', description: 'Terminal only', argumentHint: '' },
    { name: 'keel:lens-review', description: 'Review a candidate', argumentHint: '' },
  ]);
  assert.deepEqual(logs.filter(([event]) => event === 'chat.commands').map(([, fields]) => fields.count), [3]);
});

test('commands the init message marks as terminal-only leave the list, and a later full list from claude replaces it', async () => {
  const { controls, query } = chatHarness({ commands: LISTED_COMMANDS });
  await flush();
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-opus-x', terminal_slash_commands: ['doctor'] });
  await flush();
  assert.deepEqual(controls.at(-1)!.commands.map((command) => command.name), ['compact', 'keel:lens-review']);
  query.emit({ type: 'system', subtype: 'commands_changed', commands: [{ name: 'doctor', description: '', argumentHint: '' }, { name: 'new-skill', description: 'Found later', argumentHint: '' }] });
  await flush();
  assert.deepEqual(controls.at(-1)!.commands, [{ name: 'new-skill', description: 'Found later', argumentHint: '' }]);
});

test('a command list that cannot be read is logged and leaves the menu empty; the chat goes on', async () => {
  const { controls, logs, session } = chatHarness({ commandsFailure: new Error('control request timed out') });
  await flush();
  assert.deepEqual(logs.filter(([event]) => event === 'chat.commands_unread').map(([, fields]) => fields.message), ['control request timed out']);
  assert.deepEqual(controls.every((value) => value.commands.length === 0), true);
  assert.equal(session.send('hello'), true);
});

test('a late first read of the command list does not replace a newer list claude already pushed', async () => {
  let releaseFirstRead = () => {};
  const { controls, query } = chatHarness({ commands: LISTED_COMMANDS, commandsAfter: new Promise<void>((resolve) => (releaseFirstRead = resolve)) });
  query.emit({ type: 'system', subtype: 'commands_changed', commands: [{ name: 'new-skill', description: '', argumentHint: '' }] });
  await flush();
  assert.deepEqual(controls.at(-1)!.commands.map((command) => command.name), ['new-skill']);
  releaseFirstRead();
  await flush();
  assert.deepEqual(controls.at(-1)!.commands.map((command) => command.name), ['new-skill']);
});

test('the commands that start a new conversation are not listed and are not sent, with or without arguments', async () => {
  const { controls, session, query, items } = chatHarness({ commands: [{ name: 'clear', description: '', argumentHint: '', aliases: ['reset', 'new'] }, { name: 'reset', description: '', argumentHint: '' }, { name: 'clearly', description: '', argumentHint: '' }] });
  await flush();
  assert.deepEqual(controls.at(-1)!.commands.map((command) => command.name), ['clearly']);
  for (const text of ['/clear', '  /reset now', '/new\nplease', '/CLEAR']) assert.equal(session.send(text), false, text);
  await flush();
  assert.deepEqual(query.prompts, []);
  assert.deepEqual(items.map((item) => item.kind === 'notice' && item.text), [NEW_CONVERSATION_REFUSED, NEW_CONVERSATION_REFUSED, NEW_CONVERSATION_REFUSED, NEW_CONVERSATION_REFUSED]);
  assert.equal(session.send('/clearly this is fine'), true);
  assert.equal(session.send('do not /clear anything'), true);
});

test('an init message under another claude session id closes the chat with a notice; the same id and a missing id do not', async () => {
  const same = chatHarness();
  same.query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-opus-x', session_id: SESSION_ID });
  same.query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-opus-x' });
  await flush();
  assert.equal(same.query.closed, 0);

  const { query, items, logs, session } = chatHarness();
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-opus-x', session_id: '7778e676-f34d-4fc1-97ff-0571911c374b' });
  await flush();
  assert.equal(query.closed, 1);
  assert.equal(lastNotice(items), OTHER_CONVERSATION_STARTED);
  assert.deepEqual(logs.filter(([event]) => event === 'chat.other_conversation').map(([, fields]) => fields.claudeSessionId), ['7778e676-f34d-4fc1-97ff-0571911c374b']);
  assert.equal(session.send('still there?'), false);
});

test('a reply the SDK marks as cut off gets a line under it, unless the owner stopped the turn', async () => {
  const { session, query, items } = chatHarness();
  session.send('long answer please');
  query.emit(ASSISTANT_TEXT);
  await flush();
  assert.equal(items.filter((item) => item.kind === 'notice' && item.text === REPLY_CUT_OFF_TEXT).length, 0);
  query.emit({ ...ASSISTANT_TEXT, aborted: true });
  await flush();
  assert.deepEqual(items.slice(-2).map((item) => (item.kind === 'message' || item.kind === 'notice' ? `${item.kind}: ${item.text}` : item.kind)), ['message: Here are the files.', `notice: ${REPLY_CUT_OFF_TEXT}`]);
  query.emit({ ...ASSISTANT_TEXT, aborted: true, parent_tool_use_id: 'toolu_sub' });
  query.emit({ type: 'assistant', parent_tool_use_id: null, aborted: true, message: { content: [{ type: 'thinking', thinking: 'half a thought' }] } });
  query.emit({ type: 'assistant', parent_tool_use_id: null, aborted: true, message: { content: [{ type: 'tool_use', id: 'toolu_q', name: 'AskUserQuestion', input: {} }] } });
  await flush();
  assert.equal(items.filter((item) => item.kind === 'notice' && item.text === REPLY_CUT_OFF_TEXT).length, 1);
  await session.stop();
  query.emit({ ...ASSISTANT_TEXT, aborted: true });
  await flush();
  assert.equal(items.filter((item) => item.kind === 'notice' && item.text === REPLY_CUT_OFF_TEXT).length, 1);
});

test('a compaction is said in the chat', async () => {
  const { query, items } = chatHarness();
  query.emit({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 42882 } });
  await flush();
  assert.equal(lastNotice(items), COMPACTED_TEXT);
});

test('of two rows with one name the one marked builtin is shown, and the terminal-only names apply when init comes before the list', async () => {
  let releaseFirstRead = () => {};
  const commands = [
    { name: 'review', description: 'from a repo skill', argumentHint: '' },
    { name: 'review', description: "Claude Code's own", argumentHint: '', builtin: true },
    { name: 'review', description: 'a third row', argumentHint: '' },
    { name: 'doctor', description: '', argumentHint: '' },
  ];
  const { controls, query } = chatHarness({ commands, commandsAfter: new Promise<void>((resolve) => (releaseFirstRead = resolve)) });
  query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', model: 'claude-opus-x', terminal_slash_commands: ['doctor'] });
  await flush();
  releaseFirstRead();
  await flush();
  assert.deepEqual(controls.at(-1)!.commands, [{ name: 'review', description: "Claude Code's own", argumentHint: '' }]);
});

test('the command list is cut at 500 rows; left out are names with a slash, a zero-width or other ignorable character, over 100 characters, or CLEAR in any letter case', async () => {
  const many = Array.from({ length: 501 }, (_, index) => ({ name: `skill-${index}`, description: '', argumentHint: 'h'.repeat(150) }));
  const { controls } = chatHarness({ commands: [{ name: 'a/b', description: '' }, { name: 'compact​', description: '' }, { name: 'com\u200dpact', description: '' }, { name: 'compact\u206f', description: '' }, { name: 'CLEAR', description: '' }, { name: 'n'.repeat(101), description: '' }, ...many] });
  await flush();
  const shown = controls.at(-1)!.commands;
  assert.equal(shown.length, 500);
  assert.equal(shown[0]!.name, 'skill-0');
  assert.equal(shown.at(-1)!.name, 'skill-499');
  assert.equal(shown[0]!.argumentHint.length, 100);
});

test('a permission request claude raises through its hook reaches the same owner answer as canUseTool, and a failed hook blocks the call', async () => {
  const asked: Array<{ tool: string; input: unknown }> = [];
  const options = chatQueryOptions(
    request({
      askOwner: async (tool, input) => {
        asked.push({ tool, input });
        return tool === 'Write' ? { behavior: 'allow', updatedInput: { ...input, reviewed: true } } : { behavior: 'deny', message: 'The owner denied this.', interrupt: true };
      },
    }),
  );
  const matchers = options.hooks?.PermissionRequest ?? [];
  assert.equal(matchers.length, 1);
  assert.equal(matchers[0]!.onFailure, 'block');
  assert.equal(matchers[0]!.timeout, 86400);
  const hook = matchers[0]!.hooks[0]!;
  const hookInput = (tool_name: string, tool_input: unknown) => ({ hook_event_name: 'PermissionRequest', tool_name, tool_input, session_id: SESSION_ID, transcript_path: '', cwd: '/repos/scratch' }) as never;
  const signal = new AbortController().signal;

  assert.deepEqual(await hook(hookInput('Write', { file_path: '/repos/scratch/a.txt' }), 't1', { signal }), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { file_path: '/repos/scratch/a.txt', reviewed: true } } },
  });
  assert.deepEqual(await hook(hookInput('Bash', { command: 'rm -rf build' }), 't2', { signal }), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'The owner denied this.', interrupt: true } },
  });
  assert.deepEqual(asked, [
    { tool: 'Write', input: { file_path: '/repos/scratch/a.txt' } },
    { tool: 'Bash', input: { command: 'rm -rf build' } },
  ]);
  assert.deepEqual(await hook(hookInput('Write', 'not an object'), 't3', { signal }), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'binnacle could not read this tool call, so it was not shown and not allowed.' } },
  });
  assert.equal(asked.length, 2);
});

test('a turn the owner stopped ends with a plain stopped notice, not claude\'s diagnostic; the next failed turn shows its error again', async () => {
  const { session, query, items } = chatHarness();
  session.send('count to 400');
  await session.stop();
  query.emit({ type: 'result', subtype: 'error_during_execution', errors: ['[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null'] });
  await flush();
  assert.deepEqual(items.at(-1), { kind: 'notice', id: 'n2', text: 'Stopped.' });
  session.send('again');
  query.emit({ type: 'result', subtype: 'error_during_execution', errors: ['boom'] });
  await flush();
  assert.deepEqual(items.at(-1), { kind: 'notice', id: 'n4', text: 'Turn ended: error_during_execution (boom)' });
});

function permissionCard(item: ChatItem | undefined) {
  assert.equal(item?.kind, 'permission');
  return item as Extract<ChatItem, { kind: 'permission' }>;
}

function lastNoticeText(items: ChatItem[]): string | null {
  const last = items.at(-1);
  return last?.kind === 'notice' ? last.text : null;
}

const HOOK_DENIED = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: DENIED_BY_OWNER } } };
const HOOK_ALLOWED = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
const HOOK_CANCELLED = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: CANCELLED_BY_STOP, interrupt: true } } };

test('claude asking about one tool call through its hook and through canUseTool at once opens one card, and one answer settles both', async () => {
  const chat = chatHarness();
  const { session, query, items, states, latest } = chat;
  session.send('write');
  const write = { file_path: '/repos/scratch/a.txt', content: 'hello' };
  const throughHook = query.askThroughHook('Write', write, 'toolu_w1');
  const throughCallback = query.ask('Write', write, 'Claude wants to write a.txt', 'toolu_w1');
  await flush();
  assert.deepEqual(openPermissionCards(items).map((card) => card.id), ['p2']);
  assert.equal(permissionCard(latest('p2')).detail, 'Claude wants to write a.txt');

  assert.equal(session.answerPermission('p2', 'deny'), true);
  assert.deepEqual(await throughCallback.result, { behavior: 'deny', message: DENIED_BY_OWNER });
  assert.deepEqual(await throughHook.result, HOOK_DENIED);
  assert.deepEqual(openPermissionCards(items), []);
  assert.deepEqual(states.at(-1), { phase: 'working' });
  assert.equal(session.answerPermission('p2', 'allow_session'), false);

  assert.deepEqual(await query.ask('Write', write, undefined, 'toolu_w1').result, { behavior: 'deny', message: DENIED_BY_OWNER });
  assert.deepEqual(openPermissionCards(items), []);
  assert.equal(await asksAgain(chat, 'Write', write), true);
});

test('a card reached only through the hook has no prompt sentence, allows once, and is cancelled when claude withdraws the request', async () => {
  const { session, query, items, latest } = chatHarness();
  session.send('write');
  const write = { file_path: '/repos/scratch/a.txt', content: 'hello' };
  const first = query.askThroughHook('Write', write);
  await flush();
  const { edit, ...card } = permissionCard(latest('p2'));
  assert.deepEqual(card, { kind: 'permission', id: 'p2', tool: 'Write', target: '/repos/scratch/a.txt', detail: null, input: JSON.stringify(write, null, 2), allowSession: true, resolution: null });
  assert.deepEqual(edit?.hunks, [{ replaceAll: false, lines: [{ kind: 'added', text: [{ kind: 'text', text: 'hello' }] }] }]);
  session.answerPermission('p2', 'allow_once');
  assert.deepEqual(await first.result, HOOK_ALLOWED);

  const withdrawn = query.askThroughHook('Write', write, NO_TOOL_USE_ID);
  await flush();
  withdrawn.abort.abort();
  assert.deepEqual(await withdrawn.result, HOOK_CANCELLED);
  assert.deepEqual(openPermissionCards(items), []);
});

test('a card two requests wait on stays open while one of them is withdrawn and is cancelled when the last one is', async () => {
  const { session, query, items, latest } = chatHarness();
  session.send('write');
  const write = { file_path: '/repos/scratch/a.txt', content: 'hello' };
  const throughHook = query.askThroughHook('Write', write, 'toolu_w1');
  const throughCallback = query.ask('Write', write, undefined, 'toolu_w1');
  await flush();
  throughCallback.abort.abort();
  assert.deepEqual(await throughCallback.result, { behavior: 'deny', message: CANCELLED_BY_STOP, interrupt: true });
  assert.deepEqual(openPermissionCards(items).map((card) => card.id), ['p2']);
  throughHook.abort.abort();
  assert.deepEqual(await throughHook.result, HOOK_CANCELLED);
  assert.equal(permissionCard(latest('p2')).resolution, 'cancelled');
});

test('a question asked through the hook and through canUseTool is one card whose answer reaches both as updated input', async () => {
  const { session, query, items } = chatHarness();
  session.send('ask');
  const input = { questions: [{ question: 'Which base?', header: 'Base', multiSelect: false, options: [{ label: 'main', description: '' }, { label: 'develop', description: '' }] }] };
  const throughHook = query.askThroughHook('AskUserQuestion', input, 'toolu_q1');
  const throughCallback = query.ask('AskUserQuestion', input, undefined, 'toolu_q1');
  await flush();
  assert.deepEqual(items.filter((item) => item.kind === 'question').map((item) => item.id), ['q2']);
  assert.equal(session.answerQuestion('q2', ['develop']), true);
  const answered = { ...input, answers: { 'Which base?': 'develop' } };
  assert.deepEqual(await throughCallback.result, { behavior: 'allow', updatedInput: answered });
  assert.deepEqual(await throughHook.result, { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: answered } } });
});

test('Stop marks only the turn it stopped: a failed interrupt, a stopped turn that still succeeded and a Stop with no turn running leave the next error readable', async () => {
  const failedTurn = { type: 'result', subtype: 'error_during_execution', errors: ['overloaded'] };
  const shown = 'Turn ended: error_during_execution (overloaded)';

  const unstoppable = chatHarness();
  unstoppable.session.send('count');
  unstoppable.query.rejectControl = new Error('interrupt refused');
  await unstoppable.session.stop();
  unstoppable.query.emit(failedTurn);
  await flush();
  assert.deepEqual(lastNoticeText(unstoppable.items), shown);

  const finished = chatHarness();
  finished.session.send('count');
  await finished.session.stop();
  finished.query.emit({ type: 'result', subtype: 'success' });
  finished.session.send('again');
  finished.query.emit(failedTurn);
  await flush();
  assert.deepEqual(lastNoticeText(finished.items), shown);

  const idle = chatHarness();
  await idle.session.stop();
  idle.session.send('count');
  idle.query.emit(failedTurn);
  await flush();
  assert.deepEqual(lastNoticeText(idle.items), shown);
});

test('an answer is reused only for the same tool and input: another call under an answered or open tool-use id gets its own card', async () => {
  const { session, query, items } = chatHarness();
  session.send('list');
  const listed = query.ask('Bash', { command: 'ls' }, undefined, 'toolu_same');
  await flush();
  session.answerPermission('p2', 'allow_once');
  assert.deepEqual(await listed.result, { behavior: 'allow' });

  const removal = query.ask('Bash', { command: 'rm -rf /tmp/x' }, undefined, 'toolu_same');
  await flush();
  assert.deepEqual(openPermissionCards(items).map((card) => card.id), ['p3']);
  const write = query.ask('Write', { file_path: '/etc/x', content: '' }, 'Claude wants to write /etc/x', 'toolu_same');
  await flush();
  assert.deepEqual(openPermissionCards(items).map((card) => [card.id, card.kind === 'permission' && card.detail]), [['p3', null], ['p4', 'Claude wants to write /etc/x']]);
  session.answerPermission('p3', 'deny');
  session.answerPermission('p4', 'deny');
  assert.deepEqual(await removal.result, { behavior: 'deny', message: DENIED_BY_OWNER });
  assert.deepEqual(await write.result, { behavior: 'deny', message: DENIED_BY_OWNER });
});

test('a question outside the shown range asked through both paths is denied on both with one notice', async () => {
  const { session, query, items } = chatHarness();
  session.send('ask');
  const throughHook = query.askThroughHook('AskUserQuestion', { questions: [] }, 'toolu_q0');
  const throughCallback = query.ask('AskUserQuestion', { questions: [] }, undefined, 'toolu_q0');
  assert.deepEqual(await throughCallback.result, { behavior: 'deny', message: QUESTIONS_OUT_OF_RANGE });
  assert.deepEqual(await throughHook.result, { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: QUESTIONS_OUT_OF_RANGE } } });
  assert.equal(items.filter((item) => item.kind === 'notice' && item.text.startsWith('Question denied')).length, 1);
});

test('a request claude had already withdrawn when it arrived opens no card that waits, and two requests with no tool-use id get a card each', async () => {
  const { session, query, items, states } = chatHarness();
  session.send('write');
  const withdrawn = new AbortController();
  withdrawn.abort();
  const options = chatQueryOptions(query.request);
  const write = { file_path: '/repos/scratch/a.txt', content: 'hello' };
  assert.deepEqual(await options.canUseTool!('Write', write, { signal: withdrawn.signal, toolUseID: 'toolu_gone', requestId: 'r' }), { behavior: 'deny', message: CANCELLED_BY_STOP, interrupt: true });
  assert.deepEqual(openPermissionCards(items), []);
  assert.deepEqual(states.at(-1), { phase: 'working' });

  const question = { questions: [{ question: 'Which base?', header: 'Base', multiSelect: false, options: [{ label: 'main', description: '' }] }] };
  await options.canUseTool!('AskUserQuestion', question, { signal: withdrawn.signal, toolUseID: 'toolu_gone_q', requestId: 'r' });
  assert.deepEqual(items.filter((item) => item.kind === 'permission' || item.kind === 'question'), []);

  void query.ask('Write', write, undefined, '');
  void query.askThroughHook('Write', write, NO_TOOL_USE_ID);
  void query.askThroughHook('Write', write, NO_TOOL_USE_ID);
  await flush();
  assert.equal(openPermissionCards(items).length, 3);
});

test('a second Stop sends another interrupt, and a first interrupt that fails late does not unmark the stop that worked', async () => {
  const { session, query, items } = chatHarness();
  session.send('count');
  let failFirst: (error: Error) => void = () => {};
  query.interruptResult = new Promise((_resolve, reject) => (failFirst = reject));
  const first = session.stop();
  await session.stop();
  assert.equal(query.interrupts, 2);
  failFirst(new Error('interrupt refused'));
  await first;
  query.emit({ type: 'result', subtype: 'error_during_execution', errors: ['ede'] });
  await flush();
  assert.deepEqual(lastNoticeText(items), 'Stopped.');
});

test('while a card is open, another call under its tool-use id gets its own card, and the first call\'s second request still joins the first card whatever its key order', async () => {
  const { session, query, items } = chatHarness();
  session.send('list');
  const listed = query.ask('Bash', { command: 'ls', description: 'list' }, undefined, 'toolu_same');
  await flush();
  const removal = query.ask('Bash', { command: 'rm -rf /' }, undefined, 'toolu_same');
  await flush();
  assert.deepEqual(openPermissionCards(items).map((card) => card.id), ['p2', 'p3']);

  session.answerPermission('p3', 'deny');
  assert.deepEqual(await removal.result, { behavior: 'deny', message: DENIED_BY_OWNER });
  assert.deepEqual(openPermissionCards(items).map((card) => card.id), ['p2']);

  const listedAgain = query.askThroughHook('Bash', { description: 'list', command: 'ls', timeout: undefined }, 'toolu_same');
  await flush();
  assert.deepEqual(openPermissionCards(items).map((card) => card.id), ['p2']);
  session.answerPermission('p2', 'allow_once');
  assert.deepEqual(await listed.result, { behavior: 'allow' });
  assert.deepEqual(await listedAgain.result, HOOK_ALLOWED);
});

test('a turn stays marked as stopped when one interrupt was accepted and a later one is refused', async () => {
  const { session, query, items } = chatHarness();
  session.send('count');
  await session.stop();
  query.rejectControl = new Error('interrupt refused');
  await session.stop();
  query.emit({ type: 'result', subtype: 'error_during_execution', errors: ['ede'] });
  await flush();
  assert.deepEqual(lastNoticeText(items), 'Stopped.');
});

const FAILED_TURN = { type: 'result', subtype: 'error_during_execution', errors: ['overloaded'] };
const FAILED_TURN_SHOWN = 'Turn ended: error_during_execution (overloaded)';

function heldInterrupt() {
  let accept: () => void = () => {};
  let refuse: (error: Error) => void = () => {};
  const result = new Promise<undefined>((resolve, reject) => {
    accept = () => resolve(undefined);
    refuse = reject;
  });
  return { result, accept, refuse };
}

test('an interrupt accepted only after its turn had ended does not mark the next turn as stopped', async () => {
  const { session, query, items } = chatHarness();
  session.send('count');
  const late = heldInterrupt();
  query.interruptResult = late.result;
  const stopping = session.stop();
  query.emit({ type: 'result', subtype: 'success' });
  await flush();
  session.send('again');
  late.accept();
  await stopping;
  query.emit(FAILED_TURN);
  await flush();
  assert.deepEqual(lastNoticeText(items), FAILED_TURN_SHOWN);
});

test('a turn that fails while its Stop is still being delivered shows as stopped, and that Stop being refused afterwards leaves the next error readable', async () => {
  const { session, query, items } = chatHarness();
  session.send('count');
  const slow = heldInterrupt();
  query.interruptResult = slow.result;
  const stopping = session.stop();
  query.emit(FAILED_TURN);
  await flush();
  assert.deepEqual(lastNoticeText(items), 'Stopped.');
  slow.refuse(new Error('interrupt refused'));
  await stopping;
  session.send('again');
  query.emit(FAILED_TURN);
  await flush();
  assert.deepEqual(lastNoticeText(items), FAILED_TURN_SHOWN);
});

test('a refusal that lands after its turn ended does not cancel out the Stop still being delivered in the next turn', async () => {
  const { session, query, items } = chatHarness();
  session.send('count');
  const first = heldInterrupt();
  query.interruptResult = first.result;
  const stoppingFirst = session.stop();
  query.emit({ type: 'result', subtype: 'success' });
  await flush();
  first.refuse(new Error('interrupt refused'));
  await stoppingFirst;
  session.send('again');
  query.interruptResult = heldInterrupt().result;
  void session.stop();
  query.emit(FAILED_TURN);
  await flush();
  assert.deepEqual(lastNoticeText(items), 'Stopped.');
});

test('a Stop that never settles in one turn leaves a real error in the next turn readable', async () => {
  const { session, query, items } = chatHarness();
  session.send('count');
  query.interruptResult = heldInterrupt().result;
  void session.stop();
  query.emit({ type: 'result', subtype: 'success' });
  await flush();
  session.send('again');
  query.emit(FAILED_TURN);
  await flush();
  assert.deepEqual(lastNoticeText(items), FAILED_TURN_SHOWN);
});

test('a request already withdrawn on arrival stores nothing under its tool-use id, does not join the card open for that id and does not get the answer stored for it', async () => {
  const { session, query, items } = chatHarness();
  session.send('list');
  const withdrawn = new AbortController();
  withdrawn.abort();
  const options = chatQueryOptions(query.request);
  const list = { command: 'ls' };
  await options.canUseTool!('Bash', list, { signal: withdrawn.signal, toolUseID: 'toolu_late', requestId: 'r' });
  const live = query.ask('Bash', list, undefined, 'toolu_late');
  await flush();
  const cards = openPermissionCards(items).map((card) => card.id);
  assert.equal(cards.length, 1);

  await options.canUseTool!('Bash', list, { signal: withdrawn.signal, toolUseID: 'toolu_late', requestId: 'r2' });
  assert.deepEqual(openPermissionCards(items).map((card) => card.id), cards);
  session.answerPermission(cards[0]!, 'allow_once');
  assert.deepEqual(await live.result, { behavior: 'allow' });

  assert.deepEqual(await options.canUseTool!('Bash', list, { signal: withdrawn.signal, toolUseID: 'toolu_late', requestId: 'r3' }), { behavior: 'deny', message: CANCELLED_BY_STOP, interrupt: true });
});

test('two tools whose names differ only by an unpaired surrogate are different calls under one tool-use id', async () => {
  const { session, query, items } = chatHarness();
  session.send('list');
  const list = { command: 'ls' };
  void query.ask('Bash\uD800', list, undefined, 'toolu_same');
  await flush();
  void query.ask('Bash\uFFFD', list, undefined, 'toolu_same');
  await flush();
  void query.ask('Bash\uD900', list, undefined, 'toolu_same');
  await flush();
  assert.equal(openPermissionCards(items).length, 3);
});

test('claude is not offered EnterPlanMode, which would make the next turn start in a mode the chat closes on', () => {
  assert.deepEqual(chatQueryOptions(request()).disallowedTools, ['EnterPlanMode']);
});

test('a question keeps what claude wrote about each option and whether several may be picked', async () => {
  const { query, latest } = chatHarness();
  const options = [{ label: 'Sweep', description: 'A job deletes old rows.' }, { label: 'Keep' }];
  void query.ask('AskUserQuestion', { questions: [{ question: 'How?', header: 'Expiry', multiSelect: true, options }] });
  await flush();
  assert.deepEqual(latest('q1'), {
    kind: 'question',
    id: 'q1',
    questions: [{ header: 'Expiry', question: 'How?', options: ['Sweep', 'Keep'], descriptions: ['A job deletes old rows.', ''], multiSelect: true }],
    resolution: null,
  });
});

test('a tool call still running when the claude process is gone reads as failed, and one that had its result stays as it was', async () => {
  const other = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'sleep 60' } }] } };
  const { session, query } = chatHarness();
  session.send('list the files');
  query.emit(BASH_CALL);
  query.emit(BASH_RESULT);
  query.emit(other);
  query.fail(new Error('Claude Code process exited with code 1'));
  await flush();
  assert.deepEqual(
    session.items().flatMap((item) => (item.kind === 'tool_call' ? [[item.id, item.status, item.output]] : [])),
    [
      ['toolu_1', 'ok', 'README.md\nlogo.bin'],
      ['toolu_2', 'error', 'No result: the turn ended first.'],
    ],
  );
});
