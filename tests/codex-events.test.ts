import assert from 'node:assert/strict';
import test from 'node:test';
import { chatItemFor, failureNotice, failureTextOf, isCodexThreadId, parseCodexLine, threadIdOf, type CodexEvent } from '../src/main/codex/codexEvents.ts';

function event(line: string): CodexEvent {
  const parsed = parseCodexLine(line);
  assert.ok(parsed, line);
  return parsed;
}

test('a line that is not a JSON object with a type is not an event', () => {
  assert.equal(parseCodexLine('Reading prompt from stdin...'), null);
  assert.equal(parseCodexLine('[1,2]'), null);
  assert.equal(parseCodexLine('{"thread_id":"t"}'), null);
  assert.deepEqual(parseCodexLine('{"type":"turn.started"}'), { type: 'turn.started' });
});

test('the thread id is read from thread.started alone', () => {
  const id = '01a26d9e-9e66-7263-a188-580142d3960d';
  assert.equal(threadIdOf(event(`{"type":"thread.started","thread_id":"${id}"}`)), id);
  assert.equal(threadIdOf(event(`{"type":"turn.started","thread_id":"${id}"}`)), null);
});

test('a thread id that is not a lowercase UUID is not kept, since it becomes a codex argument', () => {
  assert.equal(threadIdOf(event('{"type":"thread.started","thread_id":""}')), null);
  assert.equal(threadIdOf(event('{"type":"thread.started","thread_id":"--dangerously-bypass-approvals-and-sandbox"}')), null);
  assert.equal(threadIdOf(event('{"type":"thread.started","thread_id":"01a26d9e-9e66-7263-a188-580142d3960d --trust"}')), null);
  assert.equal(threadIdOf(event('{"type":"thread.started","thread_id":42}')), null);
});

test('only a lower-case UUID is a Codex thread id', () => {
  assert.equal(isCodexThreadId('01a26d9e-9e66-7263-a188-580142d3960d'), true);
  for (const value of ['', '--last', '-01a26d9e-9e66-7263-a188-580142d3960d', '01A26D9E-9E66-7263-A188-580142D3960D', '01a26d9e-9e66-7263-a188-580142d3960d\n', ' 01a26d9e-9e66-7263-a188-580142d3960d', '01a26d9e9e667263a188580142d3960d', 'my thread', 42, null, undefined]) {
    assert.equal(isCodexThreadId(value), false, JSON.stringify(value));
  }
});

test('the lines the installed codex printed for a turn without credits give one failure text each and no chat item', () => {
  const outOfCredits = 'Your workspace is out of credits. Ask your workspace owner to refill in order to continue.';
  const error = event(`{"type":"error","message":"${outOfCredits}"}`);
  const failed = event(`{"type":"turn.failed","error":{"message":"${outOfCredits}"}}`);
  assert.equal(failureTextOf(error), outOfCredits);
  assert.equal(failureTextOf(failed), outOfCredits);
  assert.equal(failureTextOf(event('{"type":"turn.started"}')), null);
  assert.equal(chatItemFor(error, 'codex-1'), null);
  assert.equal(chatItemFor(failed, 'codex-1'), null);
  assert.deepEqual(failureNotice('codex-1', outOfCredits), { kind: 'notice', id: 'codex-1:failure', text: outOfCredits });
});

test('a reply becomes a message from Codex whose id carries the turn', () => {
  const item = chatItemFor(event('{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"OK"}}'), 'codex-2');
  assert.deepEqual(item, { kind: 'message', id: 'codex-2:item_0', author: 'Codex', text: 'OK' });
});

test('a command is a Shell tool call: running while in progress, ok on exit 0, error on another exit code or a failed status', () => {
  const started = chatItemFor(event('{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"git status","aggregated_output":"","status":"in_progress"}}'), 'codex-1');
  assert.deepEqual(started, { kind: 'tool_call', id: 'codex-1:item_1', tool: 'Shell', summary: 'git status', input: 'git status', status: 'running', durationMs: null, output: null });
  const done = chatItemFor(event('{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"git status","aggregated_output":"clean\\n","exit_code":0,"status":"completed"}}'), 'codex-1');
  assert.deepEqual(done, { kind: 'tool_call', id: 'codex-1:item_1', tool: 'Shell', summary: 'git status', input: 'git status', status: 'ok', durationMs: null, output: 'clean\n' });
  const nonZero = chatItemFor(event('{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"false","aggregated_output":"","exit_code":1,"status":"completed"}}'), 'codex-1');
  assert.equal(nonZero?.kind === 'tool_call' && nonZero.status, 'error');
  const failed = chatItemFor(event('{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"x","aggregated_output":"","status":"failed"}}'), 'codex-1');
  assert.equal(failed?.kind === 'tool_call' && failed.status, 'error');
});

