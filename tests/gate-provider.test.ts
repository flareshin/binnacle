import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gateBadge, type GateView } from '../src/shared/gate.ts';
import { approvalDialogText } from '../src/main/approvalDialog.ts';
import { ownerWindowText } from '../src/main/ownerWindowPage.ts';
import { execKeel, KEEL_GIT_ENV, type KeelRunner } from '../src/main/gateCheck.ts';
import { GateProvider, type GateProviderDeps } from '../src/main/gateProvider.ts';
import { keelLogsDir, readLogTail } from '../src/main/keelLogs.ts';
import { ALLOWED_ENV_NAMES, buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { chainJson, checkJson, FakeKeel, showJson } from './helpers/fakeKeel.ts';

const ROOT = 'rv-20261207T101712Z-f58ac8';
const WORKTREE = { id: 'w1', path: '/repos/web-app-feat', projectRoot: '/repos/web-app' };
const SESSION_MINE = '11111111-1111-4111-8111-111111111111';
const SESSION_OTHER = '22222222-2222-4222-8222-222222222222';
const SPAWN_ENV = buildSpawnEnv({ home: os.homedir(), user: 'owner', shell: '/bin/zsh', tmpdir: os.tmpdir() }, {}, []);

interface Harness {
  keel: FakeKeel;
  provider: GateProvider;
  logged: Array<{ event: string; fields: Record<string, unknown> }>;
  view: () => GateView;
}

function harness(t: test.TestContext, overrides: Partial<GateProviderDeps> = {}): Harness {
  const keel = new FakeKeel();
  t.after(() => keel.remove());
  const logged: Harness['logged'] = [];
  const provider = new GateProvider({
    runKeel: execKeel,
    keelPath: keel.path,
    env: SPAWN_ENV,
    logsDir: path.join(os.tmpdir(), 'binnacle-no-keel-logs-here'),
    worktrees: () => [WORKTREE],
    sessionIdsIn: () => [SESSION_MINE],
    readLogTail: (file) => readLogTail(file),
    now: () => new Date('2026-12-07T10:43:00Z'),
    log: (event, fields = {}) => logged.push({ event, fields }),
    notifyChanged: () => {},
    ...overrides,
  });
  return { keel, provider, logged, view: () => provider.snapshot().gates[0]! };
}

test('exit 0 on an ungated repo reads ungated and never runs show', async (t) => {
  const { keel, provider, view } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ gated: false, repo: null, risk: null }) });
  await provider.refreshAll('test');
  assert.equal(gateBadge(view()), 'ungated');
  assert.deepEqual(view().show, { kind: 'not_read' });
  assert.deepEqual(keel.calls(), [`evidence check --repo ${WORKTREE.path}`]);
  assert.equal(view().checkedAt, '2026-12-07T10:43:00.000Z');
});

test('exit 1 keeps the reasons from check and reads not ready', async (t) => {
  const { keel, provider, view } = harness(t);
  const reasons = [{ rule_id: 'K3', text: 'no tests evidence covers this exact content: run `keel test -- <test command>`' }];
  keel.replyToCheck({ exit: 1, stdout: checkJson({ ok: false, reasons }) });
  keel.replyToShow({ exit: 0, stdout: showJson([], { tests: [] }) });
  await provider.refreshAll('test');
  assert.equal(gateBadge(view()), 'not ready');
  assert.deepEqual(view().check, { kind: 'read', ok: false, gated: true, risk: 'standard', rootRunId: null, reasons: [{ ruleId: 'K3', text: reasons[0]!.text }] });
  assert.deepEqual(view().show, { kind: 'read', repo: 'owner/web-app', chain: null, testsRecorded: false });
});

test('exit 2, garbage output and an exit that disagrees with ok all read unknown', async (t) => {
  const cases = [
    { exit: 2, stdout: '', stderr: 'keel: /repos/web-app-feat is not in a git repository\nusage:\n' },
    { exit: 0, stdout: 'ready\n' },
    { exit: 0, stdout: '{"gated":true,"ok":true,"reasons":"none","risk":null,"root_run_id":null}' },
    { exit: 1, stdout: checkJson({ ok: true }) },
    { exit: 70, stdout: checkJson({}) },
  ];
  for (const reply of cases) {
    const { keel, provider, view } = harness(t);
    keel.replyToCheck(reply);
    await provider.refreshAll('test');
    assert.equal(view().check?.kind, 'unknown', JSON.stringify(reply));
    assert.equal(gateBadge(view()), 'unknown');
    assert.deepEqual(provider.snapshot().queue, []);
  }
  const { keel, provider, view } = harness(t);
  keel.replyToCheck(cases[0]!);
  await provider.refreshAll('test');
  assert.deepEqual(view().check, { kind: 'unknown', detail: 'exit 2: keel: /repos/web-app-feat is not in a git repository' });
});

