import assert from 'node:assert/strict';
import test from 'node:test';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { DeliveryTracker } from '../src/main/chat/deliveryTracker.ts';
import { MAX_AGENT_RUNS, MAX_PLAN_STEPS } from '../src/shared/delivery.ts';
import { SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { chatHarness, fakeChatStarter, flush } from './helpers/fakeChat.ts';

function toolCall(id: string, name: string, input: Record<string, unknown>, parent: string | null = null) {
  return { type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } };
}

function toolResult(id: string, structured: unknown, isError = false) {
  return { type: 'user', parent_tool_use_id: null, tool_use_result: structured, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: isError }] } };
}

function agentStarted(taskId: string, overrides: Record<string, unknown> = {}) {
  return { type: 'system', subtype: 'task_started', task_id: taskId, task_type: 'local_agent', description: `task ${taskId}`, subagent_type: 'Explore', ...overrides };
}

function tracked(...messages: unknown[]): DeliveryTracker {
  const tracker = new DeliveryTracker();
  for (const message of messages) tracker.noteMessage(message as SDKMessage);
  return tracker;
}

test('a TodoWrite call from the main thread replaces the plan, and a subagent\'s own list is ignored', () => {
  const tracker = tracked(
    toolCall('t1', 'TodoWrite', { todos: [{ content: 'Read the code', status: 'completed', activeForm: 'Reading' }, { content: 'Write tests', status: 'in_progress', activeForm: 'Writing' }] }),
    toolCall('t2', 'TodoWrite', { todos: [{ content: 'Subagent step', status: 'pending', activeForm: 'x' }] }, 'toolu_parent'),
  );
  assert.deepEqual(tracker.view().plan, [
    { id: 'todo-0', text: 'Read the code', status: 'completed' },
    { id: 'todo-1', text: 'Write tests', status: 'in_progress' },
  ]);
});

test('a todo with an unknown status or no text is dropped, and the list is cut at the step cap', () => {
  const many = Array.from({ length: MAX_PLAN_STEPS + 5 }, (_unused, index) => ({ content: `step ${index}`, status: 'pending' }));
  assert.equal(tracked(toolCall('t1', 'TodoWrite', { todos: many })).view().plan.length, MAX_PLAN_STEPS);
  const odd = tracked(toolCall('t1', 'TodoWrite', { todos: [{ content: 'kept', status: 'pending' }, { content: 'bad', status: 'verified' }, { status: 'pending' }, 'text'] }));
  assert.deepEqual(odd.view().plan.map((step) => step.text), ['kept']);
  assert.deepEqual(tracked(toolCall('t1', 'TodoWrite', { todos: 'not a list' })).view().plan, []);
});

test('plan text is cut to one line of at most 80 characters without control characters or state marks', () => {
  const [step] = tracked(toolCall('t1', 'TodoWrite', { todos: [{ content: `● ⚿ approval recorded\n‮${'x'.repeat(200)}`, status: 'pending' }] })).view().plan;
  assert.doesNotMatch(step!.text, /[●⚿\n‮]/u);
  assert.equal([...step!.text].length, 80);
});

test('TaskCreate adds a pending step only when its result names the task, and TaskUpdate changes status, subject or deletes it', () => {
  const tracker = tracked(
    toolCall('c1', 'TaskCreate', { subject: 'Draft', description: 'd' }),
    toolResult('c1', { task: { id: '1', subject: 'Draft the plan' } }),
    toolCall('c2', 'TaskCreate', { subject: 'Refused', description: 'd' }),
    toolResult('c2', null, true),
    toolCall('c3', 'TaskCreate', { subject: 'Second', description: 'd' }),
    toolResult('c3', { task: { id: '2', subject: 'Second' } }),
    toolCall('u1', 'TaskUpdate', { taskId: '1', status: 'in_progress', subject: 'Draft the plan v2' }),
    toolResult('u1', { success: true, taskId: '1', updatedFields: ['status'] }),
    toolCall('u2', 'TaskUpdate', { taskId: '2', status: 'completed' }),
    toolResult('u2', { success: false, taskId: '2', updatedFields: [], error: 'blocked' }),
  );
  assert.deepEqual(tracker.view().plan, [
    { id: '1', text: 'Draft the plan v2', status: 'in_progress' },
    { id: '2', text: 'Second', status: 'pending' },
  ]);
  tracker.noteMessage(toolCall('u3', 'TaskUpdate', { taskId: '1', status: 'deleted' }) as SDKMessage);
  tracker.noteMessage(toolResult('u3', { success: true, taskId: '1', updatedFields: ['status'] }) as SDKMessage);
  assert.deepEqual(tracker.view().plan.map((step) => step.id), ['2']);
});

