import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChainReading, GateView } from '../src/shared/gate.ts';
import type { SessionState } from '../src/shared/ipc.ts';
import { settingsChangedNoticeText, waitingNoticeName, waitingNoticeText, type Notice, type NoticeTarget } from '../src/shared/notice.ts';
import { NoticeCenter, type NativeNotice } from '../src/main/noticeCenter.ts';
import { KeelUpdateNotices, VerdictNotices, WAITING_NOTICE_COOLDOWN_MS, WaitingNotices } from '../src/main/notices.ts';

const SESSION = '00000000-0000-4000-8000-000000000001';
const WAITING: SessionState = { phase: 'waiting', estimated: true };
const WORKING: SessionState = { phase: 'working' };

function waitingEvent(state: SessionState, now: number, windowFocused = false) {
  return { sessionId: SESSION, worktreeId: 'w2', worktreeName: 'feat-login', state, windowFocused, now };
}

test('a session that starts waiting while the window is not focused gives one notice naming the worktree', () => {
  const notices = new WaitingNotices();
  assert.deepEqual(notices.onState(waitingEvent(WAITING, 0)), {
    text: 'feat-login: waiting for your input',
    target: { kind: 'session', worktreeId: 'w2', sessionId: SESSION },
  });
  assert.equal(notices.onState(waitingEvent(WAITING, 500)), null);
});

test('a keel whose origin commit differs from the installed one gives one notice per origin commit, pointing at the keel sheet', () => {
  const notices = new KeelUpdateNotices();
  const installed = '1111111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const released = '2222222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const releasedLater = '3333333333cccccccccccccccccccccccccccccc';

  assert.equal(notices.onUpdateRead({ kind: 'current', head: installed }), null);
  assert.equal(notices.onUpdateRead({ kind: 'unknown', detail: 'origin not reached' }), null);
  assert.deepEqual(notices.onUpdateRead({ kind: 'available', head: installed, latest: released }), {
    text: 'keel was updated: origin is at 2222222222, installed is 1111111111. Open the keel sheet and press Update keel.',
    target: { kind: 'keel_setup' },
  });
  assert.equal(notices.onUpdateRead({ kind: 'available', head: installed, latest: released }), null);
  assert.equal(notices.onUpdateRead({ kind: 'unknown', detail: 'origin not reached' }), null);
  assert.equal(notices.onUpdateRead({ kind: 'available', head: installed, latest: released }), null);
  assert.equal(notices.onUpdateRead({ kind: 'available', head: installed, latest: releasedLater })?.target.kind, 'keel_setup');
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
  assert.equal(waitingNoticeText(waitingNoticeName('/repos/web-app-feat')), 'web-app-feat: waiting for your input');
});

test('the settings banner names the worktree, the session and the settings file that changed permissions or hooks', () => {
  assert.equal(
    settingsChangedNoticeText('feat-login', 'Chat 1', '/repos/feat-login/.claude/settings.local.json'),
    'feat-login Chat 1: settings changed: permissions/hooks in settings.local.json',
  );
});