test('a PASS, unapproved chain joined by root_run_id needs approval and enters the queue', async (t) => {
  const { keel, provider, view } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({})]) }, ROOT);
  await provider.refreshAll('test');
  assert.equal(gateBadge(view()), 'needs approval');
  assert.deepEqual(provider.snapshot().queue, [{ chainId: ROOT, repo: 'owner/web-app', worktreeIds: ['w1'] }]);
  assert.deepEqual(keel.calls(), [`evidence check --repo ${WORKTREE.path}`, `evidence show --repo ${WORKTREE.path} --root ${ROOT}`]);
  const show = view().show;
  assert.equal(show.kind === 'read' ? show.testsRecorded : null, true);
});

test('an approved chain is approval recorded and leaves the queue', async (t) => {
  const { keel, provider, view } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({ approved: true })]) }, ROOT);
  await provider.refreshAll('test');
  assert.equal(gateBadge(view()), 'approval recorded');
  assert.deepEqual(provider.snapshot().queue, []);
});

test('a NEEDS_FIXES head is never queued', async (t) => {
  const { keel, provider, view } = harness(t);
  keel.replyToCheck({ exit: 1, stdout: checkJson({ ok: false, root_run_id: ROOT, reasons: [{ rule_id: 'K1', text: 'needs a delta review' }] }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({ verdict: 'NEEDS_FIXES' })]) }, ROOT);
  await provider.refreshAll('test');
  assert.equal(gateBadge(view()), 'NEEDS_FIXES');
  assert.deepEqual(provider.snapshot().queue, []);
});

test('show.auto_merge never makes a chain auto-merge PASS*', async (t) => {
  const { keel, provider, view } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({ auto_merge: true })]) }, ROOT);
  await provider.refreshAll('test');
  assert.notEqual(gateBadge(view()), 'auto-merge PASS*');
  assert.equal(provider.snapshot().queue.length, 1);
});

test('an unknown chain field shape is unknown and is never approved or queued', async (t) => {
  for (const odd of [{ approved: 'yes' }, { approved: 1 }, { verdict: 'pass' }, { head_evidence_id: 'review\nforged' }]) {
    const { keel, provider, view } = harness(t);
    keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
    keel.replyToShow({ exit: 0, stdout: showJson([chainJson(odd)]) }, ROOT);
    await provider.refreshAll('test');
    assert.equal(view().show.kind, 'unknown', JSON.stringify(odd));
    assert.equal(gateBadge(view()), 'unknown');
    assert.deepEqual(provider.snapshot().queue, []);
    const show = view().show;
    assert.deepEqual(provider.snapshot().showUnread, [{ worktreeId: 'w1', rootRunId: ROOT, detail: show.kind === 'unknown' ? show.detail : '' }]);
  }
});

test('an invalid chain id is dropped and logged, from check and from show', async (t) => {
  const fromCheck = harness(t);
  fromCheck.keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: 'rv; rm -rf ~' }) });
  fromCheck.keel.replyToShow({ exit: 0, stdout: showJson([]) });
  await fromCheck.provider.refreshAll('test');
  assert.deepEqual(fromCheck.provider.snapshot().queue, []);
  assert.deepEqual(fromCheck.keel.calls()[1], `evidence show --repo ${WORKTREE.path}`);
  assert.deepEqual(fromCheck.logged.find((line) => line.event === 'gate.chain_ids_dropped')?.fields, {
    source: 'check',
    worktree: WORKTREE.path,
    ids: ['rv; rm -rf ~'],
  });

  const fromShow = harness(t);
  const shortId = 'rv-1';
  fromShow.keel.replyToCheck({ exit: 0, stdout: checkJson({}) });
  fromShow.keel.replyToShow({ exit: 0, stdout: showJson([chainJson({ root_run_id: shortId })]) });
  await fromShow.provider.refreshAll('test');
  assert.equal(fromShow.view().show.kind, 'read');
  assert.deepEqual(fromShow.logged.find((line) => line.event === 'gate.chain_ids_dropped')?.fields.ids, [shortId]);
});