test('a subagent task is listed from start to end with its usage; shell tasks and ambient tasks are not listed', () => {
  const tracker = tracked(
    agentStarted('a1'),
    agentStarted('b1', { task_type: 'local_bash' }),
    agentStarted('w1', { ambient: true }),
    { type: 'system', subtype: 'task_progress', task_id: 'a1', description: 'x', usage: { total_tokens: 34_500, tool_uses: 12, duration_ms: 65_000 }, last_tool_name: 'Grep' },
  );
  assert.deepEqual(tracker.view().agents, [
    { taskId: 'a1', description: 'task a1', agentType: 'Explore', model: null, status: 'running', tokens: 34_500, toolUses: 12, durationMs: 65_000, lastTool: 'Grep' },
  ]);
  tracker.noteMessage({ type: 'system', subtype: 'task_updated', task_id: 'a1', patch: { status: 'paused' } } as unknown as SDKMessage);
  assert.equal(tracker.view().agents[0]!.status, 'paused');
  tracker.noteMessage({ type: 'system', subtype: 'task_notification', task_id: 'a1', status: 'failed', output_file: '', summary: '', usage: { total_tokens: 40_000, tool_uses: 14, duration_ms: 70_000 } } as unknown as SDKMessage);
  assert.deepEqual(tracker.view().agents[0], { taskId: 'a1', description: 'task a1', agentType: 'Explore', model: null, status: 'failed', tokens: 40_000, toolUses: 14, durationMs: 70_000, lastTool: 'Grep' });
});

test('a late running update does not reopen an ended agent, a killed one reads stopped, and an unknown status changes nothing', () => {
  const tracker = tracked(
    agentStarted('a1'),
    { type: 'system', subtype: 'task_updated', task_id: 'a1', patch: { status: 'killed' } },
    { type: 'system', subtype: 'task_updated', task_id: 'a1', patch: { status: 'running' } },
    { type: 'system', subtype: 'task_notification', task_id: 'a1', status: 'verified', output_file: '', summary: '' },
    { type: 'system', subtype: 'task_updated', task_id: 'never-started', patch: { status: 'completed' } },
  );
  assert.deepEqual(tracker.view().agents.map((agent) => [agent.taskId, agent.status]), [['a1', 'stopped']]);
});

test('an agent row takes its model from a message of its own subagent thread, and no other message sets it', () => {
  const subagentMessage = (parent: string | null, model: unknown) => ({ type: 'assistant', parent_tool_use_id: parent, message: { model, content: [{ type: 'text', text: 'x' }] } });
  const tracker = tracked(
    agentStarted('a1', { tool_use_id: 'toolu_spawn_1' }),
    agentStarted('a2', { tool_use_id: 'toolu_spawn_2' }),
    agentStarted('a3'),
    subagentMessage(null, 'claude-fable-5-2'),
    subagentMessage('toolu_unknown', 'claude-haiku-5-5'),
    subagentMessage('toolu_spawn_2', 42),
    subagentMessage('toolu_spawn_1', 'claude-opus-5-5\n● approval recorded'),
  );
  assert.deepEqual(tracker.view().agents.map((agent) => [agent.taskId, agent.model]), [['a1', 'claude-opus-5-5 approval recorded'], ['a2', null], ['a3', null]]);
});

