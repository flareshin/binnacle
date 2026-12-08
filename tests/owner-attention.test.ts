import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import type { SessionState } from '../src/shared/ipc.ts';
import { closeTabText } from '../src/renderer/state/sheetText.ts';
import { closeTabWarning, dockBadgeText, isAwaitingOwner, ownerWaitingCount } from '../src/shared/ownerAttention.ts';

const OPEN_PERMISSION: ChatItem = { kind: 'permission', id: 'p1', tool: 'Bash', target: 'npm test', detail: null, input: '{}', allowSession: true, resolution: null };
const ANSWERED_PERMISSION: ChatItem = { ...OPEN_PERMISSION, resolution: 'allow_once' };
const OPEN_QUESTION: ChatItem = { kind: 'question', id: 'q1', questions: [], resolution: null };
const MESSAGE: ChatItem = { kind: 'message', id: 'm1', author: 'Claude', text: 'done' };

const WORKING: SessionState = { phase: 'working' };
const WAITING: SessionState = { phase: 'waiting', estimated: false };
const ENDED: SessionState = { phase: 'ended', exitCode: 0 };

test('a permission card or question with no answer yet is waiting on the owner; an answered one or a message is not', () => {
  assert.equal(isAwaitingOwner(OPEN_PERMISSION), true);
  assert.equal(isAwaitingOwner(OPEN_QUESTION), true);
  assert.equal(isAwaitingOwner(ANSWERED_PERMISSION), false);
  assert.equal(isAwaitingOwner({ ...OPEN_QUESTION, resolution: { kind: 'answered', answer: 'yes' } }), false);
  assert.equal(isAwaitingOwner({ ...OPEN_QUESTION, resolution: { kind: 'cancelled' } }), false);
  assert.equal(isAwaitingOwner(MESSAGE), false);
});

test('closing a tab asks first while its session works or waits on a card, and not when it is idle at the prompt or ended', () => {
  assert.equal(closeTabWarning(WORKING, []), 'working');
  assert.equal(closeTabWarning(WORKING, [OPEN_PERMISSION]), 'working');
  assert.equal(closeTabWarning(WAITING, [MESSAGE, OPEN_PERMISSION]), 'awaiting_owner');
  assert.equal(closeTabWarning(WAITING, [OPEN_QUESTION]), 'awaiting_owner');
  assert.equal(closeTabWarning(WAITING, [ANSWERED_PERMISSION, MESSAGE]), null);
  assert.equal(closeTabWarning({ phase: 'waiting', estimated: true }, []), null);
  assert.equal(closeTabWarning(ENDED, [OPEN_PERMISSION]), null);
  assert.equal(closeTabWarning({ phase: 'starting' }, []), null);
});

test('the Dock count is the approval queue plus each session with an unanswered card, counted once per session', () => {
  assert.equal(ownerWaitingCount(0, []), 0);
  assert.equal(ownerWaitingCount(2, []), 2);
  assert.equal(ownerWaitingCount(1, [[OPEN_PERMISSION, OPEN_QUESTION], [MESSAGE], [ANSWERED_PERMISSION, OPEN_QUESTION]]), 3);
});

test('the Dock badge shows the count and is cleared at zero', () => {
  assert.equal(dockBadgeText(0), '');
  assert.equal(dockBadgeText(3), '3');
  assert.equal(dockBadgeText(-1), '');
});

test('the tab close button and Close Tab both go through the one close request in the window', () => {
  const app = readFileSync(path.join(import.meta.dirname, '../src/renderer/App.tsx'), 'utf8');
  assert.match(app, /onCloseSession=\{requestCloseTab\}/);
  assert.match(app, /else if \(command === 'close-tab'\) \{\n\s+if \(activeSessionId !== null\) requestCloseTab\(activeSessionId\);/);
  assert.match(app, /const warning = closeTabWarning\(session\.state, chatItems\[session\.id\] \?\? \[\]\);\n\s+if \(warning === null\) void closeSession\(session\.id\);\n\s+else setSheet\(\{ kind: 'closeTab', session, warning \}\);/);
});

test('the close sheet says why it asks and that closing stops the session', () => {
  assert.equal(closeTabText('Chat 2', 'working'), 'Chat 2 is working. Closing the tab stops it.');
  assert.equal(closeTabText('Agent terminal 1', 'awaiting_owner'), 'Agent terminal 1 is waiting for your answer. Closing the tab stops it.');
});

test('Show Next Tab and Show Previous Tab step through the selected worktree\'s tabs and wrap; Close Tab is not in the palette', () => {
  const app = readFileSync(path.join(import.meta.dirname, '../src/renderer/App.tsx'), 'utf8');
  assert.match(app, /const next = neighborId\(tabs\.map\(\(tab\) => tab\.id\), activeSessionId, command === 'next-tab' \? 1 : -1\);/);
  assert.match(app, /\} else if \(command === 'next-worktree' \|\| command === 'previous-worktree'\) \{/);
  const palette = readFileSync(path.join(import.meta.dirname, '../src/renderer/state/palette.ts'), 'utf8');
  assert.doesNotMatch(palette, /close-tab/);
});
