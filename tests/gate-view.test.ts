import assert from 'node:assert/strict';
import test from 'node:test';
import { approvalQueue, gateBadge, isChainId, type ChainReading, type CheckReading, type GateView } from '../src/shared/gate.ts';

const READY: CheckReading = { kind: 'read', ok: true, gated: true, risk: 'standard', rootRunId: 'r-11c0a9f2', reasons: [] };
const NOT_READY: CheckReading = { ...READY, ok: false, reasons: [{ ruleId: 'K1', text: 'no approval bound to chain head' }] };

function chain(overrides: Partial<ChainReading> = {}): ChainReading {
  return { id: 'r-11c0a9f2', repo: 'owner/web-app', verdict: 'PASS', headEvidenceId: 'review-1', approved: false, ...overrides };
}

function view(check: CheckReading | null, chainReading: ChainReading | null = null, worktreeId = 'w1'): GateView {
  return {
    worktreeId,
    git: null,
    checking: false,
    checkedAt: null,
    check,
    show: { kind: 'read', repo: 'owner/web-app', chain: chainReading, testsRecorded: true },
    score: null,
    denies: { kind: 'read', rows: [] },
    registryChanges: [],
  };
}

test('a worktree never read has no badge yet', () => {
  assert.equal(gateBadge(view(null)), null);
});

test('unknown check wins over every other field, then ungated', () => {
  assert.equal(gateBadge(view({ kind: 'unknown', detail: 'exit 2' }, chain({ approved: true }))), 'unknown');
  assert.equal(gateBadge(view({ ...READY, gated: false }, chain())), 'ungated');
});

test('the badge follows the SCREENS order for gated repos', () => {
  assert.equal(gateBadge(view(READY, chain({ verdict: 'NEEDS_FIXES' }))), 'NEEDS_FIXES');
  assert.equal(gateBadge(view(NOT_READY, chain())), 'needs approval');
  assert.equal(gateBadge(view(READY, chain({ approved: true }))), 'approval recorded');
  assert.equal(gateBadge(view(READY)), 'push-ready*');
  assert.equal(gateBadge(view(NOT_READY)), 'not ready');
});

test('auto-merge PASS* is never produced while binnacle does not read the registry', () => {
  const badges = [READY, NOT_READY].flatMap((check) =>
    [chain(), chain({ approved: true }), chain({ verdict: 'NEEDS_FIXES' }), null].map((candidate) => gateBadge(view(check, candidate))),
  );
  assert.equal(badges.includes('auto-merge PASS*'), false);
});

test('the queue holds PASS, unapproved chains of gated worktrees, once per chain', () => {
  const queue = approvalQueue([
    view(NOT_READY, chain(), 'w1'),
    view(NOT_READY, chain(), 'w2'),
    view(READY, chain({ id: 'r-approved1', approved: true }), 'w3'),
    view(READY, chain({ id: 'r-fixes0001', verdict: 'NEEDS_FIXES' }), 'w4'),
    view({ ...READY, gated: false }, chain({ id: 'r-ungated01' }), 'w5'),
    { ...view(READY, null, 'w6'), show: { kind: 'unknown', detail: 'show failed' } },
  ]);
  assert.deepEqual(queue, [{ chainId: 'r-11c0a9f2', repo: 'owner/web-app', worktreeIds: ['w1', 'w2'] }]);
});

test('chain ids follow ^[A-Za-z0-9._-]{8,64}$', () => {
  assert.equal(isChainId('rv-20261207T101712Z-f58ac8'), true);
  assert.equal(isChainId('a'.repeat(64)), true);
  assert.equal(isChainId('a'.repeat(65)), false);
  assert.equal(isChainId('short'), false);
  assert.equal(isChainId('rv-1234 ; ls'), false);
  assert.equal(isChainId('rv-12345\n'), false);
  assert.equal(isChainId(12345678), false);
});
