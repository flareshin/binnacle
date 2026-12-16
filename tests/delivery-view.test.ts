import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentRun, PlanStep } from '../src/shared/delivery.ts';
import type { ChainReading, GateView } from '../src/shared/gate.ts';
import type { SessionState, SessionView } from '../src/shared/ipc.ts';
import { agentCostume, agentDetail, agentSummary, deliveryStages, elapsed, modelFamily, modelLabel, needsYou, newestLiveFirst, planSummary, stageWord, tokenCount, withFetchedDelivery, withPushedDelivery } from '../src/renderer/state/deliveryView.ts';

function gate(overrides: { ok?: boolean; chain?: ChainReading | null; testsRecorded?: boolean; checking?: boolean } = {}): GateView {
  return {
    worktreeId: 'w1',
    checking: overrides.checking ?? false,
    checkedAt: '2026-12-07T10:00:00.000Z',
    check: { kind: 'read', ok: overrides.ok ?? false, gated: true, risk: 'standard', rootRunId: null, reasons: [] },
    show: { kind: 'read', repo: 'owner/app', chain: overrides.chain ?? null, testsRecorded: overrides.testsRecorded ?? false },
    git: null,
    score: null,
    denies: { kind: 'read', rows: [] },
    registryChanges: [],
  };
}

function chain(verdict: ChainReading['verdict'], approved: boolean): ChainReading {
  return { id: 'rv-20261207-aaaa', repo: 'owner/app', verdict, headEvidenceId: 'review-1', approved };
}

function stageRows(view: GateView): string[] {
  const strip = deliveryStages(view);
  assert.equal(strip.kind, 'stages');
  return strip.kind === 'stages' ? strip.stages.map((stage) => `${stageWord(stage)} ${stage.name}: ${stage.detail}`) : [];
}

test('with no evidence every stage is to do and Tests is the next one', () => {
  assert.deepEqual(stageRows(gate()), ['next Tests: none recorded', 'to do Review: no review', 'to do Approval: not approved', 'to do Push check: not ready']);
});

test('a passed review that the owner has not approved makes Approval the next stage and says it waits for the owner', () => {
  assert.deepEqual(stageRows(gate({ testsRecorded: true, chain: chain('PASS', false) })), [
    'done Tests: recorded',
    'done Review: PASS',
    'next Approval: waits for you',
    'to do Push check: not ready',
  ]);
});

test('a NEEDS_FIXES review is the current stage and reads failed, never next', () => {
  const strip = deliveryStages(gate({ testsRecorded: true, chain: chain('NEEDS_FIXES', false) }));
  assert.ok(strip.kind === 'stages');
  const review = strip.stages[1]!;
  assert.deepEqual([review.status, review.isCurrent, stageWord(review), review.detail], ['failed', true, 'failed', 'NEEDS_FIXES']);
  assert.equal(strip.stages[2]!.detail, 'not approved');
});

test('when every stage is done no stage is current', () => {
  const strip = deliveryStages(gate({ ok: true, testsRecorded: true, chain: chain('PASS', true) }));
  assert.ok(strip.kind === 'stages');
  assert.deepEqual(strip.stages.map((stage) => [stage.status, stage.isCurrent]), Array(4).fill(['done', false]));
  assert.equal(strip.stages[2]!.detail, 'approval recorded');
  assert.deepEqual(
    strip.stages.map((stage) => stage.readinessOnly === true),
    [false, false, false, true],
  );
  assert.deepEqual([strip.stages[3]!.name, strip.stages[3]!.detail], ['Push check', 'push-ready']);
});

test('no stage is drawn while keel is being read, for an unreadable check, an unread show or an ungated repo', () => {
  assert.deepEqual(deliveryStages(null), { kind: 'checking' });
  assert.deepEqual(deliveryStages(gate({ checking: true })), { kind: 'checking' });
  assert.deepEqual(deliveryStages({ ...gate(), check: { kind: 'unknown', detail: 'keel exited 3' } }), { kind: 'unknown', detail: 'keel exited 3' });
  assert.deepEqual(deliveryStages({ ...gate(), show: { kind: 'not_read' } }), { kind: 'unknown', detail: 'keel evidence show is not read yet' });
  assert.deepEqual(deliveryStages({ ...gate(), check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] } }), { kind: 'ungated' });
});

function steps(...statuses: PlanStep['status'][]): PlanStep[] {
  return statuses.map((status, index) => ({ id: `s${index}`, text: `step ${index + 1}`, status }));
}

test('the plan summary counts completed steps and names the step in progress, else the first pending one', () => {
  assert.equal(planSummary([]), null);
  assert.equal(planSummary(steps('completed', 'pending', 'in_progress')), '1/3 · step 3');
  assert.equal(planSummary(steps('completed', 'pending', 'pending')), '1/3 · step 2');
  assert.equal(planSummary(steps('completed', 'completed')), '2/2');
});

