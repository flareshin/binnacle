import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildApprovalQueue,
  canCreateSession,
  cardHasUserActions,
  classifyTrustTier,
  GATE_BADGE_CODES,
  hasChangedDataDir,
  refusalText,
  memoryStatusLevel,
  resolveGateBadge,
  sessionTabMark,
  worktreeActivityMark,
} from '../src/renderer/state/viewModel.ts';
import { GATE_BADGES, type GateStatus, type ReviewChain } from '../src/shared/types.ts';

function chain(overrides: Partial<ReviewChain> = {}): ReviewChain {
  return { id: 'r-11c0a9f2', repo: 'web-app', headVerdict: 'PASS', links: 2, approved: false, ...overrides };
}

function gate(overrides: Partial<GateStatus> = {}): GateStatus {
  return {
    check: { kind: 'not_ready', reasons: ['approval missing'] },
    gated: true,
    chain: null,
    autoMergeRepo: false,
    registryChanged: false,
    ...overrides,
  };
}

test('the badge list is exactly the SCREENS list in its order', () => {
  assert.deepEqual(GATE_BADGES, [
    'unknown',
    'ungated',
    'NEEDS_FIXES',
    'needs approval',
    'signed approved',
    'auto-merge PASS*',
    'push-ready*',
    'not ready',
  ]);
  assert.deepEqual(Object.keys(GATE_BADGE_CODES), [...GATE_BADGES]);
});

test('a failed check is unknown even when every other field would show a stronger badge', () => {
  const badge = resolveGateBadge(
    gate({ check: { kind: 'unknown', detail: 'exit 2' }, gated: false, chain: chain({ approved: true }) }),
  );
  assert.equal(badge, 'unknown');
});

test('an unregistered repo is ungated even with a passing chain', () => {
  assert.equal(resolveGateBadge(gate({ gated: false, check: { kind: 'ready' }, chain: chain() })), 'ungated');
});

test('NEEDS_FIXES wins over readiness', () => {
  assert.equal(resolveGateBadge(gate({ check: { kind: 'ready' }, chain: chain({ headVerdict: 'NEEDS_FIXES' }) })), 'NEEDS_FIXES');
});

test('a passed, unapproved chain needs approval and is the only one queued', () => {
  const pending = gate({ chain: chain({ id: 'r-pending1' }) });
  const approved = gate({ check: { kind: 'ready' }, chain: chain({ id: 'r-approved', approved: true }) });
  const fixes = gate({ chain: chain({ id: 'r-fixes00', headVerdict: 'NEEDS_FIXES' }) });
  assert.equal(resolveGateBadge(pending), 'needs approval');
  assert.equal(resolveGateBadge(approved), 'signed approved');
  assert.deepEqual(
    buildApprovalQueue([pending, approved, fixes]).map((queued) => queued.id),
    ['r-pending1'],
  );
});

test('an auto_merge repo passes without the queue only while its registry row is unchanged', () => {
  const trusted = gate({ autoMergeRepo: true, chain: chain({ id: 'r-auto0001' }) });
  const edited = gate({ autoMergeRepo: true, registryChanged: true, chain: chain({ id: 'r-auto0002' }) });
  assert.equal(resolveGateBadge(trusted), 'auto-merge PASS*');
  assert.equal(resolveGateBadge(edited), 'needs approval');
  assert.deepEqual(
    buildApprovalQueue([trusted, edited]).map((queued) => queued.id),
    ['r-auto0002'],
  );
});

test('a ready check without a chain is push-ready*, otherwise not ready', () => {
  assert.equal(resolveGateBadge(gate({ check: { kind: 'ready' } })), 'push-ready*');
  assert.equal(resolveGateBadge(gate()), 'not ready');
});

test('waiting for input and needs approval never share a word', () => {
  const waiting = worktreeActivityMark([{ phase: 'waiting', estimated: true }]).label;
  const approvalWords = 'needs approval'.split(' ');
  assert.equal(waiting, 'waiting for your input');
  assert.equal(
    approvalWords.some((word) => waiting.split(' ').includes(word)),
    false,
  );
});

