import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChainReading, GateView } from '../src/shared/gate.ts';
import type { SessionState } from '../src/shared/ipc.ts';
import { settingsChangedNoticeText, waitingNoticeName, waitingNoticeText, bannersWith, MAX_BANNERS_OF_A_KIND, noticeKey, withoutViewedNotices, type Notice, type NoticeTarget } from '../src/shared/notice.ts';
import { NoticeCenter, type NativeNotice } from '../src/main/noticeCenter.ts';
import { KeelUpdateNotices, VerdictNotices, WAITING_NOTICE_COOLDOWN_MS, WaitingNotices, chimesInApp, sessionIsOnScreen } from '../src/main/notices.ts';

const SESSION = '00000000-0000-4000-8000-000000000001';
const WAITING: SessionState = { phase: 'waiting', estimated: true };
const WORKING: SessionState = { phase: 'working' };

const FINISHED: SessionState = { phase: 'waiting', estimated: false };

const OTHER_SESSION = '00000000-0000-4000-8000-000000000002';

function waitingEvent(state: SessionState, now: number, onScreen = false, awaitsDecision = false, windowFocused = onScreen, ownerTyped = false) {
  return { sessionId: SESSION, worktreeId: 'w2', worktreeName: 'feat-login', state, awaitsDecision, onScreen, windowFocused, ownerTyped, now };
}

test('a chat that only came up ready, with no turn run, sends nothing into the focused window, and its first finished turn is not held back by a cooldown', () => {
  const notices = new WaitingNotices();
  assert.equal(notices.onState(waitingEvent(FINISHED, 0, false, false, true)), null);
  notices.onState(waitingEvent(WORKING, 1_000, false, false, true));
  assert.equal(notices.onState(waitingEvent(FINISHED, 2_000, false, false, true))?.text, 'feat-login: finished a turn');
});

test('a chat that came up ready while the window is not focused still sends its waiting notice', () => {
  const notices = new WaitingNotices();
  assert.equal(notices.onState(waitingEvent(FINISHED, 0, false, false, false))?.text, 'feat-login: waiting for your input');
});

test('a turn the owner watched finish leaves no cooldown: the next turn that finishes off screen within the minute notifies', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0));
  assert.equal(notices.onState(waitingEvent(FINISHED, 1_000, true)), null);
  notices.onState(waitingEvent(WORKING, 2_000));
  assert.equal(notices.onState(waitingEvent(FINISHED, 40_000, false, false, true))?.text, 'feat-login: finished a turn');
});

test('a banner shown in the focused window starts the cooldown, and an event of that session while it is on screen ends it: the finish 30 s later notifies', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0));
  assert.equal(notices.onState(waitingEvent(FINISHED, 1_000, false, false, true))?.text, 'feat-login: finished a turn');
  notices.onState(waitingEvent(WORKING, 5_000, true));
  assert.equal(notices.onState(waitingEvent(FINISHED, 30_000, false, false, false))?.text, 'feat-login: finished a turn');
});

test('the same banner with the working event off screen keeps the cooldown: the finish at 30 s sends nothing, and one after the minute does', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0));
  assert.equal(notices.onState(waitingEvent(FINISHED, 1_000, false, false, true))?.text, 'feat-login: finished a turn');
  notices.onState(waitingEvent(WORKING, 5_000, false, false, true));
  assert.equal(notices.onState(waitingEvent(FINISHED, 30_000, false, false, false)), null);
  notices.onState(waitingEvent(WORKING, 31_000));
  assert.equal(notices.onState(waitingEvent(FINISHED, 61_000, false, false, false))?.text, 'feat-login: finished a turn');
});

test('a notification sent while the window is not focused is followed by an on-screen event of the session, and the unfocused finish within the minute notifies', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0));
  assert.equal(notices.onState(waitingEvent(FINISHED, 1_000, false, false, false))?.text, 'feat-login: finished a turn');
  notices.onState(waitingEvent(WORKING, 10_000, true));
  assert.equal(notices.onState(waitingEvent(FINISHED, 20_000, false, false, false))?.text, 'feat-login: finished a turn');
});

