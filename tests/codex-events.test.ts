import assert from 'node:assert/strict';
import test from 'node:test';
import { askFrom, chatItemFor, eventFrom, failureNotice, isCodexThreadId, retryNotice } from '../src/main/codex/codexEvents.ts';

const completed = (item: Record<string, unknown>, turnKey = 't') => chatItemFor(item, true, turnKey);
const started = (item: Record<string, unknown>, turnKey = 't') => chatItemFor(item, false, turnKey);

test('only a lower-case UUID is a Codex thread id', () => {
  assert.equal(isCodexThreadId('01a26d9e-9e66-7263-a188-580142d3960d'), true);
  for (const value of ['', '--last', '-01a26d9e-9e66-7263-a188-580142d3960d', '01A26D9E-9E66-7263-A188-580142D3960D', '01a26d9e-9e66-7263-a188-580142d3960d\n', ' 01a26d9e-9e66-7263-a188-580142d3960d', '01a26d9e9e667263a188580142d3960d', 'my thread', 42, null, undefined, ['01a26d9e-9e66-7263-a188-580142d3960d']]) {
    assert.equal(isCodexThreadId(value), false, JSON.stringify(value));
  }
});

test('an error codex goes on after is a retry; one it gives up on, and a failed turn, are failures', () => {
  assert.deepEqual(eventFrom('error', { error: { message: 'stream disconnected' }, willRetry: true }), { type: 'retrying', text: 'stream disconnected' });
  assert.deepEqual(eventFrom('error', { error: { message: 'out of credits' }, willRetry: false }), { type: 'failure', text: 'out of credits' });
  assert.deepEqual(eventFrom('turn/completed', { turn: { status: 'failed', error: { message: 'out of credits' } } }), { type: 'failure', text: 'out of credits' });
  assert.equal(eventFrom('turn/completed', { turn: { status: 'completed', error: null } }), null);
  assert.equal(eventFrom('turn/completed', { turn: { status: 'interrupted', error: null } }), null);
  assert.equal(eventFrom('error', { error: null }), null);
  assert.deepEqual(failureNotice('codex-1', 'out of credits'), { kind: 'notice', id: 'codex-1:failure', text: 'out of credits' });
  assert.deepEqual(retryNotice('codex-1', 'stream disconnected'), { kind: 'notice', id: 'codex-1:retry', text: 'stream disconnected' });
});

test('only item notifications with an item object are item events', () => {
  assert.deepEqual(eventFrom('item/started', { item: { id: 'i' } }), { type: 'item', item: { id: 'i' }, completed: false });
  assert.deepEqual(eventFrom('item/completed', { item: { id: 'i' } }), { type: 'item', item: { id: 'i' }, completed: true });
  assert.equal(eventFrom('item/completed', { item: null }), null);
  assert.deepEqual(eventFrom('item/fileChange/patchUpdated', { itemId: 'i', changes: [] }), { type: 'rewritten', itemId: 'i' });
  assert.equal(eventFrom('item/agentMessage/delta', { item: { id: 'i' } }), null);
});

test('a finished reply becomes a message from Codex whose id carries the turn; one still being written is not shown', () => {
  const reply = { id: 'item_0', type: 'agentMessage', text: 'OK' };
  assert.deepEqual(completed(reply, 'codex-2'), { kind: 'message', id: 'codex-2:item_0', author: 'Codex', text: 'OK' });
  assert.equal(started(reply, 'codex-2'), null);
});

test('a command is a Shell tool call with its output and duration', () => {
  const command = { id: 'i', type: 'commandExecution', command: 'git status' };
  const shown = { kind: 'tool_call', id: 't:i', tool: 'Shell', summary: 'git status', input: 'git status' };
  assert.deepEqual(started({ ...command, status: 'inProgress', aggregatedOutput: null, durationMs: null }), { ...shown, status: 'running', durationMs: null, output: null });
  assert.deepEqual(completed({ ...command, status: 'completed', exitCode: 0, aggregatedOutput: 'clean\n', durationMs: 12 }), { ...shown, status: 'ok', durationMs: 12, output: 'clean\n' });
});

test('a completed command with no exit code is ok; a failed or declined one is an error whatever its exit code', () => {
  const statusOf = (fields: Record<string, unknown>) => {
    const item = completed({ id: 'i', type: 'commandExecution', command: 'ls', ...fields });
    return item?.kind === 'tool_call' ? item.status : null;
  };
  assert.equal(statusOf({ status: 'completed', exitCode: null }), 'ok');
  assert.equal(statusOf({ status: 'completed', exitCode: 2 }), 'error');
  assert.equal(statusOf({ status: 'failed', exitCode: 0 }), 'error');
  assert.equal(statusOf({ status: 'declined' }), 'error');
  assert.equal(statusOf({ status: 'inProgress' }), 'running');
});

