import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import { answeredLine, composerKeyAction, isAwaitingOwner, outputPreview, permissionLine, toolStatusText, upsertItem } from '../src/renderer/chat/chatView.ts';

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