test('keel runs with only the allowlisted environment and the git settings binnacle adds for it', async (t) => {
  const { keel, provider } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ gated: false }) });
  process.env.NODE_OPTIONS_PROBE = 'leak';
  t.after(() => delete process.env.NODE_OPTIONS_PROBE);
  await provider.refreshAll('test');
  const addedByNodeUnderCoverage = process.env.NODE_V8_COVERAGE === undefined ? [] : ['NODE_V8_COVERAGE'];
  const allowed = new Set<string>([...ALLOWED_ENV_NAMES, ...Object.keys(KEEL_GIT_ENV), 'PWD', 'SHLVL', '_', ...addedByNodeUnderCoverage]);
  assert.deepEqual(keel.envNames().filter((name) => !allowed.has(name)), []);
  for (const name of Object.keys(KEEL_GIT_ENV)) assert.ok(keel.envNames().includes(name), name);
});

test('denies come from the fires log, only for this worktree sessions, newest first; score is unverified data', async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'binnacle-keel-data-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  mkdirSync(path.join(data, 'logs'));
  const fire = (ts: string, session: string, outcome = 'deny') =>
    JSON.stringify({ ts, rule_id: 'F-force-push', hook: 'git-guard', outcome, session, detail: 'git push --force' });
  writeFileSync(
    path.join(data, 'logs', 'keel-fires.jsonl'),
    [fire('2026-12-07T10:40:00Z', SESSION_MINE), '{broken', fire('2026-12-07T10:41:00Z', SESSION_OTHER), fire('2026-12-07T10:41:30Z', SESSION_MINE, 'pass'), fire('2026-12-07T10:42:00Z', SESSION_MINE)].join('\n') + '\n',
  );
  writeFileSync(
    path.join(data, 'logs', 'keel-review-scores.jsonl'),
    `${JSON.stringify({ evidence_id: 'review-20261207T103906Z-04bdb856', score: 91 })}\n`,
  );
  const logsDir = path.join(data, 'logs');
  const { keel, provider, view } = harness(t, { logsDir });
  keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({})]) }, ROOT);
  await provider.refreshAll('test');
  assert.deepEqual(view().denies, {
    kind: 'read',
    rows: [
      { at: '2026-12-07T10:42:00Z', ruleId: 'F-force-push', hook: 'git-guard', sessionId: SESSION_MINE },
      { at: '2026-12-07T10:40:00Z', ruleId: 'F-force-push', hook: 'git-guard', sessionId: SESSION_MINE },
    ],
  });
  assert.equal(view().score, 91);
});

test('the keel logs directory is the spawn env KEEL_DATA_DIR, already expanded and absolute, plus logs', () => {
  const host = { home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' };
  assert.equal(keelLogsDir(buildSpawnEnv(host, { KEEL_DATA_DIR: '~/kd' }, [])), '/Users/owner/kd/logs');
  assert.equal(keelLogsDir(buildSpawnEnv(host, { KEEL_DATA_DIR: 'relative' }, [])), '/Users/owner/.claude/logs');
});

test('a missing keel reads unknown without running anything', async (t) => {
  const { keel, provider, view } = harness(t, { keelPath: null });
  await provider.refreshAll('test');
  assert.deepEqual(view().check, { kind: 'unknown', detail: 'keel not found' });
  assert.deepEqual(keel.calls(), []);
});

test('confirming a queued chain re-reads show --root across the open repos', async (t) => {
  const { keel, provider } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({})]) }, ROOT);
  await provider.refreshAll('test');
  const confirmed = await provider.confirmChain(ROOT);
  assert.deepEqual(confirmed, {
    ok: true,
    chainId: ROOT,
    heads: [{ id: ROOT, repo: 'owner/web-app', verdict: 'PASS', headEvidenceId: 'review-20261207T103906Z-04bdb856', approved: false }],
    unread: [],
  });
  assert.equal(keel.calls().at(-1), `evidence show --repo ${WORKTREE.projectRoot} --root ${ROOT}`);
});

