import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import type { ProjectView, SessionPhase, SessionView } from '../src/shared/ipc.ts';
import { needText, nextSessionNeedingYou, NOTHING_UNSEEN, sessionOnScreen, sessionsNeedingYou, unseenAfter, type UnseenSessions } from '../src/renderer/state/attention.ts';
import { needingYouEntries, paletteEntries, shownEntries } from '../src/renderer/state/palette.ts';

const PROJECTS: ProjectView[] = [
  { id: 'p1', name: 'web-app', root: '/repos/web-app', problem: null, worktrees: [{ id: 'w1', path: '/repos/web-app', branch: 'main', head: null }, { id: 'w2', path: '/repos/web-app-feat', branch: 'feat', head: null }] },
  { id: 'p2', name: 'api', root: '/repos/api', problem: null, worktrees: [{ id: 'w3', path: '/repos/api', branch: 'main', head: null }] },
];

const OPEN_CARD: ChatItem = { kind: 'permission', id: 'p1', tool: 'Bash', target: 'npm test', detail: null, input: '', allowSession: false, resolution: null };
const ANSWERED_CARD: ChatItem = { ...OPEN_CARD, resolution: 'allow_once' };

function session(id: string, worktreeId: string, state: SessionView['state'], kind: SessionView['kind'] = 'chat'): SessionView {
  return { id, worktreeId, kind, label: id, state };
}

function phases(steps: ReadonlyArray<[string, SessionPhase, string | null]>): UnseenSessions {
  return steps.reduce((current, [sessionId, phase, onScreenSessionId]) => unseenAfter(current, { kind: 'state', sessionId, phase, onScreenSessionId }), NOTHING_UNSEEN);
}

test('a turn that finishes on a tab that is not on screen leaves it unseen; one that finishes on screen does not', () => {
  assert.deepEqual([...phases([['s1', 'working', null], ['s1', 'waiting', null]]).ids], ['s1']);
  assert.deepEqual([...phases([['s1', 'working', 's1'], ['s1', 'waiting', 's1']]).ids], []);
  assert.deepEqual([...phases([['s1', 'working', 's2'], ['s1', 'waiting', 's2']]).ids], ['s1']);
});

test('a session that ended, failed, was refused or stopped off screen is unseen; a chat that only came up ready is not', () => {
  for (const outcome of ['ended', 'error', 'refused', 'stopped'] as const) assert.deepEqual([...phases([['s1', outcome, null]]).ids], ['s1'], outcome);
  assert.deepEqual([...phases([['s1', 'starting', null], ['s1', 'waiting', null]]).ids], []);
  assert.deepEqual([...phases([['s1', 'waiting', null]]).ids], [], 'a new chat sends no starting event, so its first ready is not a finished turn');
});

test('a session first met in a snapshot (a reload) is unseen once its running turn finishes, and a restored one is not', () => {
  const listed = unseenAfter(NOTHING_UNSEEN, { kind: 'listed', sessions: [session('running', 'w1', { phase: 'working' }), session('restored', 'w1', { phase: 'ended', exitCode: 0 })] });
  assert.deepEqual([...listed.ids], []);
  assert.deepEqual([...unseenAfter(listed, { kind: 'state', sessionId: 'running', phase: 'waiting', onScreenSessionId: null }).ids], ['running']);
  const relisted = unseenAfter(listed, { kind: 'listed', sessions: [session('running', 'w1', { phase: 'waiting', estimated: false })] });
  assert.equal(relisted, listed, 'a later snapshot does not overwrite a phase an event already gave');
});

test('a repeated state does not mark a viewed tab again', () => {
  const viewedWaiting = unseenAfter(phases([['s1', 'working', null], ['s1', 'waiting', null]]), { kind: 'viewed', sessionId: 's1' });
  assert.deepEqual([...unseenAfter(viewedWaiting, { kind: 'state', sessionId: 's1', phase: 'waiting', onScreenSessionId: null }).ids], []);
  const viewedEnded = unseenAfter(phases([['s2', 'ended', null]]), { kind: 'viewed', sessionId: 's2' });
  assert.deepEqual([...unseenAfter(viewedEnded, { kind: 'state', sessionId: 's2', phase: 'ended', onScreenSessionId: null }).ids], []);
});

test('a stopped session is grouped with the refused ones and says why; an unseen error says so', () => {
  const sessions = [
    session('stopped', 'w1', { phase: 'stopped', finding: { kind: 'unreadable', file: '/x', detail: 'EACCES' } }),
    session('failed', 'w1', { phase: 'error', message: 'boom' }),
    session('failed-seen', 'w1', { phase: 'error', message: 'boom' }),
  ];
  const needing = sessionsNeedingYou(PROJECTS, sessions, {}, new Set(['failed']));
  assert.deepEqual(needing.map((need) => [need.session.id, need.reason, needText(need)]), [
    ['failed', 'unseen', 'error, unseen'],
    ['stopped', 'refused', 'stopped by settings watcher'],
  ]);
});

test('an agent terminal whose waiting is estimated from output silence is called waiting for input (estimated), never a finished turn', () => {
  const terminal = session('Agent terminal 1', 'w2', { phase: 'waiting', estimated: true }, 'terminal');
  const needing = sessionsNeedingYou(PROJECTS, [terminal], {}, new Set(['Agent terminal 1']));
  assert.deepEqual(needing.map(needText), ['waiting for input (estimated), unseen']);
  assert.deepEqual(needingYouEntries(PROJECTS, needing).map((entry) => entry.label), ['Waiting for input (estimated), unseen: Agent terminal 1 in web-app / feat']);
  const finished = sessionsNeedingYou(PROJECTS, [session('Chat 2', 'w2', { phase: 'waiting', estimated: false })], {}, new Set(['Chat 2']));
  assert.deepEqual(finished.map(needText), ['finished a turn, unseen']);
});