test('file changes, MCP calls and web searches are tool calls; reasoning, plans, unknown items and items with no id are not shown', () => {
  const change = completed({ id: 'i', type: 'fileChange', changes: [{ path: 'a.ts', kind: { type: 'update' } }, { path: 'b.ts', kind: { type: 'add' } }], status: 'declined' });
  assert.deepEqual(change, { kind: 'tool_call', id: 't:i', tool: 'Edit', summary: 'a.ts, b.ts', input: '[{"path":"a.ts","kind":"update"},{"path":"b.ts","kind":"add"}]', status: 'error', durationMs: null, output: null });
  const mcp = started({ id: 'i', type: 'mcpToolCall', server: 'notion', tool: 'search', arguments: { q: 'x' }, status: 'inProgress' });
  assert.deepEqual(mcp, { kind: 'tool_call', id: 't:i', tool: 'notion.search', summary: '', input: '{"q":"x"}', status: 'running', durationMs: null, output: null });
  const search = { id: 'i', type: 'webSearch', query: 'node lts' };
  assert.deepEqual(completed(search), { kind: 'tool_call', id: 't:i', tool: 'Web search', summary: 'node lts', input: 'node lts', status: 'ok', durationMs: null, output: null });
  assert.deepEqual(started(search), { ...completed(search), status: 'running' });
  for (const type of ['userMessage', 'reasoning', 'plan', 'newKind']) assert.equal(completed({ id: 'i', type }), null, type);
  assert.equal(completed({ type: 'agentMessage', text: 'no id' }), null);
});

test('a file change lists only the entries that carry a path, and none when codex gives no list', () => {
  const summaryOf = (changes: unknown) => {
    const item = completed({ id: 'i', type: 'fileChange', changes, status: 'completed' });
    return item?.kind === 'tool_call' ? item.summary : null;
  };
  assert.equal(summaryOf([null, 'x', { path: 5 }, { path: 'a.ts', kind: { type: 'update' } }]), 'a.ts');
  assert.equal(summaryOf(undefined), '');
});

const THREAD = '01a26d9e-9e66-7263-a188-580142d3960d';

test('each request codex can ask the owner about has a denial, and only a plain file change or command of this thread has a grant', () => {
  const command = askFrom(4, 'item/commandExecution/requestApproval', { itemId: 'i', command: 'touch x', cwd: '/repo/wt', reason: 'need it', proposedExecpolicyAmendment: ['touch'], threadId: THREAD }, THREAD);
  assert.deepEqual(command, { ask: { id: '4', wants: 'command', itemId: 'i', command: 'touch x', cwd: '/repo/wt', reason: 'need it', input: { command: 'touch x', cwd: '/repo/wt' }, grantable: false }, denial: { decision: 'decline' }, grant: null });
  const edit = askFrom('e', 'item/fileChange/requestApproval', { itemId: 'i', grantRoot: '/repo', threadId: THREAD }, THREAD);
  assert.deepEqual(edit, { ask: { id: 'e', wants: 'edit', itemId: 'i', command: null, cwd: null, reason: null, input: { grantRoot: '/repo' }, grantable: false }, denial: { decision: 'decline' }, grant: null });
  const plain = askFrom('e', 'item/fileChange/requestApproval', { itemId: 'i', grantRoot: null, threadId: THREAD }, THREAD);
  assert.deepEqual([plain?.ask.grantable, plain?.grant], [true, { decision: 'accept' }]);
  for (const [asked, own] of [['other', THREAD], [undefined, THREAD], [undefined, null]] as const) assert.equal(askFrom('e', 'item/fileChange/requestApproval', { itemId: 'i', threadId: asked }, own)?.grant, null);
  const permissions = { fileSystem: { write: ['/repo'] } };
  assert.deepEqual(askFrom(5, 'item/permissions/requestApproval', { itemId: 'i', permissions, threadId: THREAD }, THREAD)?.denial, { permissions: {}, scope: 'turn' });
  assert.equal(askFrom(5, 'item/permissions/requestApproval', { itemId: 'i', permissions, threadId: THREAD }, THREAD)?.grant, null);
  for (const method of ['item/tool/requestUserInput', 'mcpServer/elicitation/request', 'item/tool/call', 'execCommandApproval']) assert.equal(askFrom(6, method, {}, THREAD), null, method);
});

test('a command is grantable only when codex says it is a first request for a plain command and offers a single accept', () => {
  const plain = { kind: 'command', itemId: 'i', command: 'touch x', cwd: '/repo/wt', threadId: THREAD, proposedExecpolicyAmendment: ['touch'], availableDecisions: ['accept', 'cancel'] };
  const grantOf = (changed: Record<string, unknown>) => askFrom(4, 'item/commandExecution/requestApproval', { ...plain, ...changed }, THREAD)?.grant;
  assert.deepEqual(grantOf({}), { decision: 'accept' });
  assert.deepEqual(grantOf({ availableDecisions: null, approvalId: null }), { decision: 'accept' });
  const refused: Record<string, unknown>[] = [
    { kind: 'writeStdin', approvalId: 'a' },
    { kind: 'humanCommand' },
    { kind: undefined },
    { approvalId: 'a' },
    { networkApprovalContext: { host: 'example.com', protocol: 'https' } },
    { additionalPermissions: { network: { enabled: true } } },
    { availableDecisions: ['acceptForSession', 'cancel'] },
    { threadId: 'other' },
  ];
  for (const changed of refused) assert.equal(grantOf(changed), null, JSON.stringify(changed));
});