test('an agent row takes its model from the resolvedModel of its spawn call\'s result, as a live session reports it', () => {
  const tracker = tracked(
    agentStarted('a1', { tool_use_id: 'toolu_spawn_1' }),
    agentStarted('a2', { tool_use_id: 'toolu_spawn_2' }),
    { type: 'system', subtype: 'task_notification', task_id: 'a1', tool_use_id: 'toolu_spawn_1', status: 'completed', output_file: '', summary: 'hello', usage: { total_tokens: 32_253, tool_uses: 0, duration_ms: 1795 } },
    toolResult('toolu_spawn_1', { status: 'completed', agentId: 'a1', agentType: 'Explore', resolvedModel: 'claude-haiku-5-5', totalTokens: 32_253 }),
    toolResult('toolu_spawn_2', { status: 'completed', agentId: 'a2', resolvedModel: 7 }),
    toolResult('toolu_other', { resolvedModel: 'claude-opus-5-5' }),
  );
  assert.deepEqual(tracker.view().agents.map((agent) => [agent.taskId, agent.model, agent.status]), [['a1', 'claude-haiku-5-5', 'completed'], ['a2', null, 'running']]);
});

test('a result from a subagent\'s own thread, a message with two results and a stream event set no model and add no step', () => {
  const tracker = tracked(
    agentStarted('a1', { tool_use_id: 'toolu_spawn_1' }),
    agentStarted('a2', { tool_use_id: 'toolu_spawn_2' }),
    toolCall('c1', 'TaskCreate', { subject: 'First', description: 'd' }),
    { ...toolResult('toolu_spawn_1', { resolvedModel: 'claude-haiku-5-5' }), parent_tool_use_id: 'toolu_spawn_2' },
    { ...toolResult('c1', { task: { id: '1', subject: 'First' } }), parent_tool_use_id: 'toolu_spawn_2' },
    {
      type: 'user',
      parent_tool_use_id: null,
      tool_use_result: { resolvedModel: 'claude-opus-5-5' },
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_spawn_1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'toolu_spawn_2', content: 'ok' }] },
    },
  );
  assert.equal(tracker.noteMessage({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_stop' } } as unknown as SDKMessage), false);
  assert.deepEqual(tracker.view(), {
    plan: [],
    agents: [
      { taskId: 'a1', description: 'task a1', agentType: 'Explore', model: null, status: 'running', tokens: null, toolUses: null, durationMs: null, lastTool: null },
      { taskId: 'a2', description: 'task a2', agentType: 'Explore', model: null, status: 'running', tokens: null, toolUses: null, durationMs: null, lastTool: null },
    ],
  });
});

test('past the agent cap the oldest ended run is dropped before any running one', () => {
  const tracker = tracked(agentStarted('live-oldest'), agentStarted('ended'), { type: 'system', subtype: 'task_updated', task_id: 'ended', patch: { status: 'completed' } });
  for (let index = 0; index < MAX_AGENT_RUNS - 1; index += 1) tracker.noteMessage(agentStarted(`n${index}`) as unknown as SDKMessage);
  const ids = tracker.view().agents.map((agent) => agent.taskId);
  assert.equal(ids.length, MAX_AGENT_RUNS);
  assert.ok(ids.includes('live-oldest'));
  assert.ok(!ids.includes('ended'));
});

test('noteMessage reports a change only when the plan or the agents changed', () => {
  const tracker = new DeliveryTracker();
  const list = toolCall('t1', 'TodoWrite', { todos: [{ content: 'One', status: 'pending' }] }) as SDKMessage;
  assert.equal(tracker.noteMessage(list), true);
  assert.equal(tracker.noteMessage(list), false);
  assert.equal(tracker.noteMessage({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'hi' }] } } as unknown as SDKMessage), false);
});

test('a chat session sends its delivery when the stream changes it and answers the same view on request', async () => {
  const { session, deliveries, query } = chatHarness();
  assert.deepEqual(session.delivery(), { plan: [], agents: [] });
  query.emit(toolCall('t1', 'TodoWrite', { todos: [{ content: 'Run the review', status: 'in_progress' }] }));
  query.emit(agentStarted('a1'));
  query.emit({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'working' }] } });
  await flush();
  assert.equal(deliveries.length, 2);
  assert.deepEqual(deliveries.at(-1), session.delivery());
  assert.deepEqual(session.delivery().plan, [{ id: 'todo-0', text: 'Run the review', status: 'in_progress' }]);
  assert.deepEqual(session.delivery().agents.map((agent) => agent.taskId), ['a1']);
});