test('viewing the tab clears it, and only that tab', () => {
  const both = phases([['s1', 'working', null], ['s1', 'waiting', null], ['s2', 'ended', null]]);
  const viewed = unseenAfter(both, { kind: 'viewed', sessionId: 's1' });
  assert.deepEqual([...viewed.ids], ['s2']);
  assert.equal(unseenAfter(viewed, { kind: 'viewed', sessionId: 's1' }), viewed);
});

test('a tab is on screen only while the window has focus', () => {
  assert.equal(sessionOnScreen('s1', true), 's1');
  assert.equal(sessionOnScreen('s1', false), null);
});

test('sessions needing you come across projects: open cards first, then unseen sessions, then refused ones, each in sidebar order', () => {
  const sessions = [
    session('refused-w1', 'w1', { phase: 'refused', refusal: { kind: 'dev_build', gate: 'gated', detail: '' } }),
    session('unseen-w3', 'w3', { phase: 'waiting', estimated: false }),
    session('card-w3', 'w3', { phase: 'waiting', estimated: false }),
    session('unseen-w1', 'w1', { phase: 'ended', exitCode: 0 }),
    session('card-w2', 'w2', { phase: 'waiting', estimated: false }),
    session('answered', 'w2', { phase: 'waiting', estimated: false }),
    session('seen', 'w1', { phase: 'waiting', estimated: false }),
    session('gone', 'w9', { phase: 'waiting', estimated: false }),
  ];
  const items = { 'card-w3': [OPEN_CARD], 'card-w2': [OPEN_CARD], answered: [ANSWERED_CARD], gone: [OPEN_CARD] };
  const needing = sessionsNeedingYou(PROJECTS, sessions, items, new Set(['unseen-w3', 'unseen-w1', 'card-w2', 'gone']));
  assert.deepEqual(needing.map((need) => [need.session.id, need.reason]), [
    ['card-w2', 'decision'],
    ['card-w3', 'decision'],
    ['unseen-w1', 'unseen'],
    ['unseen-w3', 'unseen'],
    ['refused-w1', 'refused'],
  ]);
});

test('the next session needing you steps after the shown one and wraps; with none, or only the shown one, there is nothing to go to', () => {
  const sessions = [session('a', 'w1', { phase: 'waiting', estimated: false }), session('b', 'w2', { phase: 'waiting', estimated: false })];
  const needing = sessionsNeedingYou(PROJECTS, sessions, { a: [OPEN_CARD], b: [OPEN_CARD] }, new Set());
  assert.equal(nextSessionNeedingYou(needing, null)?.session.id, 'a');
  assert.equal(nextSessionNeedingYou(needing, 'elsewhere')?.session.id, 'a');
  assert.equal(nextSessionNeedingYou(needing, 'a')?.session.id, 'b');
  assert.equal(nextSessionNeedingYou(needing, 'b')?.session.id, 'a');
  assert.equal(nextSessionNeedingYou(needing.slice(0, 1), 'a'), null);
  assert.equal(nextSessionNeedingYou([], null), null);
});

test('with an empty query the palette lists sessions needing you first, in the same order, each row saying why and jumping to its tab; a typed query lists as before', () => {
  const sessions = [
    session('Chat 1', 'w1', { phase: 'refused', refusal: { kind: 'dev_build', gate: 'gated', detail: '' } }),
    session('Chat 2', 'w2', { phase: 'waiting', estimated: false }),
    session('Chat 3', 'w3', { phase: 'waiting', estimated: false }),
    session('Agent terminal 1', 'w3', { phase: 'ended', exitCode: 0 }, 'terminal'),
  ];
  const needing = sessionsNeedingYou(PROJECTS, sessions, { 'Chat 3': [OPEN_CARD] }, new Set(['Chat 2', 'Agent terminal 1']));
  const entries = paletteEntries(PROJECTS, sessions);
  const first = shownEntries(entries, needingYouEntries(PROJECTS, needing), '');
  assert.deepEqual(first.slice(0, 4).map((entry) => entry.label), [
    'Needs your decision: Chat 3 in api / main',
    'Finished a turn, unseen: Chat 2 in web-app / feat',
    'Ended, unseen: Agent terminal 1 in api / main',
    'Refused at start: Chat 1 in web-app / main',
  ]);
  assert.deepEqual(first[0]!.action, { kind: 'session', worktreeId: 'w3', sessionId: 'Chat 3' });
  assert.equal(first[4]!.label, 'New Agent Terminal');
  assert.equal(shownEntries(entries, needingYouEntries(PROJECTS, needing), '  ').length, entries.length + 4);
  assert.deepEqual(shownEntries(entries, needingYouEntries(PROJECTS, needing), 'chat 3').map((entry) => [entry.verb, entry.label]), [['Go to tab: ', 'Chat 3 in api / main']]);
});

test('an agent terminal that claude reports as asking needs a decision, seen or not', () => {
  const terminal = session('Agent terminal 1', 'w2', { phase: 'waiting', estimated: false, decision: true }, 'terminal');
  assert.deepEqual(sessionsNeedingYou(PROJECTS, [terminal], {}, new Set()).map(needText), ['needs your decision']);
});