test('an on-screen event of one session does not end the cooldown of another', () => {
  const notices = new WaitingNotices();
  const other = (state: SessionState, now: number, onScreen = false) => ({ ...waitingEvent(state, now, onScreen), sessionId: OTHER_SESSION });
  notices.onState(waitingEvent(WORKING, 0));
  assert.ok(notices.onState(waitingEvent(FINISHED, 1_000)));
  notices.onState(other(WORKING, 5_000, true));
  notices.onState(waitingEvent(WORKING, 6_000));
  assert.equal(notices.onState(waitingEvent(FINISHED, 30_000)), null);
});

test('a session is on screen only while the window is focused and its tab is the selected one', () => {
  assert.equal(sessionIsOnScreen(SESSION, SESSION, true), true);
  assert.equal(sessionIsOnScreen(SESSION, OTHER_SESSION, true), false);
  assert.equal(sessionIsOnScreen(SESSION, null, true), false);
  assert.equal(sessionIsOnScreen(SESSION, SESSION, false), false);
});

test('a session that waits while the owner looks at another tab of the focused window gets its notice', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0));
  const onScreen = sessionIsOnScreen(SESSION, OTHER_SESSION, true);
  assert.equal(notices.onState(waitingEvent(FINISHED, 1, onScreen))?.text, 'feat-login: finished a turn');
});

test('the in-app sound plays for a chat notice shown in the focused window, and only with the sound switch on', () => {
  assert.equal(chimesInApp({ windowFocused: true, state: FINISHED, noticeSound: true }), true);
  assert.equal(chimesInApp({ windowFocused: true, state: FINISHED, noticeSound: false }), false);
  assert.equal(chimesInApp({ windowFocused: false, state: FINISHED, noticeSound: true }), false);
});

test('an agent terminal, whose waiting is only estimated, never plays the in-app sound', () => {
  assert.equal(chimesInApp({ windowFocused: true, state: WAITING, noticeSound: true }), false);
});

test('a chat that stops at an open permission or question card says it needs a decision, and one that only finished its turn says so', () => {
  const target = { kind: 'session', worktreeId: 'w2', sessionId: SESSION };
  const decision = new WaitingNotices();
  decision.onState(waitingEvent(WORKING, 0));
  assert.deepEqual(decision.onState(waitingEvent(FINISHED, 1, false, true)), { text: 'feat-login: needs your decision', target, goesWhenViewed: true });
  const finished = new WaitingNotices();
  finished.onState(waitingEvent(WORKING, 0));
  assert.deepEqual(finished.onState(waitingEvent(FINISHED, 1)), { text: 'feat-login: finished a turn', target, goesWhenViewed: true });
});

test('a chat that only came up ready, with no turn run yet, does not claim a finished turn', () => {
  assert.equal(new WaitingNotices().onState(waitingEvent(FINISHED, 0))?.text, 'feat-login: waiting for your input');
});

test('both texts follow the existing rule: none while the session is on screen, one per waiting episode', () => {
  const notices = new WaitingNotices();
  assert.equal(notices.onState(waitingEvent(FINISHED, 0, true, true)), null);
  assert.equal(notices.onState(waitingEvent(FINISHED, 10, false, true)), null);
  assert.equal(new WaitingNotices().onState(waitingEvent(FINISHED, 0, true)), null);
});

test('the decision and finished texts carry the name through the same sanitising as before', () => {
  const name = waitingNoticeName(`/repos/한-‮${'a'.repeat(60)}`);
  assert.equal(waitingNoticeText(name, 'decision'), `한-${'a'.repeat(38)}: needs your decision`);
  assert.equal(waitingNoticeText(name, 'finished_turn'), `한-${'a'.repeat(38)}: finished a turn`);
});

test('an agent terminal, whose waiting is estimated and cannot tell a card from a finished turn, keeps the waiting text; one notice per episode', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0));
  assert.deepEqual(notices.onState(waitingEvent(WAITING, 0)), {
    text: 'feat-login: waiting for your input',
    target: { kind: 'session', worktreeId: 'w2', sessionId: SESSION },
    goesWhenViewed: true,
  });
  assert.equal(notices.onState(waitingEvent(WAITING, 500)), null);
});