test('an unread repo reaches the approval dialog as its root and exit code or failure kind, never keel output', async (t) => {
  const other = { id: 'w2', path: '/repos/other', projectRoot: '/repos/other' };
  const timedOut = { id: 'w3', path: '/repos/slow', projectRoot: '/repos/slow' };
  const spawnFailed = { id: 'w4', path: '/repos/gone', projectRoot: '/repos/gone' };
  const runKeel: KeelRunner = async (keelPath, args, env, signal) => {
    if (args.includes(other.path)) return { exitCode: 2, stdout: 'STDOUT-TEXT\n', stderr: 'keel: STDERR-TEXT\n' };
    if (args.includes(timedOut.path)) return { exitCode: null, stdout: 'PARTIAL-TEXT', stderr: '', failure: 'keel call timed out' };
    if (args.includes(spawnFailed.path)) return { exitCode: null, stdout: '', stderr: '', failure: 'spawn /opt/SPAWN-TEXT EACCES' };
    return execKeel(keelPath, args, env, signal);
  };
  const { keel, provider } = harness(t, { runKeel, worktrees: () => [WORKTREE, other, timedOut, spawnFailed] });
  keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({})]) }, ROOT);
  await provider.refreshAll('test');
  const confirmed = await provider.confirmChain(ROOT);
  assert.ok(confirmed.ok);
  const detail = ownerWindowText(approvalDialogText(confirmed).blocks);
  assert.deepEqual(
    detail.split('\n').filter((line) => line.startsWith('not read:')),
    ['not read: /repos/other (exit 2)', 'not read: /repos/slow (keel call timed out)', 'not read: /repos/gone (keel could not run)'],
  );
  for (const keelText of ['STDOUT-TEXT', 'STDERR-TEXT', 'PARTIAL-TEXT', 'SPAWN-TEXT']) assert.doesNotMatch(detail, new RegExp(keelText));
});

test('confirming refuses an invalid id, a chain outside the queue and a chain approved since the last read', async (t) => {
  const { keel, provider } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({})]) }, ROOT);
  await provider.refreshAll('test');
  const callsBefore = keel.calls().length;
  assert.deepEqual(await provider.confirmChain('bad id!'), { ok: false, error: 'Invalid chain id' });
  assert.deepEqual(await provider.confirmChain('rv-20990101T000000Z-000000'), { ok: false, error: 'This chain is not in the approval queue' });
  assert.equal(keel.calls().length, callsBefore);

  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({ approved: true })]) }, ROOT);
  assert.deepEqual(await provider.confirmChain(ROOT), { ok: false, error: `Chain ${ROOT} is no longer PASS and unapproved` });
  keel.replyToShow({ exit: 2, stdout: '', stderr: 'keel: no origin\n' }, ROOT);
  assert.deepEqual(await provider.confirmChain(ROOT), { ok: false, error: `keel evidence show no longer lists chain ${ROOT} in owner/web-app` });
});

test('a round already running skips the next tick instead of overlapping', async (t) => {
  const { keel, provider, logged } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ gated: false }) });
  await Promise.all([provider.refreshAll('first'), provider.refreshAll('second')]);
  assert.equal(keel.calls().length, 1);
  assert.deepEqual(logged.filter((line) => line.event === 'gate.round_skipped').map((line) => line.fields), [{ reason: 'second' }]);
});

function heldKeel() {
  const checked: string[] = [];
  const answers = new Map<string, string>();
  const held = new Map<string, () => void>();
  const runKeel: KeelRunner = async (_keelPath, args) => {
    const worktreePath = args.at(-1)!;
    checked.push(worktreePath);
    const text = answers.get(worktreePath) ?? 'before';
    if (checked.length === 1) await new Promise<void>((resolve) => held.set(worktreePath, resolve));
    return { exitCode: 1, stdout: checkJson({ gated: false, ok: false, reasons: [{ rule_id: 'K3', text }] }), stderr: '' };
  };
  return { runKeel, checked, answers, release: (worktreePath: string) => held.get(worktreePath)!() };
}

function reasonIn(provider: GateProvider, worktreeId: string): string | undefined {
  const check = provider.snapshot().gates.find((gate) => gate.worktreeId === worktreeId)?.check;
  return check?.kind === 'read' ? check.reasons[0]?.text : undefined;
}

