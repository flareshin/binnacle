import assert from 'node:assert/strict';
import test from 'node:test';
import { questionsFrom, toolCallsCutOff, TURN_ENDED_FIRST } from '../src/main/chat/chatItems.ts';
import type { ChatItem } from '../src/shared/chat.ts';

test('a cut-off turn marks only the calls still running, and keeps the output they had', () => {
  const call = { kind: 'tool_call' as const, tool: 'Bash', summary: 'ls', input: '{}', durationMs: null };
  const items: ChatItem[] = [
    { kind: 'message', id: 'm1', author: 'You', text: 'list the files' },
    { ...call, id: 'done', status: 'ok', output: 'README.md' },
    { ...call, id: 'silent', status: 'running', output: null },
    { ...call, id: 'printing', status: 'running', output: 'first line' },
  ];
  assert.deepEqual(toolCallsCutOff(items), [
    { ...call, id: 'silent', status: 'error', output: TURN_ENDED_FIRST },
    { ...call, id: 'printing', status: 'error', output: 'first line' },
  ]);
});

test('an option without a text label is left out and the descriptions stay beside their own options', () => {
  const options = [null, 'Types', { label: 5, description: 'a number' }, { description: 'no label' }, { label: 'Lint', description: ' Runs the linter. ' }, { label: 'None' }];
  assert.deepEqual(questionsFrom({ questions: [{ question: 'Which checks?', header: 'Checks', options }] }), [
    { header: 'Checks', question: 'Which checks?', options: ['Lint', 'None'], descriptions: ['Runs the linter.', ''] },
  ]);
});