test('a keel whose origin commit differs from the installed one gives one notice per origin commit, pointing at the keel sheet', () => {
  const notices = new KeelUpdateNotices();
  const installed = '1111111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const released = '2222222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const releasedLater = '3333333333cccccccccccccccccccccccccccccc';

  assert.equal(notices.onUpdateRead({ kind: 'current', head: installed }, true), null);
  assert.equal(notices.onUpdateRead({ kind: 'unknown', detail: 'origin not reached' }, true), null);
  assert.deepEqual(notices.onUpdateRead({ kind: 'available', head: installed, latest: released }, true), {
    text: 'keel was updated: origin is at 2222222222, installed is 1111111111. Open the keel sheet and press Update keel.',
    target: { kind: 'keel_setup' },
  });
  assert.equal(notices.onUpdateRead({ kind: 'available', head: installed, latest: released }, true), null);
  assert.equal(notices.onUpdateRead({ kind: 'unknown', detail: 'origin not reached' }, true), null);
  assert.equal(notices.onUpdateRead({ kind: 'available', head: installed, latest: released }, true), null);
  assert.deepEqual(notices.onUpdateRead({ kind: 'available', head: installed, latest: releasedLater }, false), {
    text: 'keel was updated: origin is at 3333333333, installed is 1111111111. Open the keel sheet for the command to run in Terminal.app.',
    target: { kind: 'keel_setup' },
  });
});

test('no waiting notice while the window is focused', () => {
  const notices = new WaitingNotices();
  assert.equal(notices.onState(waitingEvent(WAITING, 0, true)), null);
  assert.equal(notices.onState(waitingEvent(WAITING, 10, false)), null);
});

test('flapping between working and waiting is debounced per session for the cooldown', () => {
  const notices = new WaitingNotices();
  assert.ok(notices.onState(waitingEvent(WAITING, 0)));
  assert.equal(notices.onState(waitingEvent(WORKING, 4000)), null);
  assert.equal(notices.onState(waitingEvent(WAITING, 7000)), null);
  assert.equal(notices.onState(waitingEvent(WORKING, WAITING_NOTICE_COOLDOWN_MS - 1)), null);
  assert.equal(notices.onState(waitingEvent(WAITING, WAITING_NOTICE_COOLDOWN_MS - 1)), null);
  assert.equal(notices.onState(waitingEvent(WORKING, WAITING_NOTICE_COOLDOWN_MS)), null);
  assert.ok(notices.onState(waitingEvent(WAITING, WAITING_NOTICE_COOLDOWN_MS)));
  assert.equal(WAITING_NOTICE_COOLDOWN_MS, 60_000);
});

test('a decision that follows a finished-turn notice inside the cooldown is still sent, once per waiting episode and only while the window is unfocused; a second decision inside the cooldown is not', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0));
  assert.equal(notices.onState(waitingEvent(FINISHED, 1000))?.text, 'feat-login: finished a turn');
  notices.onState(waitingEvent(WORKING, 2000));
  assert.equal(notices.onState(waitingEvent(FINISHED, 3000, false, true))?.text, 'feat-login: needs your decision');
  assert.equal(notices.onState(waitingEvent(FINISHED, 3500, false, true)), null, 'once per waiting episode');
  notices.onState(waitingEvent(WORKING, 4000));
  assert.equal(notices.onState(waitingEvent(FINISHED, 5000, false, true)), null, 'a decision after a decision keeps the cooldown');
  notices.onState(waitingEvent(WORKING, 6000));
  assert.equal(notices.onState(waitingEvent(FINISHED, 7000)), null, 'a finished turn keeps the cooldown');

  const focused = new WaitingNotices();
  focused.onState(waitingEvent(WORKING, 0));
  assert.ok(focused.onState(waitingEvent(FINISHED, 1000)));
  focused.onState(waitingEvent(WORKING, 2000));
  assert.equal(focused.onState(waitingEvent(FINISHED, 3000, true, true)), null, 'none while the window is focused');
});

function chain(id: string, verdict: ChainReading['verdict'], approved = false): ChainReading {
  return { id, repo: 'web-app', verdict, headEvidenceId: 'review-1', approved };
}

