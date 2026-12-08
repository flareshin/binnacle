import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import { hitCountText, matchingRowIndexes } from '../src/renderer/chat/chatSearch.ts';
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
});

test('find reads no tool input or output, and a blank query matches nothing', () => {
  const rows = chatRows(ITEMS);
  assert.deepEqual(matchingRowIndexes(rows, 'needle-in-output'), []);
  assert.deepEqual(matchingRowIndexes(rows, 'needle-in-input'), []);
  assert.deepEqual(matchingRowIndexes(rows, '   '), []);
});

test('the count reads as a position, or says there is nothing', () => {
  assert.equal(hitCountText(0, 0), 'No results');
  assert.equal(hitCountText(0, 3), '1 of 3');
  assert.equal(hitCountText(2, 3), '3 of 3');
});