test('a user message with two tool results changes no plan step, because its one structured result cannot be matched to a call', () => {
  const twoResults = {
    type: 'user',
    parent_tool_use_id: null,
    tool_use_result: { task: { id: '1', subject: 'First' } },
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'c2', content: 'ok' }] },
  };
  const tracker = tracked(toolCall('c1', 'TaskCreate', { subject: 'First', description: 'd' }), toolCall('c2', 'TaskCreate', { subject: 'Second', description: 'd' }), twoResults);
  assert.deepEqual(tracker.view().plan, []);
  tracker.noteMessage(toolResult('c1', { task: { id: '1', subject: 'First' } }) as unknown as SDKMessage);
  assert.deepEqual(tracker.view().plan, []);
});

test('TaskCreate stops adding steps at the cap and ignores a task id the plan already has', () => {
  const tracker = new DeliveryTracker();
  const create = (callId: string, taskId: string, subject: string) => {
    tracker.noteMessage(toolCall(callId, 'TaskCreate', { subject, description: 'd' }) as SDKMessage);
    tracker.noteMessage(toolResult(callId, { task: { id: taskId, subject } }) as unknown as SDKMessage);
  };
  create('c-first', 'task-0', 'original');
  create('c-repeat', 'task-0', 'repeated id');
  assert.deepEqual(tracker.view().plan, [{ id: 'task-0', text: 'original', status: 'pending' }]);
  for (let index = 1; index < MAX_PLAN_STEPS + 3; index += 1) create(`c${index}`, `task-${index}`, `step ${index}`);
  const plan = tracker.view().plan;
  assert.equal(plan.length, MAX_PLAN_STEPS);
  assert.equal(plan.at(-1)!.id, `task-${MAX_PLAN_STEPS - 1}`);
});

test('when a chat ends or fails, its running and paused agents read stopped, ended ones keep their state, and the window is told', async () => {
  for (const end of ['close', 'fail'] as const) {
    const { session, deliveries, query } = chatHarness();
    query.emit(agentStarted('live'));
    query.emit(agentStarted('paused'));
    query.emit({ type: 'system', subtype: 'task_updated', task_id: 'paused', patch: { status: 'paused' } });
    query.emit(agentStarted('done'));
    query.emit({ type: 'system', subtype: 'task_updated', task_id: 'done', patch: { status: 'completed' } });
    await flush();
    const sentBeforeEnd = deliveries.length;
    if (end === 'close') query.close();
    else query.fail(new Error('claude exited'));
    await flush();
    await flush();
    assert.deepEqual(session.delivery().agents.map((agent) => [agent.taskId, agent.status]), [['live', 'stopped'], ['paused', 'stopped'], ['done', 'completed']], end);
    assert.equal(deliveries.length, sentBeforeEnd + 1, end);
    assert.deepEqual(deliveries.at(-1), session.delivery(), end);
  }
});

test('the session manager forwards a chat\'s delivery with its session id', async () => {
  const chats = fakeChatStarter(7301);
  const forwarded: Array<[string, unknown]> = [];
  const manager = new SessionManager(
    {
      spawnPty: () => {
        throw new Error('a chat never opens a PTY');
      },
      killTree: (target) => Promise.resolve({ targets: [target], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => '00000000-0000-4000-8000-0000000000d2',
      log: () => undefined,
      startChat: chats.starter,
    },
    { data: () => undefined, state: () => undefined, chatDelivery: (sessionId, delivery) => forwarded.push([sessionId, delivery.plan]) },
  );
  const created = manager.start('chat', { worktreeId: 'w1', cwd: '/repos/scratch', claudePath: '/Users/owner/.local/bin/claude', env: buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []) });
  assert.ok(created.ok);
  chats.started[0]!.query.emit(toolCall('t1', 'TodoWrite', { todos: [{ content: 'Run the review', status: 'in_progress' }] }));
  await flush();
  await flush();
  assert.deepEqual(forwarded, [['00000000-0000-4000-8000-0000000000d2', [{ id: 'todo-0', text: 'Run the review', status: 'in_progress' }]]]);
  await manager.closeAll();
});