function view(worktreeId: string, readChain: ChainReading | null): GateView {
  return {
    worktreeId,
    git: null,
    checking: false,
    checkedAt: '2026-12-07T10:00:00.000Z',
    check: { kind: 'read', ok: false, gated: true, risk: 'standard', rootRunId: readChain?.id ?? null, reasons: [] },
    show: { kind: 'read', repo: 'web-app', chain: readChain, testsRecorded: true },
    score: null,
    denies: { kind: 'read', rows: [] },
    registryChanges: [],
  };
}

test('the first read of a worktree is not a verdict change, so launch notifies nothing', () => {
  const notices = new VerdictNotices();
  assert.equal(notices.onGateView(view('w1', chain('r-11c0a9f2', 'PASS'))), null);
  assert.equal(notices.onGateView(view('w1', chain('r-11c0a9f2', 'PASS'))), null);
});

test('a verdict change gives the PASS or NEEDS_FIXES text, aimed at the gate panel', () => {
  const notices = new VerdictNotices();
  notices.onGateView(view('w1', chain('r-11c0a9f2', 'NEEDS_FIXES')));
  assert.deepEqual(notices.onGateView(view('w1', chain('r-11c0a9f2', 'PASS'))), {
    text: 'web-app r-11c0a9f2: review PASS. Still needs your approval in Terminal.app.',
    target: { kind: 'gate', worktreeId: 'w1' },
  });
  assert.deepEqual(notices.onGateView(view('w1', chain('r-11c0a9f2', 'NEEDS_FIXES'))), {
    text: 'web-app r-11c0a9f2: review NEEDS_FIXES',
    target: { kind: 'gate', worktreeId: 'w1' },
  });
});

test('a new chain after the first read notifies; an approved PASS does not; one chain in two worktrees notifies once', () => {
  const notices = new VerdictNotices();
  notices.onGateView(view('w1', null));
  notices.onGateView(view('w2', null));
  assert.ok(notices.onGateView(view('w1', chain('r-52d9e417', 'PASS'))));
  assert.equal(notices.onGateView(view('w2', chain('r-52d9e417', 'PASS'))), null);
  assert.equal(notices.onGateView(view('w1', chain('r-99aa00bb', 'PASS', true))), null);
});

test('an unread show neither notifies nor primes the worktree', () => {
  const notices = new VerdictNotices();
  assert.equal(notices.onGateView({ ...view('w1', null), show: { kind: 'unknown', detail: 'exit 2' } }), null);
  assert.equal(notices.onGateView(view('w1', chain('r-11c0a9f2', 'PASS'))), null);
});

class FakeNative implements NativeNotice {
  listeners: Record<string, (arg?: string) => void> = {};
  readonly behaviour: 'show' | 'fail' | 'silent';
  constructor(behaviour: 'show' | 'fail' | 'silent') {
    this.behaviour = behaviour;
  }
  onShow(listener: () => void) {
    this.listeners.show = listener;
  }
  onFailed(listener: (error: string) => void) {
    this.listeners.failed = (error) => listener(error ?? '');
  }
  onClick(listener: () => void) {
    this.listeners.click = listener;
  }
  onClose(listener: () => void) {
    this.listeners.close = listener;
  }
  show() {
    if (this.behaviour === 'show') queueMicrotask(() => this.listeners.show?.());
    if (this.behaviour === 'fail') queueMicrotask(() => this.listeners.failed?.('not authorized'));
  }
}

test('a notice sent where the owner looks is the in-app banner while the window is focused, and a notification otherwise', async () => {
  const notice: Notice = { text: 'keel was updated', target: { kind: 'keel_setup' } };
  const focusedWindow = center(true, 'show');
  assert.equal(await focusedWindow.noticeCenter.sendWhereTheOwnerLooks(notice, true), 'banner');
  assert.deepEqual(focusedWindow.banners, [notice]);
  assert.equal(focusedWindow.created.length, 0);

  const elsewhere = center(true, 'show');
  assert.equal(await elsewhere.noticeCenter.sendWhereTheOwnerLooks(notice, false), 'notification');
  assert.deepEqual(elsewhere.banners, []);
  assert.equal(elsewhere.created.length, 1);
});

