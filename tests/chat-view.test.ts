import assert from 'node:assert/strict';
import test from 'node:test';
import { effortLevelsFor, isChatSend, MAX_CHAT_IMAGES, type ChatItem, type EffortLevel } from '../src/shared/chat.ts';
import { ANSWER_HOLD_MS, answerLengthProblem, answeredLine, answerText, draftAfterWithdraw, mergedItems, messageLengthRefusal, withAnswerPick, withdrawnImagesText, attachmentProblem, defaultModelLabel, draftsOfOpenQuestions, withAnswerDraft, idsSettled, startAnswerHold, elapsedText, emptyChatText, imageCountText, imageDataUrl, imageFromDataUrl, composerKeyAction, imagesAfterSend, outputPreview, textAfterSend, permissionLine, toolStatusText, upsertItem, chatRows, toolGroupNames, toolGroupSummary, rowAwaitingOwnerOutside, jumpPill, followingAfterItems, followingAfterScroll, idsAwaitingOwnerInView } from '../src/renderer/chat/chatView.ts';

const enter = { key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 };

test('Enter sends, Shift+Enter makes a newline, and Enter during IME composition never sends', () => {
  assert.equal(composerKeyAction(enter), 'send');
  assert.equal(composerKeyAction({ ...enter, repeat: true }), 'suppress');
  assert.equal(composerKeyAction({ ...enter, repeat: true }, 'options'), 'suppress');
  assert.equal(composerKeyAction({ ...enter, repeat: true, shiftKey: true }), 'newline');
  assert.equal(composerKeyAction({ ...enter, repeat: true, isComposing: true }), 'none');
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
    { kind: 'question', id: 'q1', questions: [{ header: 'h', question: 'q', options: ['a'] }], resolution: null },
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
  const base = { models, commands: [], model: null, effort: null, runningModel: null };
  assert.deepEqual(effortLevelsFor({ ...base, model: 'opus' }), ['low', 'high']);
  assert.deepEqual(effortLevelsFor({ ...base, model: 'haiku' }), []);
  assert.deepEqual(effortLevelsFor({ ...base, model: 'gone' }), []);
  assert.deepEqual(effortLevelsFor({ ...base, runningModel: 'claude-opus-x' }), ['low', 'high']);
  assert.deepEqual(effortLevelsFor({ ...base, runningModel: 'haiku' }), []);
  assert.deepEqual(effortLevelsFor(base), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(effortLevelsFor({ ...base, runningModel: 'claude-unlisted' }), ['low', 'medium', 'high', 'xhigh', 'max']);
});

test('the default model option names the running model only while the default is the choice', () => {
  const base = { models: [], commands: [], model: null, effort: null, runningModel: 'claude-opus-x' };
  assert.equal(defaultModelLabel(base), 'default · claude-opus-x');
  assert.equal(defaultModelLabel({ ...base, runningModel: null }), 'default');
  assert.equal(defaultModelLabel({ ...base, model: 'haiku' }), 'default');
});

test('an attachment is refused for a type outside PNG, JPEG, GIF and WebP, for a size over 5 MB and for a sixth image', () => {
  assert.equal(attachmentProblem({ type: 'image/png', size: 5 * 1024 * 1024 }, 4), null);
  assert.match(attachmentProblem({ type: 'image/svg+xml', size: 10 }, 0)!, /image\/svg\+xml is not PNG, JPEG, GIF or WebP/);
  assert.match(attachmentProblem({ type: 'image/png', size: 5 * 1024 * 1024 + 1 }, 0)!, /over 5 MB/);
  assert.match(attachmentProblem({ type: 'image/png', size: 10 }, 5)!, /at most 5 images/);
});

test('a data URL becomes an image only for an allowed type with base64 content, and round-trips', () => {
  assert.deepEqual(imageFromDataUrl('data:image/png;base64,iVBORw0KGgo='), { mediaType: 'image/png', data: 'iVBORw0KGgo=' });
  assert.equal(imageFromDataUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(imageFromDataUrl('data:image/png,plain'), null);
  assert.equal(imageFromDataUrl(''), null);
  assert.equal(imageDataUrl({ mediaType: 'image/webp', data: 'UklGRg==' }), 'data:image/webp;base64,UklGRg==');
  assert.equal(imageCountText(1), '1 image attached');
  assert.equal(imageCountText(3), '3 images attached');
});

test('a send request needs text or an image, at most five images, an allowed type, real base64 and 5 MB or less each', () => {
  const png = { mediaType: 'image/png', data: 'iVBORw0KGgo=' };
  assert.equal(isChatSend('hi', []), true);
  assert.equal(isChatSend('', [png]), true);
  assert.equal(isChatSend('   ', []), false);
  assert.equal(isChatSend('x'.repeat(64 * 1024 + 1), [png]), false);
  assert.equal(isChatSend('hi', Array(6).fill(png)), false);
  assert.equal(isChatSend('hi', [{ mediaType: 'image/svg+xml', data: 'PHN2Zz4=' }]), false);
  assert.equal(isChatSend('hi', [{ mediaType: 'image/png', data: 'not base64!!' }]), false);
  assert.equal(isChatSend('hi', [{ mediaType: 'image/png', data: 'abc' }]), false);
  assert.equal(isChatSend('hi', [{ mediaType: 'image/png', data: '' }]), false);
  assert.equal(isChatSend('hi', [{ mediaType: 'image/png', data: 'A'.repeat(4 * Math.ceil((5 * 1024 * 1024 + 3) / 3)) }]), false);
  assert.equal(isChatSend('hi', [{ mediaType: 'image/png', data: 'A'.repeat((5 * 1024 * 1024 * 4) / 3 - ((5 * 1024 * 1024 * 4) / 3) % 4) }]), true);
  assert.equal(isChatSend('hi', 'iVBORw0KGgo='), false);
  assert.equal(isChatSend('hi', [null]), false);
});

test('after a send, text typed meanwhile is kept; a refused send puts the submitted text and images back ahead of what was typed meanwhile', () => {
  assert.equal(textAfterSend('first', '', true), '');
  assert.equal(textAfterSend('first', 'typed meanwhile', true), 'typed meanwhile');
  assert.equal(textAfterSend('first', '', false), 'first');
  assert.equal(textAfterSend('first', 'typed meanwhile', false), 'first\ntyped meanwhile');
  assert.equal(textAfterSend('', 'typed meanwhile', false), 'typed meanwhile');
  assert.equal(textAfterSend('  ', 'typed meanwhile', false), 'typed meanwhile');
  const png = (n: number) => ({ mediaType: 'image/png' as const, data: `iVBORw0KGgo${n}` });
  assert.deepEqual(imagesAfterSend([png(1)], [], false), [png(1)]);
  assert.deepEqual(imagesAfterSend([png(1)], [], true), []);
  assert.deepEqual(imagesAfterSend([png(1)], [png(2)], true), [png(2)]);
  assert.deepEqual(imagesAfterSend([png(1)], [png(2)], false), [png(1), png(2)]);
  const many = Array.from({ length: MAX_CHAT_IMAGES }, (_, index) => png(index));
  assert.deepEqual(imagesAfterSend(many, [png(99)], false), many);
  assert.equal(imagesAfterSend([png(1)], many, false).length, MAX_CHAT_IMAGES);
  assert.deepEqual(imagesAfterSend([png(1)], many, false)[0], png(1));
});

test('the working time reads m:ss from the turn start and never goes negative', () => {
  assert.equal(elapsedText(0), '0:00');
  assert.equal(elapsedText(999), '0:00');
  assert.equal(elapsedText(12_400), '0:12');
  assert.equal(elapsedText(65_000), '1:05');
  assert.equal(elapsedText(3_725_000), '62:05');
  assert.equal(elapsedText(-500), '0:00');
});

test('an empty chat says starting, invites a message only while it can take one, and tells an ended, a restored and a stopped chat apart', () => {
  assert.equal(emptyChatText('starting', false), 'starting…');
  assert.equal(emptyChatText('waiting', false), 'Send a message to start.');
  assert.equal(emptyChatText('working', false), 'Send a message to start.');
  assert.equal(emptyChatText('ended', true), 'No saved messages to show. Resume chat to go on with this conversation.');
  assert.equal(emptyChatText('ended', false), 'This chat ended before any message was sent.');
  assert.equal(emptyChatText('stopped', false), 'This chat stopped before any message was sent.');
  for (const phase of ['ended', 'stopped', 'error'] as const) assert.doesNotMatch(emptyChatText(phase, false), /Send a message/);
});

test('a restored Codex chat says its earlier messages are not shown and that resuming goes on in the same Codex thread, and a Claude chat keeps its own texts', () => {
  assert.equal(emptyChatText('ended', true, 'codex'), 'binnacle keeps no copy of this chat, so its earlier messages are not shown. Resume chat to go on in the same Codex thread.');
  assert.equal(emptyChatText('ended', true, 'claude'), 'No saved messages to show. Resume chat to go on with this conversation.');
  assert.equal(emptyChatText('ended', false, 'codex'), 'This chat ended before any message was sent.');
  assert.equal(emptyChatText('waiting', true, 'codex'), 'Send a message to start.');
  assert.equal(emptyChatText('starting', true, 'codex'), 'starting…');
});

test('typed answers are kept per question until the question is answered, cancelled or gone, and an unchanged set stays the same object', () => {
  const question = (id: string, resolution: Extract<ChatItem, { kind: 'question' }>['resolution']): ChatItem => ({ kind: 'question', id, questions: [{ header: '', question: 'Which base?', options: [] }], resolution });
  const drafts = new Map([
    ['q-open', ['half typed']],
    ['q-answered', ['main']],
    ['q-cancelled', ['dev']],
    ['q-gone', ['x']],
  ]);
  const items = [question('q-open', null), question('q-answered', { kind: 'answered', answer: 'main' }), question('q-cancelled', { kind: 'cancelled' })];
  const kept = draftsOfOpenQuestions(drafts, items);
  assert.deepEqual([...kept], [['q-open', ['half typed']]]);
  assert.equal(draftsOfOpenQuestions(kept, items), kept);
});

test('typing into one answer keeps the other answers of the same card and leaves other cards alone', () => {
  const start = new Map([['q2', ['other card']]]);
  const first = withAnswerDraft(start, 'q1', 1, 'second answer');
  assert.deepEqual(first.get('q1'), ['', 'second answer']);
  const second = withAnswerDraft(first, 'q1', 0, 'first answer');
  assert.deepEqual(second.get('q1'), ['first answer', 'second answer']);
  assert.deepEqual(second.get('q2'), ['other card']);
  assert.equal(start.has('q1'), false);
});

test('a held key other than Enter is not suppressed', () => {
  assert.equal(composerKeyAction({ key: 'a', repeat: true, shiftKey: false, isComposing: false, keyCode: 65 }), 'none');
  assert.equal(composerKeyAction({ key: 'ArrowDown', repeat: true, shiftKey: false, isComposing: false, keyCode: 40 }), 'none');
});

const SAID: ChatItem = { kind: 'message', id: 'm1', author: 'Claude', text: 'Reading the tabs.' };
const openCard = (id: string): ChatItem => ({ kind: 'permission', id, tool: 'Bash', target: 'ls', detail: null, input: '{}', allowSession: false, resolution: null });
const answeredCard: ChatItem = { kind: 'permission', id: 'p1', tool: 'Bash', target: 'ls', detail: null, input: '{}', allowSession: false, resolution: 'allow_once' };

test('a card still waiting for the owner counts as out of view when its row is above or below the rows on screen', () => {
  const rows = chatRows([SAID, answeredCard, { ...SAID, id: 'm2' }, openCard('p2'), { ...SAID, id: 'm3' }]);
  assert.equal(rowAwaitingOwnerOutside(rows, { startIndex: 0, endIndex: 2 }), 3);
  assert.equal(rowAwaitingOwnerOutside(rows, { startIndex: 4, endIndex: 4 }), 3);
  assert.equal(rowAwaitingOwnerOutside(rows, { startIndex: 2, endIndex: 3 }), null);
  assert.equal(rowAwaitingOwnerOutside(rows, { startIndex: 3, endIndex: 4 }), null);
});

test('an answered card, a list with no card and a list not measured yet are never out of view', () => {
  assert.equal(rowAwaitingOwnerOutside(chatRows([answeredCard, SAID, { ...SAID, id: 'm2' }]), { startIndex: 2, endIndex: 2 }), null);
  assert.equal(rowAwaitingOwnerOutside(chatRows([SAID]), { startIndex: 0, endIndex: 0 }), null);
  assert.equal(rowAwaitingOwnerOutside(chatRows([openCard('p2'), SAID]), null), null);
});

test('an open question out of view counts like an open permission card, and the first of several is the one named', () => {
  const question: ChatItem = { kind: 'question', id: 'q1', questions: [], resolution: null };
  const rows = chatRows([SAID, question, openCard('p2'), { ...SAID, id: 'm2' }]);
  assert.equal(rowAwaitingOwnerOutside(rows, { startIndex: 3, endIndex: 3 }), 1);
  assert.equal(rowAwaitingOwnerOutside(rows, { startIndex: 0, endIndex: 1 }), 2);
});

test('the pill above the composer points at a waiting card out of view before it offers the latest message', () => {
  assert.deepEqual(jumpPill('stopped', 3), { text: 'Show the request waiting for your answer', rowIndex: 3 });
  assert.deepEqual(jumpPill('following', 3), { text: 'Show the request waiting for your answer', rowIndex: 3 });
  assert.deepEqual(jumpPill('stopped', null), { text: 'Jump to latest', rowIndex: null });
  assert.deepEqual(jumpPill('held', null), { text: 'Jump to latest', rowIndex: null });
  assert.equal(jumpPill('following', null), null);
});

test('a waiting card below the rows on screen is out of view however the list got there, so a list made shorter at its end still names it', () => {
  const rows = chatRows([SAID, { ...SAID, id: 'm2' }, openCard('p2')]);
  assert.equal(rowAwaitingOwnerOutside(rows, { startIndex: 0, endIndex: 2 }), null);
  assert.equal(rowAwaitingOwnerOutside(rows, { startIndex: 0, endIndex: 1 }), 2);
  assert.deepEqual(jumpPill('following', 2), { text: 'Show the request waiting for your answer', rowIndex: 2 });
});

test('the list goes on following its end while a scroll event leaves it at the end or moves it down, and stops only when it moves up and away from the end', () => {
  assert.equal(followingAfterScroll('following', 700, { top: 700, distanceFromEnd: 380 }), 'following');
  assert.equal(followingAfterScroll('following', 700, { top: 900, distanceFromEnd: 180 }), 'following');
  assert.equal(followingAfterScroll('following', 700, { top: 640, distanceFromEnd: 60 }), 'stopped');
  assert.equal(followingAfterScroll('following', 700, { top: 690, distanceFromEnd: 24 }), 'following');
});

test('a list that stopped following its end follows it again only once a scroll event leaves it within 24 px of the end', () => {
  assert.equal(followingAfterScroll('stopped', 100, { top: 400, distanceFromEnd: 25 }), 'stopped');
  assert.equal(followingAfterScroll('stopped', 100, { top: 60, distanceFromEnd: 300 }), 'stopped');
  assert.equal(followingAfterScroll('stopped', 100, { top: 425, distanceFromEnd: 0 }), 'following');
});

test('a held list follows its end again when a scroll moves it down to the end, not when a shorter list pulls it up to the end, and stops when it moves up and away', () => {
  assert.equal(followingAfterScroll('held', 100, { top: 425, distanceFromEnd: 24 }), 'following');
  assert.equal(followingAfterScroll('held', 825, { top: 650, distanceFromEnd: 0 }), 'held');
  assert.equal(followingAfterScroll('held', 425, { top: 425, distanceFromEnd: 0 }), 'held');
  assert.equal(followingAfterScroll('held', 100, { top: 200, distanceFromEnd: 180 }), 'held');
  assert.equal(followingAfterScroll('held', 425, { top: 300, distanceFromEnd: 125 }), 'stopped');
});

const P1_IN_VIEW = new Set(['p1']);
const P1_ANSWERED = answeredCard;

test('a following list is held when something arrives below an unanswered card in view, so the card keeps its place', () => {
  const before = [SAID, openCard('p1')];
  assert.equal(followingAfterItems('following', before, [...before, openCard('p2')], P1_IN_VIEW), 'held');
  assert.equal(followingAfterItems('following', before, [...before, { ...SAID, id: 'm2' }], P1_IN_VIEW), 'held');
  const withReply = [...before, { ...SAID, id: 'm2' }];
  assert.equal(followingAfterItems('following', withReply, [...before, { ...SAID, id: 'm2', text: 'A longer reply.' }], P1_IN_VIEW), 'held');
});

test('a following list goes on to a card that just arrived, past a card out of view, and past one that was answered', () => {
  assert.equal(followingAfterItems('following', [SAID], [SAID, openCard('p1')], new Set()), 'following');
  assert.equal(followingAfterItems('following', [openCard('p1')], [openCard('p1'), SAID], new Set()), 'following');
  assert.equal(followingAfterItems('following', [openCard('p1')], [P1_ANSWERED, SAID], P1_IN_VIEW), 'following');
});

test('a change above the card in view does not hold the list', () => {
  const card = openCard('p1');
  assert.equal(followingAfterItems('following', [SAID, card], [{ ...SAID, text: 'Edited.' }, card], P1_IN_VIEW), 'following');
});

test('a list at its end is held when the unanswered card out of view is settled while another is in view, so the pill stays and the card in view does not drop', () => {
  const inView = openCard('p2');
  assert.equal(followingAfterItems('following', [openCard('p1'), SAID, inView], [P1_ANSWERED, SAID, inView], new Set(['p2'])), 'held');
});

test('a list at its end goes on following it when a card in view is answered beside another, and when an unanswered card out of view just stays open', () => {
  const inView = openCard('p2');
  const outOfView = openCard('p1');
  assert.equal(followingAfterItems('following', [outOfView, inView], [P1_ANSWERED, inView], new Set(['p1', 'p2'])), 'following');
  assert.equal(followingAfterItems('following', [outOfView, SAID, inView], [outOfView, { ...SAID, text: 'Edited.' }, inView], new Set(['p2'])), 'following');
});

test('a held list waits until no card is unanswered, then follows its end, and a list the owner scrolled away stays where it is', () => {
  const both = [openCard('p1'), openCard('p2')];
  assert.equal(followingAfterItems('held', both, [P1_ANSWERED, openCard('p2')], new Set()), 'held');
  assert.equal(followingAfterItems('held', [P1_ANSWERED, openCard('p2')], [P1_ANSWERED, { ...P1_ANSWERED, id: 'p2' }], new Set()), 'following');
  assert.equal(followingAfterItems('stopped', [openCard('p1')], [P1_ANSWERED], P1_IN_VIEW), 'stopped');
});

test('the unanswered cards in view are those whose row is among the rows on screen', () => {
  const rows = chatRows([openCard('p0'), SAID, openCard('p2'), answeredCard, openCard('p3')]);
  assert.deepEqual(idsAwaitingOwnerInView(rows, { startIndex: 1, endIndex: 3 }), new Set(['p2']));
  assert.deepEqual(idsAwaitingOwnerInView(rows, { startIndex: 2, endIndex: 4 }), new Set(['p2', 'p3']));
  assert.deepEqual(idsAwaitingOwnerInView(rows, null), new Set());
  const groupThenCard = chatRows([...['t1', 't2', 't3'].map((id): ChatItem => ({ kind: 'tool_call', id, tool: 'Read', summary: 'a.ts', input: 'a.ts', status: 'ok', durationMs: 1, output: '' })), openCard('p4')]);
  assert.deepEqual(idsAwaitingOwnerInView(groupThenCard, { startIndex: 0, endIndex: 1 }), new Set(['p4']));
});

test('a waiting card counts as settled once it is answered or withdrawn, by its id, not when it is only read again or a new item arrives', () => {
  const question: ChatItem = { kind: 'question', id: 'q1', questions: [], resolution: null };
  const before = [SAID, openCard('p1'), question];
  assert.deepEqual(idsSettled(before, [SAID, P1_ANSWERED, question]), ['p1']);
  assert.deepEqual(idsSettled(before, [SAID, openCard('p1'), { ...question, resolution: { kind: 'cancelled' } }]), ['q1']);
  assert.deepEqual(idsSettled(before, [{ ...SAID }, openCard('p1'), { ...question }, openCard('p2')]), []);
  assert.deepEqual(idsSettled([SAID, P1_ANSWERED], [SAID, { ...P1_ANSWERED }]), []);
  assert.deepEqual(idsSettled([], [SAID, P1_ANSWERED]), []);
});

test('the hold on answers ends half a second after it starts, once, and a stopped hold never ends itself', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let releases = 0;
  startAnswerHold(() => releases++);
  context.mock.timers.tick(499);
  assert.equal(releases, 0);
  context.mock.timers.tick(1);
  assert.equal(releases, 1);
  const stop = startAnswerHold(() => releases++);
  stop();
  context.mock.timers.tick(5000);
  assert.equal(releases, 1);
  assert.equal(ANSWER_HOLD_MS, 500);
});

test('merging fetched items with the ones already shown gives what adding them one by one gives', () => {
  const message = (id: string, text: string, delivery?: 'queued' | 'held' | 'withdrawn'): ChatItem => ({ kind: 'message', id, author: 'You', text, ...(delivery && { delivery }) });
  const fetched = [message('u1', 'one'), message('u2', 'two', 'queued'), message('u3', 'three', 'held'), message('u4', 'four', 'queued')];
  const current = [message('u1', 'one, newer'), message('u2', 'two'), message('u5', 'five'), message('u4', 'four', 'withdrawn')];
  assert.deepEqual(mergedItems(fetched, current), [message('u1', 'one, newer'), message('u3', 'three', 'held'), message('u4', 'four', 'withdrawn'), message('u2', 'two'), message('u5', 'five')]);
  assert.deepEqual(mergedItems(fetched, current), current.reduce(upsertItem, fetched));
  assert.deepEqual(mergedItems([], current), current);
  assert.deepEqual(mergedItems(fetched, []), fetched);
});

test('merging a long chat reads each item a fixed number of times, not once for every other item', () => {
  let idReads = 0;
  const counted = (index: number): ChatItem => ({
    kind: 'notice',
    get id() {
      idReads += 1;
      return `n${index}`;
    },
    text: 'line',
  });
  const items = Array.from({ length: 2000 }, (_, index) => counted(index));
  assert.equal(mergedItems(items, items).length, 2000);
  assert.ok(idReads <= 5 * 2000, `${idReads} id reads for 2000 items`);
});

test('a message or an answer over its limit names the length and the limit, and one at the limit passes', () => {
  assert.equal(messageLengthRefusal('a'.repeat(65_536)), null);
  assert.equal(messageLengthRefusal('a'.repeat(65_537)), 'Not sent: a message holds at most 65,536 characters; this one has 65,537.');
  assert.equal(answerLengthProblem('a'.repeat(4096)), null);
  assert.equal(answerLengthProblem('a'.repeat(4097)), 'Too long to send: an answer holds at most 4,096 characters; this one has 4,097.');
});

test('a withdrawn message goes back in the box ahead of what is typed there, unless another chat wrote it', () => {
  const withdrawn = { kind: 'message', id: 'u1', author: 'You', text: 'long text' } as const;
  assert.equal(draftAfterWithdraw(withdrawn, ''), 'long text');
  assert.equal(draftAfterWithdraw(withdrawn, 'typed meanwhile'), 'long text\ntyped meanwhile');
  assert.equal(draftAfterWithdraw({ ...withdrawn, sentBy: 'Chat 2' }, 'typed meanwhile'), 'typed meanwhile');
  assert.equal(withdrawnImagesText(1), 'Withdrawn without its image. Attach it again to send it.');
  assert.equal(withdrawnImagesText(2), 'Withdrawn without its 2 images. Attach them again to send them.');
});

test('picks of a question that allows several are sent in the order shown, joined with commas, with the typed answer last', () => {
  const several = { header: '', question: 'Which?', options: ['Fast, cheap', 'Safe', 'Small'], multiSelect: true as const };
  const first = withAnswerPick(new Map(), 'q1', 1, 'Safe');
  const both = withAnswerPick(first, 'q1', 1, 'Fast, cheap');
  assert.deepEqual(both.get('q1'), [[], ['Safe', 'Fast, cheap']]);
  assert.equal(answerText(several, both.get('q1')![1]!, ''), 'Fast, cheap, Safe');
  assert.equal(answerText(several, both.get('q1')![1]!, '  my own '), 'Fast, cheap, Safe, my own');
  assert.deepEqual(withAnswerPick(both, 'q1', 1, 'Fast, cheap').get('q1'), [[], ['Safe']]);
  assert.equal(answerText(several, [], ' '), '');
  assert.equal(answerText({ header: '', question: 'Which?', options: ['A'] }, [], ' typed '), 'typed');
});