test('file changes, MCP calls and web searches are tool calls; reasoning, plans and unknown items are not shown', () => {
  const change = chatItemFor(event('{"type":"item.completed","item":{"id":"i","type":"file_change","changes":[{"path":"a.ts","kind":"update"},{"path":"b.ts","kind":"add"}],"status":"completed"}}'), 't');
  assert.deepEqual(change, { kind: 'tool_call', id: 't:i', tool: 'Edit', summary: 'a.ts, b.ts', input: '[{"path":"a.ts","kind":"update"},{"path":"b.ts","kind":"add"}]', status: 'ok', durationMs: null, output: null });
  const mcp = chatItemFor(event('{"type":"item.started","item":{"id":"i","type":"mcp_tool_call","server":"notion","tool":"search","arguments":{"q":"x"},"status":"in_progress"}}'), 't');
  assert.deepEqual(mcp, { kind: 'tool_call', id: 't:i', tool: 'notion.search', summary: '', input: '{"q":"x"}', status: 'running', durationMs: null, output: null });
  const searching = chatItemFor(event('{"type":"item.started","item":{"id":"i","type":"web_search","query":"node lts"}}'), 't');
  assert.equal(searching?.kind === 'tool_call' && searching.status, 'running');
  const searched = chatItemFor(event('{"type":"item.completed","item":{"id":"i","type":"web_search","query":"node lts"}}'), 't');
  assert.deepEqual(searched, { kind: 'tool_call', id: 't:i', tool: 'Web search', summary: 'node lts', input: 'node lts', status: 'ok', durationMs: null, output: null });
  assert.equal(chatItemFor(event('{"type":"item.completed","item":{"id":"i","type":"reasoning","text":"thinking"}}'), 't'), null);
  assert.equal(chatItemFor(event('{"type":"item.updated","item":{"id":"i","type":"todo_list","items":[]}}'), 't'), null);
  assert.equal(chatItemFor(event('{"type":"item.completed","item":{"id":"i","type":"new_kind"}}'), 't'), null);
  assert.equal(chatItemFor(event('{"type":"item.completed","item":{"type":"agent_message","text":"no id"}}'), 't'), null);
});

test('an error item is a notice with the message codex gave', () => {
  const item = chatItemFor(event('{"type":"item.completed","item":{"id":"item_0","type":"error","message":"Codex is ignoring 3 unrecognized configuration settings."}}'), 'codex-1');
  assert.deepEqual(item, { kind: 'notice', id: 'codex-1:item_0', text: 'Codex is ignoring 3 unrecognized configuration settings.' });
});

test('a line that is JSON but not an event object is dropped, not thrown on', () => {
  for (const line of ['null', '[]', '5', '"thread.started"', '{"type":7}']) assert.equal(parseCodexLine(line), null, line);
});

test('a thread id that is not a string is not kept, even when it would read as a UUID', () => {
  assert.equal(threadIdOf(event('{"type":"thread.started","thread_id":["01a26d9e-9e66-7263-a188-580142d3960d"]}')), null);
});

test('only item events with an item object become rows', () => {
  assert.equal(chatItemFor(event('{"type":"item.completed"}'), 't'), null);
  assert.equal(chatItemFor(event('{"type":"item.completed","item":null}'), 't'), null);
  assert.equal(chatItemFor(event('{"type":"turn.completed","item":{"id":"i","type":"agent_message","text":"Hello."}}'), 't'), null);
});

test('a completed command with no exit code is ok; a failed or declined one is an error whatever its exit code', () => {
  const statusOf = (fields: string) => {
    const item = chatItemFor(event(`{"type":"item.completed","item":{"id":"i","type":"command_execution","command":"ls","aggregated_output":"",${fields}}}`), 't');
    return item?.kind === 'tool_call' ? item.status : null;
  };
  assert.equal(statusOf('"status":"completed"'), 'ok');
  assert.equal(statusOf('"status":"completed","exit_code":null'), 'ok');
  assert.equal(statusOf('"status":"completed","exit_code":2'), 'error');
  assert.equal(statusOf('"status":"failed","exit_code":0'), 'error');
  assert.equal(statusOf('"status":"declined"'), 'error');
  assert.equal(statusOf('"status":"in_progress"'), 'running');
});

test('a file change lists only the entries that carry a path', () => {
  const item = chatItemFor(event('{"type":"item.completed","item":{"id":"i","type":"file_change","changes":[null,"x",{"path":5},{"path":"a.ts","kind":"update"}],"status":"completed"}}'), 't');
  assert.equal(item?.kind === 'tool_call' ? item.summary : null, 'a.ts');
});

test('a file change with no list of changes has an empty summary', () => {
  const item = chatItemFor(event('{"type":"item.completed","item":{"id":"i","type":"file_change","status":"completed"}}'), 't');
  assert.equal(item?.kind === 'tool_call' ? item.summary : null, '');
});