async function until(holds: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (holds()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`never: ${what}`);
}

test('a refresh that meets a check of its own worktree still running is followed by one more read', async (t) => {
  const keel = heldKeel();
  const { provider, logged } = harness(t, { runKeel: keel.runKeel });
  const round = provider.refreshAll('poll');
  await until(() => keel.checked.length === 1, 'the check of w1 started');
  keel.answers.set(WORKTREE.path, 'after');
  await provider.refresh('w1', 'turn_end');
  await provider.refresh('w1', 'focus');
  keel.release(WORKTREE.path);
  await round;
  await until(() => reasonIn(provider, 'w1') === 'after', 'w1 shows the answer given after the turn ended');
  assert.deepEqual(keel.checked, [WORKTREE.path, WORKTREE.path]);
  assert.equal(provider.snapshot().gates[0]!.checking, false);
  assert.deepEqual(logged.filter((line) => line.event === 'gate.read').map((line) => line.fields.reason), ['poll', 'focus']);
});

test('a round and a refresh each show checking while keel runs and tell the window at the start and at the end', async (t) => {
  for (const read of [(provider: GateProvider) => provider.refreshAll('poll'), (provider: GateProvider) => provider.refresh('w1', 'focus')]) {
    const keel = heldKeel();
    const told: boolean[] = [];
    const { provider } = harness(t, { runKeel: keel.runKeel, notifyChanged: () => told.push(provider.snapshot().gates[0]!.checking) });
    const reading = read(provider);
    await until(() => keel.checked.length === 1, 'the check of w1 started');
    assert.deepEqual(told, [true]);
    keel.release(WORKTREE.path);
    await reading;
    assert.deepEqual(told, [true, false]);
  }
});

test('a refresh of a worktree the round has not reached reads it at once, and the round does not put older log lines back', async (t) => {
  const other = { id: 'w2', path: '/repos/web-app-fix', projectRoot: '/repos/web-app' };
  const keel = heldKeel();
  let fires: string[] = [];
  const { provider } = harness(t, { runKeel: keel.runKeel, worktrees: () => [WORKTREE, other], readLogTail: async () => ({ kind: 'read', lines: fires }) });
  const round = provider.refreshAll('poll');
  await until(() => keel.checked.length === 1, 'the check of w1 started');
  fires = [JSON.stringify({ ts: '2026-12-07T10:42:00Z', rule_id: 'F-force-push', hook: 'git-guard', outcome: 'deny', session: SESSION_MINE })];
  keel.answers.set(other.path, 'after');
  await Promise.race([provider.refresh('w2', 'focus'), new Promise((resolve) => setTimeout(resolve, 500))]);
  assert.equal(reasonIn(provider, 'w2'), 'after');
  assert.equal(reasonIn(provider, 'w1'), undefined);
  keel.release(WORKTREE.path);
  await round;
  assert.equal(reasonIn(provider, 'w1'), 'before');
  const denies = provider.snapshot().gates[1]!.denies;
  assert.equal(denies.kind === 'read' ? denies.rows.length : null, 1);
  assert.deepEqual(provider.snapshot().gates.map((gate) => gate.checking), [false, false]);
});

test('a round leaves a worktree whose own check is already running to that check', async (t) => {
  const keel = heldKeel();
  const { provider } = harness(t, { runKeel: keel.runKeel });
  const refreshed = provider.refresh('w1', 'focus');
  await until(() => keel.checked.length === 1, 'the check of w1 started');
  await provider.refreshAll('poll');
  assert.deepEqual(keel.checked, [WORKTREE.path]);
  keel.release(WORKTREE.path);
  await refreshed;
  assert.equal(provider.snapshot().gates[0]!.checking, false);
});

test('a read asked for during a check is dropped once the provider stops', async (t) => {
  const keel = heldKeel();
  const { provider, view } = harness(t, { runKeel: keel.runKeel });
  const round = provider.refreshAll('poll');
  await until(() => keel.checked.length === 1, 'the check of w1 started');
  await provider.refresh('w1', 'turn_end');
  provider.stop();
  keel.release(WORKTREE.path);
  await round;
  assert.deepEqual([keel.checked, view().checking], [[WORKTREE.path], false]);
});