function center(supported: boolean, behaviour: 'show' | 'fail' | 'silent') {
  const banners: Notice[] = [];
  const focused: NoticeTarget[] = [];
  const logged: Array<[string, Record<string, unknown> | undefined]> = [];
  const created: FakeNative[] = [];
  const noticeCenter = new NoticeCenter({
    supported: () => supported,
    create: () => {
      const native = new FakeNative(behaviour);
      created.push(native);
      return native;
    },
    banner: (notice) => banners.push(notice),
    focus: (target) => focused.push(target),
    log: (event, fields) => logged.push([event, fields]),
    showTimeoutMs: 30,
  });
  return { noticeCenter, banners, focused, logged, created };
}

const NOTICE: Notice = { text: 'feat-login: waiting for your input', target: { kind: 'session', worktreeId: 'w2', sessionId: SESSION } };

test('a shown notification is the notification path, kept alive until clicked, and a click only focuses its target', async () => {
  const { noticeCenter, banners, focused, logged, created } = center(true, 'show');
  assert.equal(await noticeCenter.send(NOTICE), 'notification');
  assert.deepEqual(banners, []);
  assert.equal(noticeCenter.liveCount, 1);
  assert.equal(logged[0]?.[0], 'notice.sent');
  assert.equal(logged[0]?.[1]?.path, 'notification');
  assert.match(String(logged[0]?.[1]?.note), /not confirmed/);
  created[0]!.listeners.click!();
  assert.deepEqual(focused, [NOTICE.target]);
  assert.equal(noticeCenter.liveCount, 0);
});

test('unsupported, failed and silent notifications fall back to the in-app banner and log why', async () => {
  for (const [supported, behaviour, reason] of [
    [false, 'show', 'notifications are not supported'],
    [true, 'fail', 'notification failed: not authorized'],
    [true, 'silent', 'no show event within 30 ms'],
  ] as const) {
    const { noticeCenter, banners, logged } = center(supported, behaviour);
    assert.equal(await noticeCenter.send(NOTICE), 'banner', reason);
    assert.deepEqual(banners, [NOTICE]);
    assert.deepEqual(logged.map(([event, fields]) => [event, fields?.path, fields?.reason]), [['notice.sent', 'banner', reason]]);
    assert.equal(noticeCenter.liveCount, 0);
  }
});

test('one chain id in two repos keeps a verdict per repo, so a change in one repo is not hidden by the other', () => {
  const notices = new VerdictNotices();
  const inRepo = (worktreeId: string, repo: string, verdict: ChainReading['verdict']): GateView => {
    const base = view(worktreeId, { ...chain('rv-20261207T101712Z-f58ac8', verdict), repo });
    return { ...base, show: { kind: 'read', repo, chain: { ...chain('rv-20261207T101712Z-f58ac8', verdict), repo }, testsRecorded: true } };
  };
  assert.equal(notices.onGateView(inRepo('w1', 'flareshin/web-app', 'NEEDS_FIXES')), null);
  assert.equal(notices.onGateView(inRepo('w2', 'flareshin/api', 'PASS')), null);
  assert.deepEqual(notices.onGateView(inRepo('w1', 'flareshin/web-app', 'PASS')), {
    text: 'flareshin/web-app rv-20261207T101712Z-f58ac8: review PASS. Still needs your approval in Terminal.app.',
    target: { kind: 'gate', worktreeId: 'w1' },
  });
  assert.equal(notices.onGateView(inRepo('w2', 'flareshin/api', 'PASS')), null);
});

test('the waiting notice names the worktree folder in any script, without control, format, private-use or unassigned characters, at most 40 characters', () => {
  assert.equal(waitingNoticeName('/Users/me/git/web-app-feat-login'), 'web-app-feat-login');
  assert.equal(waitingNoticeName('/repos/caf\u00e9-\u001b[31mred\u0007-\u202eevil'), 'caf\u00e9-[31mred-evil');
  assert.equal(waitingNoticeName(`/repos/${'a'.repeat(60)}`), 'a'.repeat(40));
  assert.equal(waitingNoticeName('/repos/\u4e2d\u6587'), '\u4e2d\u6587');
  assert.equal(waitingNoticeName('/repos/\ud55c\uae00 \uc791\uc5c5'), '\ud55c\uae00 \uc791\uc5c5');
  assert.equal(waitingNoticeName('/repos/\u1112\u1161\u11ab\u1100\u1173\u11af'), '\ud55c\uae00', 'a decomposed name is shown composed');
  assert.equal(waitingNoticeName('/repos/a+b=c~$d'), 'a+b=c~$d');
  assert.equal(waitingNoticeName('/repos/x\u200b\u200dy\u2066z\u2028w\ue000v\u0378u\u3164\u2800t\ufeffs'), 'xyzwvuts');
  assert.equal(waitingNoticeName('/repos/\u202e\u200b\ue000'), 'worktree');
  const astralAtTheCut = `${'a'.repeat(39)}\u{1F600}b`;
  assert.equal(waitingNoticeName(`/repos/${astralAtTheCut}`), `${'a'.repeat(39)}\u{1F600}`);
  assert.equal(waitingNoticeName(`/repos/${'\u{20000}'.repeat(45)}`), '\u{20000}'.repeat(40));
  assert.equal(waitingNoticeText(waitingNoticeName('/repos/web-app-feat'), 'waiting'), 'web-app-feat: waiting for your input');
});

