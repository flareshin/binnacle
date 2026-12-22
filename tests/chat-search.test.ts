import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import { callsHoldingQuery, hitCountText, isOnlyInFullOutput, matchingRowIndexes } from '../src/renderer/chat/chatSearch.ts';
import { chatRows } from '../src/renderer/chat/chatView.ts';

const call = (id: string, tool: string, summary: string, output: string | null = null): ChatItem => ({ kind: 'tool_call', id, tool, summary, input: '{"secret":"needle-in-input"}', status: 'ok', durationMs: 1, output });

const ITEMS: ChatItem[] = [
  { kind: 'message', id: 'm1', author: 'You', text: 'Fix the Login form' },
  call('t1', 'Read', 'src/login.ts', 'needle-in-output'),
  call('t2', 'Bash', 'npm test'),
  call('t3', 'Edit', 'src/LOGIN.ts'),
  { kind: 'blocked', id: 'b1', hook: 'git-guard', ruleId: 'F-hookskip', command: 'git commit --no-verify' },
  { kind: 'permission', id: 'p1', tool: 'Bash', target: 'rm -rf build', detail: null, input: '{}', allowSession: false, resolution: null },
  { kind: 'question', id: 'q1', questions: [{ header: 'Scope', question: 'Which login?', options: ['OAuth', 'Password'] }], resolution: { kind: 'answered', answer: 'OAuth' } },
  { kind: 'notice', id: 'n1', text: 'Turn ended: error_max_turns' },
];

test('find matches rows by their shown text without regard to case, and a tool group counts once', () => {
  const rows = chatRows(ITEMS);
  assert.deepEqual(rows.map((row) => row.kind), ['item', 'tool_group', 'item', 'item', 'item', 'item']);
  assert.deepEqual(matchingRowIndexes(rows, 'login'), [0, 1, 4]);
  assert.deepEqual(matchingRowIndexes(rows, '  NO-VERIFY '), [2]);
  assert.deepEqual(matchingRowIndexes(rows, 'rm -rf'), [3]);
  assert.deepEqual(matchingRowIndexes(rows, 'oauth'), [4]);
  assert.deepEqual(matchingRowIndexes(rows, 'max_turns'), [5]);
  assert.deepEqual(matchingRowIndexes(rows, 'bash npm'), [1]);
});

test('find reads the tool input and output the chat holds, and a blank query matches nothing', () => {
  const rows = chatRows(ITEMS);
  assert.deepEqual(matchingRowIndexes(rows, 'NEEDLE-IN-OUTPUT'), [1]);
  assert.deepEqual(matchingRowIndexes(rows, 'needle-in-input'), [1]);
  assert.deepEqual(matchingRowIndexes(rows, '   '), []);
});

test('a hit names the tool calls whose input or output holds it, so they can be opened, and not a call found only by its name or summary', () => {
  const [, group, notice, single] = chatRows([...ITEMS.slice(0, 4), { kind: 'notice', id: 'n0', text: 'build failed earlier' }, call('t4', 'Bash', 'make', 'the build failed: exit 2')]);
  assert.deepEqual(callsHoldingQuery(group!, 'needle-in-output'), ['t1']);
  assert.deepEqual(callsHoldingQuery(group!, 'NEEDLE-IN-INPUT'), ['t1', 't2', 't3']);
  assert.deepEqual(callsHoldingQuery(group!, 'npm test'), []);
  assert.deepEqual(callsHoldingQuery(group!, '  '), []);
  assert.deepEqual(callsHoldingQuery(single!, 'build failed'), ['t4']);
  assert.deepEqual(callsHoldingQuery(notice!, 'build failed'), []);
});

test('a call whose own line already shows the text stays folded, though its input repeats that line as the tool call items are built', () => {
  const read: ChatItem = { kind: 'tool_call', id: 'r1', tool: 'Read', summary: 'src/login.ts', input: '{\n  "file_path": "src/login.ts"\n}', status: 'ok', durationMs: 4, output: 'export function login() {}' };
  const [row] = chatRows([read]);
  assert.deepEqual(matchingRowIndexes([row!], 'login.ts'), [0]);
  assert.deepEqual(callsHoldingQuery(row!, 'login.ts'), []);
  assert.deepEqual(callsHoldingQuery(row!, 'READ SRC'), []);
  assert.deepEqual(callsHoldingQuery(row!, 'function login'), ['r1']);
  assert.deepEqual(callsHoldingQuery(row!, 'file_path'), ['r1']);
});

test('a hit past the lines the card shows is told apart from one the open card shows', () => {
  const lines = Array.from({ length: 250 }, (_, index) => `line ${index + 1}`);
  const late = call('t9', 'Bash', 'npm test', [...lines.slice(0, 239), 'Error: late failure', ...lines.slice(240)].join('\n')) as Extract<ChatItem, { kind: 'tool_call' }>;
  assert.equal(isOnlyInFullOutput(late, 'late failure'), true);
  assert.equal(isOnlyInFullOutput(late, 'line 3'), false);
  assert.equal(isOnlyInFullOutput(late, 'needle-in-input'), false);
  assert.equal(isOnlyInFullOutput(late, 'no such text'), false);
  const early = call('t10', 'Bash', 'npm test', ['Error: early failure', ...lines].join('\n')) as Extract<ChatItem, { kind: 'tool_call' }>;
  assert.equal(isOnlyInFullOutput(early, 'early failure'), false);
});

test('the count reads as a position, or says there is nothing', () => {
  assert.equal(hitCountText(0, 0), 'No results');
  assert.equal(hitCountText(0, 3), '1 of 3');
  assert.equal(hitCountText(2, 3), '3 of 3');
});

test('a Korean file name stored decomposed is found by the same name typed composed, and the other way round', () => {
  const name = '보고서.md';
  const rowsOf = (output: string) => chatRows([call('t1', 'Bash', 'ls', output)]);
  assert.deepEqual(matchingRowIndexes(rowsOf(name.normalize('NFD')), '보고서'), [0]);
  assert.deepEqual(matchingRowIndexes(rowsOf(name), '보고서'.normalize('NFD')), [0]);
});

test('find reads what a question says about its options', () => {
  const rows = chatRows([{ kind: 'question', id: 'q1', questions: [{ header: '', question: 'How?', options: ['Sweep'], descriptions: ['A job deletes old rows.'] }], resolution: null }]);
  assert.deepEqual(matchingRowIndexes(rows, 'deletes old'), [0]);
});