test('stop aborts a keel call that is still running and the reading names the abort', async (t) => {
  const { keel, provider, view } = harness(t);
  keel.replyToCheck({ exit: 0, stdout: checkJson({ gated: false }) }).holdCheckOpen(30);
  const round = provider.refreshAll('test');
  while (keel.heldPid('check') === null) await new Promise((resolve) => setTimeout(resolve, 10));
  const stoppedAt = Date.now();
  provider.stop();
  await round;
  assert.deepEqual(view().check, { kind: 'unknown', detail: 'keel call aborted' });
  assert.ok(Date.now() - stoppedAt < 5000);
  const held = keel.heldPid('check')!;
  assert.equal(await processGoneWithin(held, LEFTOVER_GRACE_MS), true, `the held keel sleep ${held} is still running ${LEFTOVER_GRACE_MS} ms after stop`);
});

test('every finished worktree read is handed to the viewRead listener with its show reading', async (t) => {
  const read: GateView[] = [];
  const { keel, provider } = harness(t, { viewRead: (view) => read.push(view) });
  keel.replyToCheck({ exit: 0, stdout: checkJson({ root_run_id: ROOT }) });
  keel.replyToShow({ exit: 0, stdout: showJson([chainJson({ verdict: 'NEEDS_FIXES' })]) });
  await provider.refreshAll('test');
  assert.equal(read.length, 1);
  assert.equal(read[0]!.worktreeId, 'w1');
  assert.equal(read[0]!.show.kind === 'read' ? read[0]!.show.chain?.verdict : null, 'NEEDS_FIXES');
});

const LEFTOVER_GRACE_MS = 2000;

async function processGoneWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return true;
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

test('a view carries the registry changes of its own repo, and the registry is looked at once per round', async (t) => {
  const change = { origin: 'acme/web-app', seenAt: '2026-12-07T10:42:00.000Z', kind: 'changed' as const, fields: [{ name: 'gate', previous: 'code', current: 'off' }] };
  const seen: string[] = [];
  const asked: string[] = [];
  const other = { id: 'w2', path: '/repos/web-app-fix', projectRoot: '/repos/web-app' };
  const { keel, provider } = harness(t, {
    worktrees: () => [WORKTREE, other],
    originKey: async (worktreePath) => {
      asked.push(worktreePath);
      return 'acme/web-app';
    },
    registry: {
      see: () => seen.push('see'),
      changesFor: (origin) => (origin === 'acme/web-app' ? [change] : []),
    },
  });
  keel.replyToCheck({ exit: 0, stdout: checkJson({ gated: false, repo: null, risk: null }) });
  await provider.refreshAll('test');
  assert.deepEqual(provider.snapshot().gates.map((view) => view.registryChanges), [[change], [change]]);
  assert.deepEqual(seen, ['see']);
  assert.deepEqual(asked, ['/repos/web-app']);
});

test('a worktree whose origin cannot be read, or a provider with no registry watch, lists no registry change', async (t) => {
  const withoutOrigin = harness(t, { originKey: async () => null, registry: { see: () => {}, changesFor: () => [{ origin: 'x/y', seenAt: '', kind: 'removed', fields: [] }] } });
  withoutOrigin.keel.replyToCheck({ exit: 0, stdout: checkJson({ gated: false, repo: null, risk: null }) });
  await withoutOrigin.provider.refreshAll('test');
  assert.deepEqual(withoutOrigin.view().registryChanges, []);

  const stray = [{ origin: 'acme/web-app', seenAt: '', kind: 'removed' as const, fields: [] }];
  for (const half of [{ registry: { see: () => {}, changesFor: () => stray } }, { originKey: async () => 'acme/web-app' }]) {
    const halfWired = harness(t, half);
    halfWired.keel.replyToCheck({ exit: 0, stdout: checkJson({ gated: false, repo: null, risk: null }) });
    await halfWired.provider.refreshAll('test');
    assert.deepEqual(halfWired.view().registryChanges, []);
  }

  const plain = harness(t);
  assert.deepEqual(plain.view().registryChanges, []);
  plain.keel.replyToCheck({ exit: 0, stdout: checkJson({ gated: false, repo: null, risk: null }) });
  await plain.provider.refreshAll('test');
  assert.deepEqual(plain.view().registryChanges, []);
});