test('the settings banner names the worktree, the session and the settings file that changed permissions or hooks', () => {
  assert.equal(
    settingsChangedNoticeText('feat-login', 'Chat 1', '/repos/feat-login/.claude/settings.local.json'),
    'feat-login Chat 1: settings changed: permissions/hooks in settings.local.json',
  );
});

test('looking at a session takes its waiting banners away and leaves its settings warning and the banners of other sessions, the gate and keel setup', () => {
  const waiting = new WaitingNotices();
  waiting.onState(waitingEvent(WORKING, 0));
  const mine = waiting.onState(waitingEvent(FINISHED, 1))!;
  const warning: Notice = { text: settingsChangedNoticeText('feat-login', 'Chat 1', '/repo/.claude/settings.json'), target: { kind: 'session', worktreeId: 'w2', sessionId: SESSION } };
  const other: Notice = { text: 'fix-cart: finished a turn', target: { kind: 'session', worktreeId: 'w3', sessionId: OTHER_SESSION }, goesWhenViewed: true };
  const gate: Notice = { text: 'web-app r-1: review NEEDS_FIXES', target: { kind: 'gate', worktreeId: 'w2' } };
  const keel: Notice = { text: 'keel was updated', target: { kind: 'keel_setup' } };
  assert.deepEqual(withoutViewedNotices([mine, warning, other, gate, keel], SESSION), [warning, other, gate, keel]);
});

function finishedBanner(sessionId: string, worktreeName = 'feat-login'): Notice {
  return { text: `${worktreeName}: finished a turn`, target: { kind: 'session', worktreeId: 'w2', sessionId }, goesWhenViewed: true };
}

test('waiting banners never push a settings warning out: each kind keeps its own newest three', () => {
  const warning: Notice = { text: settingsChangedNoticeText('feat-login', 'Chat 1', '/repo/.claude/settings.json'), target: { kind: 'session', worktreeId: 'w2', sessionId: SESSION } };
  const sessionIds = [3, 4, 5, 6].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
  const shown = sessionIds.reduce((banners, sessionId) => bannersWith(banners, finishedBanner(sessionId), null), [warning]);
  assert.equal(MAX_BANNERS_OF_A_KIND, 3);
  assert.deepEqual(shown, [finishedBanner(sessionIds[3]!), finishedBanner(sessionIds[2]!), finishedBanner(sessionIds[1]!), warning]);
});

test('a waiting banner that arrives for the session on screen is not shown; its settings warning is', () => {
  const warning: Notice = { text: 'feat-login Chat 1: settings changed: permissions/hooks in settings.json', target: { kind: 'session', worktreeId: 'w2', sessionId: SESSION } };
  assert.deepEqual(bannersWith([], finishedBanner(SESSION), SESSION), []);
  assert.deepEqual(bannersWith([], finishedBanner(SESSION), OTHER_SESSION), [finishedBanner(SESSION)]);
  assert.deepEqual(bannersWith([], warning, SESSION), [warning]);
});

test('two sessions of one worktree with the same banner text both keep their banner, and a repeat for one session replaces only its own', () => {
  const both = bannersWith(bannersWith([], finishedBanner(SESSION), null), finishedBanner(OTHER_SESSION), null);
  assert.deepEqual(both, [finishedBanner(OTHER_SESSION), finishedBanner(SESSION)]);
  assert.deepEqual(bannersWith(both, finishedBanner(SESSION), null), [finishedBanner(SESSION), finishedBanner(OTHER_SESSION)]);
  assert.notEqual(noticeKey(finishedBanner(SESSION)), noticeKey(finishedBanner(OTHER_SESSION)));
});