test('the worktree activity mark follows ● before ▲ before ◌', () => {
  const waiting = { phase: 'waiting', estimated: true } as const;
  const failed = { phase: 'error', message: 'spawn failed' } as const;
  const working = { phase: 'working' } as const;
  assert.equal(worktreeActivityMark([working, failed, waiting]).mark, '●');
  assert.equal(worktreeActivityMark([working, failed]).mark, '▲');
  assert.equal(worktreeActivityMark([{ phase: 'starting' }]).mark, '◌');
  assert.equal(worktreeActivityMark([{ phase: 'ended', exitCode: 0 }]).mark, '');
});

test('each failure has its own word under one ▲ shape', () => {
  const finding = { kind: 'forbidden_env', file: '/wt/.claude/settings.local.json', variable: 'NODE_OPTIONS' } as const;
  assert.deepEqual(sessionTabMark({ phase: 'error', message: 'x' }), { mark: '▲', label: 'error' });
  assert.deepEqual(sessionTabMark({ phase: 'refused', refusal: { kind: 'settings', finding } }), { mark: '▲', label: 'refused at start' });
  assert.deepEqual(sessionTabMark({ phase: 'stopped', finding }), { mark: '▲', label: 'stopped by settings watcher' });
});

test('refused and stopped sessions mark the worktree ▲ unless one waits', () => {
  const finding = { kind: 'forbidden_env', file: '/f', variable: 'PATH' } as const;
  const stopped = { phase: 'stopped', finding } as const;
  const refused = { phase: 'refused', refusal: { kind: 'dev_build', gate: 'gated', detail: 'x' } } as const;
  assert.equal(worktreeActivityMark([{ phase: 'working' }, stopped]).mark, '▲');
  assert.equal(worktreeActivityMark([refused]).mark, '▲');
  assert.equal(worktreeActivityMark([refused, { phase: 'waiting', estimated: true }]).mark, '●');
});

test('refusal text names the file and variable, or the dev build rule', () => {
  const settings = refusalText({ kind: 'settings', finding: { kind: 'forbidden_env', file: '/wt/.claude/settings.local.json', variable: 'NODE_OPTIONS' } });
  assert.equal(settings.detail, 'NODE_OPTIONS in /wt/.claude/settings.local.json');
  const dev = refusalText({ kind: 'dev_build', gate: 'unknown', detail: 'exit 2: usage' });
  assert.equal(dev.title, 'Dev build cannot host sessions on gated repos. Use the packaged build.');
  assert.match(dev.detail, /unknown \(exit 2: usage\)/);
});

test('the tab mark labels the waiting state as estimated and the ended state with its exit code', () => {
  assert.equal(sessionTabMark({ phase: 'waiting', estimated: true }).label, 'waiting for input (estimated)');
  assert.deepEqual(sessionTabMark({ phase: 'ended', exitCode: 3 }), { mark: '■', label: 'ended (exit 3)' });
  assert.deepEqual(sessionTabMark({ phase: 'starting' }), { mark: '', label: 'starting…' });
});

test('canCreateSession refuses at the cap and refuses gated repos in a dev build', () => {
  assert.deepEqual(canCreateSession(8, 8, false, false), { allowed: false, reason: '8/8 running' });
  assert.equal(canCreateSession(0, 8, true, true).allowed, false);
  assert.deepEqual(canCreateSession(7, 8, false, true), { allowed: true });
});

test('only permission and question cards carry user actions', () => {
  assert.equal(cardHasUserActions('blocked'), false);
  assert.equal(cardHasUserActions('message'), false);
  assert.equal(cardHasUserActions('permission'), true);
  assert.equal(cardHasUserActions('question'), true);
});

test('trust tiers, data dir changes and the memory warning follow their thresholds', () => {
  assert.equal(classifyTrustTier('approval'), 'signed');
  assert.equal(classifyTrustTier('verdict'), 'keel_judgment');
  assert.equal(classifyTrustTier('count'), 'unverified');

  assert.equal(hasChangedDataDir([{ name: 'KEEL_DATA_DIR', current: null }]), false);
  assert.equal(hasChangedDataDir([{ name: 'KEEL_DATA_DIR', current: null, previous: null }]), false);
  assert.equal(hasChangedDataDir([{ name: 'KEEL_DATA_DIR', current: '/a', previous: null }]), true);

  assert.equal(memoryStatusLevel({ totalMb: 1399, warningThresholdMb: 1400 }), 'normal');
  assert.equal(memoryStatusLevel({ totalMb: 1400, warningThresholdMb: 1400 }), 'warning');
});