function agent(taskId: string, status: AgentRun['status'], overrides: Partial<AgentRun> = {}): AgentRun {
  return { taskId, description: taskId, agentType: 'Explore', model: null, status, tokens: null, toolUses: null, durationMs: null, lastTool: null, ...overrides };
}

test('agents list live runs first, newest first within each group, and the summary counts the live ones', () => {
  const agents = [agent('old-ended', 'completed'), agent('old-live', 'running'), agent('new-ended', 'failed'), agent('new-live', 'paused')];
  assert.deepEqual(newestLiveFirst(agents).map((run) => run.taskId), ['new-live', 'old-live', 'new-ended', 'old-ended']);
  assert.equal(agentSummary(agents), '2 running of 4');
  assert.equal(agentSummary([]), null);
});

test('an agent row names its type, state and the usage it has, and the last tool only while it is live', () => {
  assert.equal(agentDetail(agent('a', 'running')), 'Explore · running');
  assert.equal(agentDetail(agent('a', 'running', { lastTool: 'Grep', toolUses: 12, tokens: 34_500, durationMs: 65_000 })), 'Explore · running · last Grep · 12 tool uses · 35k tokens · 1:05');
  assert.equal(agentDetail(agent('a', 'completed', { agentType: null, lastTool: 'Grep', toolUses: 3 })), 'ended · 3 tool uses');
});

test('a model id reads as its family and version, an unknown one is shown as it came, and the row names it after the type', () => {
  assert.deepEqual(
    ['claude-opus-5-5', 'claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022', 'us.anthropic.claude-fable-5-2-v1:0', 'gpt-x', null].map(modelLabel),
    ['opus 5.5', 'sonnet 4', 'haiku', 'fable 5.2', 'gpt-x', null],
  );
  assert.deepEqual(['claude-mythos-5-2', 'Claude-Opus-5', 'gpt-x', null].map(modelFamily), ['mythos', 'opus', null, null]);
  assert.equal(agentDetail(agent('a', 'running', { model: 'claude-haiku-5-5' })), 'Explore · haiku 5.5 · running');
});

test('the crab costume follows the agent type for Explore and Plan, else the model family, else the plain crab', () => {
  const costume = (agentType: string | null, model: string | null) => agentCostume({ agentType, model });
  assert.deepEqual(
    [costume('Explore', 'claude-opus-5-5'), costume('Plan', null), costume('general-purpose', 'claude-fable-5-2'), costume(null, 'claude-mythos-5-2'), costume(null, 'claude-opus-5-5'), costume('worker', 'claude-sonnet-5-5'), costume(null, 'claude-haiku-5-5'), costume('worker', null), costume('toString', 'gpt-x')],
    ['explore', 'heavy', 'fable', 'fable', 'careful', 'medium', 'light', 'other', 'other'],
  );
});

test('token counts and elapsed times are short', () => {
  assert.deepEqual([tokenCount(999), tokenCount(1000), tokenCount(123_456), tokenCount(1_250_000)], ['999', '1k', '123k', '1.3M']);
  assert.deepEqual([elapsed(0), elapsed(59_999), elapsed(65_000), elapsed(3_725_000)], ['0:00', '0:59', '1:05', '1:02:05']);
});

function session(id: string, state: SessionState): SessionView {
  return { id, worktreeId: 'w1', kind: 'chat', label: `Chat ${id}`, state };
}

test('Delivery keeps the Overview order, including approvals, without sessions from another worktree', () => {
  const waiting = session('2', { phase: 'waiting', estimated: false });
  const failed = session('3', { phase: 'error', message: 'x' });
  const queue = [
    { chainId: 'rv-here', repo: 'owner/app', worktreeIds: ['w1'] },
    { chainId: 'rv-elsewhere', repo: 'owner/api', worktreeIds: ['w2'] },
  ];
  assert.deepEqual(needsYou('w1', [
    { session: waiting, reason: 'decision' },
    { session: failed, reason: 'unseen' },
    { session: { ...waiting, worktreeId: 'w2' }, reason: 'unseen' },
  ], queue), [
    { kind: 'session', sessionId: '2', text: 'Chat 2 · needs your decision' },
    { kind: 'approval', chainId: 'rv-here', text: 'owner/app rv-here · approve in Terminal.app' },
    { kind: 'session', sessionId: '3', text: 'Chat 3 · error, unseen' },
  ]);
});

test('a pushed delivery replaces what is held, and a fetched one never replaces a delivery already held for that session', () => {
  const older = { plan: [{ id: 's1', text: 'older', status: 'pending' as const }], agents: [] };
  const newer = { plan: [{ id: 's1', text: 'newer', status: 'completed' as const }], agents: [] };
  assert.deepEqual(withPushedDelivery({ c1: older, c2: older }, 'c1', newer), { c1: newer, c2: older });
  assert.deepEqual(withFetchedDelivery({ c1: newer }, 'c1', older), { c1: newer });
  assert.deepEqual(withFetchedDelivery({ c2: older }, 'c1', newer), { c1: newer, c2: older });
});