const STARTING: SessionState = { phase: 'starting' };

test('an agent terminal that goes quiet for the first time after it started sends nothing into the focused window; its later waits do, without a sound', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0, false, false, true));
  assert.equal(notices.onState(waitingEvent(WAITING, 3_000, false, false, true)), null);
  notices.onState(waitingEvent(WORKING, 4_000, false, false, true));
  assert.equal(notices.onState(waitingEvent(WAITING, 9_000, false, false, true))?.text, 'feat-login: waiting for your input');
  assert.equal(chimesInApp({ windowFocused: true, state: WAITING, noticeSound: true }), false);
});

test('an agent terminal the owner typed into before its first quiet is not held back: that quiet may be the end of a real turn', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0, false, false, true, true));
  assert.equal(notices.onState(waitingEvent(WAITING, 30_000, false, false, true, true))?.text, 'feat-login: waiting for your input');
});

test('a resumed chat that only comes up ready says nothing into the focused window, though it ran a turn before it ended', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0, true));
  notices.onState(waitingEvent(FINISHED, 1_000, true));
  notices.onState(waitingEvent({ phase: 'ended', exitCode: 0 } as SessionState, 2_000, true));
  notices.onState(waitingEvent(STARTING, 3_000, false, false, true));
  assert.equal(notices.onState(waitingEvent(FINISHED, 4_000, false, false, true)), null);
  notices.onState(waitingEvent(WORKING, 5_000, false, false, true));
  assert.equal(notices.onState(waitingEvent(FINISHED, 6_000, false, false, true))?.text, 'feat-login: finished a turn');
});

test('lasting banners keep only their newest three', () => {
  const warning = (n: number): Notice => ({ text: `warning ${n}`, target: { kind: 'gate', worktreeId: `w${n}` } });
  const shown = [1, 2, 3, 4].reduce<Notice[]>((banners, n) => bannersWith(banners, warning(n), null), []);
  assert.deepEqual(shown, [warning(4), warning(3), warning(2)]);
});

test('an agent terminal started again under the same id is quiet for its first wait again', () => {
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0, false, false, true));
  notices.onState(waitingEvent(WAITING, 3_000, false, false, true));
  notices.onState(waitingEvent({ phase: 'ended', exitCode: 0 } as SessionState, 4_000, false, false, true));
  notices.onState(waitingEvent(STARTING, 5_000, false, false, true));
  notices.onState(waitingEvent(WORKING, 6_000, false, false, true));
  assert.equal(notices.onState(waitingEvent(WAITING, 9_000, false, false, true)), null);
});

test('a chat that came up ready stays quiet in the focused window whatever was typed elsewhere, and the chime never sounds for a session that is working', () => {
  const notices = new WaitingNotices();
  assert.equal(notices.onState(waitingEvent(FINISHED, 0, false, false, true, true)), null);
  assert.equal(chimesInApp({ windowFocused: true, state: WORKING, noticeSound: true }), false);
});

test('a waiting banner dropped because its session is on screen leaves the banners already shown', () => {
  const shown = [finishedBanner(OTHER_SESSION)];
  assert.deepEqual(bannersWith(shown, finishedBanner(SESSION), SESSION), shown);
});

test('an agent terminal that asks for permission sends a decision notice, also when it was already waiting, and repeats none in that episode', () => {
  const ASKING: SessionState = { phase: 'waiting', estimated: false, decision: true };
  const notices = new WaitingNotices();
  notices.onState(waitingEvent(WORKING, 0));
  assert.equal(notices.onState(waitingEvent(FINISHED, 1_000))?.text, 'feat-login: finished a turn');
  assert.equal(notices.onState(waitingEvent(ASKING, 2_000, false, true))?.text, 'feat-login: needs your decision');
  assert.equal(notices.onState(waitingEvent(WAITING, 3_000)), null);
  assert.equal(notices.onState(waitingEvent(ASKING, 90_000, false, true)), null);
});
