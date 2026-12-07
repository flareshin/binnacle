import assert from 'node:assert/strict';
import test from 'node:test';
import { effortLevelsFor, type ChatItem, type EffortLevel } from '../src/shared/chat.ts';
import { answeredLine, defaultModelLabel, composerKeyAction, isAwaitingOwner, outputPreview, permissionLine, toolStatusText, upsertItem, chatRows, toolGroupNames, toolGroupSummary } from '../src/renderer/chat/chatView.ts';

const enter = { key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 };

test('Enter sends, Shift+Enter makes a newline, and Enter during IME composition never sends', () => {
  assert.equal(composerKeyAction(enter), 'send');
  assert.equal(composerKeyAction({ ...enter, shiftKey: true }), 'newline');
  assert.equal(composerKeyAction({ ...enter, isComposing: true }), 'none');
  assert.equal(composerKeyAction({ ...enter, keyCode: 229 }), 'none');
  assert.equal(composerKeyAction({ ...enter, key: 'a' }), 'none');
});

test('items are upserted by id in arrival order', () => {
  const first: ChatItem = { kind: 'message', id: 'u1', author: 'You', text: 'hi' };
  const card: ChatItem = { kind: 'permission', id: 'p2', tool: 'Bash', target: 'ls', detail: null, input: '{}', allowSession: true, resolution: null };
  const items = upsertItem(upsertItem([], first), card);
  assert.deepEqual(upsertItem(items, { ...card, resolution: 'deny' }), [first, { ...card, resolution: 'deny' }]);
});

test('tool output previews the first 200 lines and counts the rest', () => {
  const output = Array.from({ length: 250 }, (_, index) => `line ${index + 1}`).join('\n');
  const preview = outputPreview(output);
  assert.equal(preview.text.split('\n').length, 200);
  assert.equal(preview.text.split('\n').at(-1), 'line 200');
  assert.equal(preview.hiddenLines, 50);
  assert.deepEqual(outputPreview('a\nb'), { text: 'a\nb', hiddenLines: 0 });
});

test('tool status, permission and answer lines use the design wording', () => {
  const tool = { kind: 'tool_call', id: 't', tool: 'Bash', summary: 'npm test', input: '{}', output: '', status: 'ok', durationMs: 2000 } as const;
  assert.equal(toolStatusText(tool), 'ok 2.0s');
  assert.equal(toolStatusText({ ...tool, status: 'error', durationMs: 1400 }), '✗ 1.4s');
  assert.equal(toolStatusText({ ...tool, status: 'running', durationMs: null }), 'running…');
  assert.equal(permissionLine('allow_once'), 'Allowed once');
  assert.equal(permissionLine('allow_session'), 'Allowed for this session');
  assert.equal(permissionLine('deny'), 'Denied');
  assert.equal(answeredLine('develop'), 'Answered: develop');
  assert.equal(isAwaitingOwner({ kind: 'question', id: 'q', questions: [], answer: null }), true);
  assert.equal(isAwaitingOwner({ kind: 'question', id: 'q', questions: [], answer: 'x' }), false);
});

function call(id: string, status: 'running' | 'ok' | 'error' = 'ok', durationMs: number | null = 100, tool = 'Bash'): Extract<ChatItem, { kind: 'tool_call' }> {
  return { kind: 'tool_call', id, tool, summary: id, input: '{}', status, durationMs, output: status === 'running' ? null : '' };
}

test('three or more tool calls in a row become one group row; one or two stay as their own rows', () => {
  const message: ChatItem = { kind: 'message', id: 'm1', author: 'Claude', text: 'done' };
  const rows = chatRows([call('t1'), call('t2'), message, call('t3'), call('t4'), call('t5')]);
  assert.deepEqual(
    rows.map((row) => (row.kind === 'tool_group' ? [row.id, row.calls.map((item) => item.id)] : row.id)),
    ['t1', 't2', 'm1', ['group-t3', ['t3', 't4', 't5']]],
  );
});

test('a blocked card, a permission card, a question and a notice each end a run, so none is ever hidden inside a group', () => {
  const breakers: ChatItem[] = [
    { kind: 'blocked', id: 'b1', hook: 'git-guard', ruleId: 'F-force-push', command: 'git push --force' },
    { kind: 'permission', id: 'p1', tool: 'Bash', target: 'ls', detail: null, input: '{}', allowSession: true, resolution: 'allow_once' },
    { kind: 'question', id: 'q1', questions: [{ header: 'h', question: 'q', options: ['a'] }], answer: null },
    { kind: 'notice', id: 'n1', text: 'Turn ended' },
  ];
  for (const breaker of breakers) {
    const rows = chatRows([call('t1'), call('t2'), breaker, call('t3'), call('t4')]);
    assert.deepEqual(rows.map((row) => `${row.kind}:${row.id}`), ['item:t1', 'item:t2', `item:${breaker.id}`, 'item:t3', 'item:t4'], breaker.kind);
  }
});

test('a group keeps its id while calls are added to it, so an open group stays open as the turn goes on', () => {
  const before = chatRows([call('t1'), call('t2'), call('t3')]);
  const after = chatRows([call('t1'), call('t2'), call('t3'), call('t4', 'running', null)]);
  assert.equal(before[0]!.id, after[0]!.id);
  assert.equal(after.length, 1);
});

test('the group line counts calls and failures, sums the durations and says running while a call is unfinished', () => {
  assert.equal(toolGroupSummary([call('a', 'ok', 147), call('b', 'error', 221), call('c', 'ok', 737)]), '3 tool calls · 1 failed · 1.1s');
  assert.equal(toolGroupSummary([call('a'), call('b'), call('c')]), '3 tool calls · 300 ms');
  assert.equal(toolGroupSummary([call('a'), call('b', 'error'), call('c', 'running', null)]), '3 tool calls · 1 failed · running…');
  assert.equal(toolGroupNames([call('a'), call('b', 'ok', 1, 'Read'), call('c'), call('d', 'ok', 1, 'ToolSearch')]), 'Bash ×2, Read, ToolSearch');
});

test('effort choices follow the chosen model; with the default model they follow the running one, and every level is offered while it is unknown', () => {
  const models = [
    { value: 'opus', label: 'Opus', resolvedModel: 'claude-opus-x', effortLevels: ['low', 'high'] as EffortLevel[] },
    { value: 'haiku', label: 'Haiku', resolvedModel: null, effortLevels: [] },
  ];
  const base = { models, model: null, effort: null, runningModel: null };
  assert.deepEqual(effortLevelsFor({ ...base, model: 'opus' }), ['low', 'high']);
  assert.deepEqual(effortLevelsFor({ ...base, model: 'haiku' }), []);
  assert.deepEqual(effortLevelsFor({ ...base, model: 'gone' }), []);
  assert.deepEqual(effortLevelsFor({ ...base, runningModel: 'claude-opus-x' }), ['low', 'high']);
  assert.deepEqual(effortLevelsFor({ ...base, runningModel: 'haiku' }), []);
  assert.deepEqual(effortLevelsFor(base), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(effortLevelsFor({ ...base, runningModel: 'claude-unlisted' }), ['low', 'medium', 'high', 'xhigh', 'max']);
});

test('the default model option names the running model only while the default is the choice', () => {
  const base = { models: [], model: null, effort: null, runningModel: 'claude-opus-x' };
  assert.equal(defaultModelLabel(base), 'default · claude-opus-x');
  assert.equal(defaultModelLabel({ ...base, runningModel: null }), 'default');
  assert.equal(defaultModelLabel({ ...base, model: 'haiku' }), 'default');
});
