import { isLiveAgent, type AgentRun, type AgentStatus, type PlanStep, type PlanStepStatus, type SessionDelivery } from '../../shared/delivery.ts';
import { awaitsApproval, type GateView, type QueueEntry } from '../../shared/gate.ts';
import { needText, type SessionNeedingYou } from './attention.ts';

export type DeliveriesBySession = Readonly<Record<string, SessionDelivery>>;

export function withFetchedDelivery(deliveries: DeliveriesBySession, sessionId: string, fetched: SessionDelivery): DeliveriesBySession {
  return { [sessionId]: fetched, ...deliveries };
}

export function withPushedDelivery(deliveries: DeliveriesBySession, sessionId: string, pushed: SessionDelivery): DeliveriesBySession {
  return { ...deliveries, [sessionId]: pushed };
}

export const STAGE_NAMES = ['Tests', 'Review', 'Approval', 'Push check'] as const;
export type StageName = (typeof STAGE_NAMES)[number];
export type StageStatus = 'done' | 'failed' | 'todo';

export interface DeliveryStage {
  name: StageName;
  status: StageStatus;
  detail: string;
  readinessOnly?: boolean;
  isCurrent: boolean;
}

export type StageStrip =
  | { kind: 'checking' }
  | { kind: 'unknown'; detail: string }
  | { kind: 'ungated' }
  | { kind: 'stages'; stages: DeliveryStage[] };

export function deliveryStages(view: GateView | null): StageStrip {
  if (view === null || view.check === null || view.checking) return { kind: 'checking' };
  if (view.check.kind === 'unknown') return { kind: 'unknown', detail: view.check.detail };
  if (!view.check.gated) return { kind: 'ungated' };
  if (view.show.kind !== 'read') return { kind: 'unknown', detail: view.show.kind === 'unknown' ? view.show.detail : 'keel evidence show is not read yet' };
  const chain = view.show.chain;
  const read: Array<Omit<DeliveryStage, 'isCurrent'>> = [
    { name: 'Tests', status: view.show.testsRecorded ? 'done' : 'todo', detail: view.show.testsRecorded ? 'recorded' : 'none recorded' },
    { name: 'Review', status: chain === null ? 'todo' : chain.verdict === 'PASS' ? 'done' : 'failed', detail: chain?.verdict ?? 'no review' },
    { name: 'Approval', status: chain?.approved ? 'done' : 'todo', detail: chain?.approved ? 'approval recorded' : chain && awaitsApproval(chain) ? 'waits for you' : 'not approved' },
    { name: 'Push check', status: view.check.ok ? 'done' : 'todo', detail: view.check.ok ? 'push-ready' : 'not ready', readinessOnly: view.check.ok },
  ];
  return { kind: 'stages', stages: withCurrentStage(read) };
}

export function withCurrentStage(stages: ReadonlyArray<Omit<DeliveryStage, 'isCurrent'>>): DeliveryStage[] {
  const currentIndex = stages.findIndex((stage) => stage.status !== 'done');
  return stages.map((stage, index) => ({ ...stage, isCurrent: index === currentIndex }));
}

const STAGE_STATUS_WORDS: Record<StageStatus, string> = { done: 'done', failed: 'failed', todo: 'to do' };
const NEXT_STAGE_WORD = 'next';

export function stageWord(stage: DeliveryStage): string {
  return stage.isCurrent && stage.status === 'todo' ? NEXT_STAGE_WORD : STAGE_STATUS_WORDS[stage.status];
}

export const PLAN_STEP_WORDS: Record<PlanStepStatus, string> = { completed: 'done', in_progress: 'now', pending: 'to do' };

export function planSummary(plan: readonly PlanStep[]): string | null {
  if (plan.length === 0) return null;
  const completed = plan.filter((step) => step.status === 'completed').length;
  const current = plan.find((step) => step.status === 'in_progress') ?? plan.find((step) => step.status === 'pending');
  const count = `${completed}/${plan.length}`;
  return current === undefined ? count : `${count} · ${current.text}`;
}

export function agentSummary(agents: readonly AgentRun[]): string | null {
  if (agents.length === 0) return null;
  return `${agents.filter(isLiveAgent).length} running of ${agents.length}`;
}

export function newestLiveFirst(agentsOldestFirst: readonly AgentRun[]): AgentRun[] {
  const newestFirst = [...agentsOldestFirst].reverse();
  return [...newestFirst.filter(isLiveAgent), ...newestFirst.filter((agent) => !isLiveAgent(agent))];
}

const AGENT_STATUS_WORDS: Record<AgentStatus, string> = { running: 'running', paused: 'paused', completed: 'ended', failed: 'failed', stopped: 'stopped' };

export function agentDetail(agent: AgentRun): string {
  const parts = [
    agent.agentType,
    modelLabel(agent.model),
    AGENT_STATUS_WORDS[agent.status],
    agent.lastTool !== null && isLiveAgent(agent) ? `last ${agent.lastTool}` : null,
    agent.toolUses === null ? null : `${agent.toolUses} tool uses`,
    agent.tokens === null ? null : `${tokenCount(agent.tokens)} tokens`,
    agent.durationMs === null ? null : elapsed(agent.durationMs),
  ];
  return parts.filter((part) => part !== null).join(' · ');
}

const MODEL_FAMILIES = ['fable', 'mythos', 'opus', 'sonnet', 'haiku'] as const;
export type ModelFamily = (typeof MODEL_FAMILIES)[number];
const MODEL_NAME = new RegExp(`(${MODEL_FAMILIES.join('|')})(?:-(\\d{1,2})(?!\\d)(?:-(\\d{1,2})(?!\\d))?)?`, 'i');

export function modelFamily(model: string | null): ModelFamily | null {
  const family = model?.match(MODEL_NAME)?.[1]?.toLowerCase();
  return MODEL_FAMILIES.find((known) => known === family) ?? null;
}

export function modelLabel(model: string | null): string | null {
  const family = modelFamily(model);
  if (model === null || family === null) return model;
  const [, , major, minor] = model.match(MODEL_NAME) ?? [];
  if (major === undefined) return family;
  return minor === undefined ? `${family} ${major}` : `${family} ${major}.${minor}`;
}

export const AGENT_COSTUMES = ['fable', 'heavy', 'careful', 'medium', 'light', 'explore', 'other'] as const;
export type AgentCostume = (typeof AGENT_COSTUMES)[number];

const COSTUMES_BY_AGENT_TYPE: ReadonlyMap<string, AgentCostume> = new Map([
  ['Explore', 'explore'],
  ['Plan', 'heavy'],
]);
const COSTUMES_BY_MODEL_FAMILY: Record<ModelFamily, AgentCostume> = { fable: 'fable', mythos: 'fable', opus: 'careful', sonnet: 'medium', haiku: 'light' };

export function agentCostume(agent: Pick<AgentRun, 'agentType' | 'model'>): AgentCostume {
  const byType = agent.agentType === null ? undefined : COSTUMES_BY_AGENT_TYPE.get(agent.agentType);
  if (byType !== undefined) return byType;
  const family = modelFamily(agent.model);
  return family === null ? 'other' : COSTUMES_BY_MODEL_FAMILY[family];
}

const THOUSAND = 1000;
const MILLION = 1_000_000;

export function tokenCount(tokens: number): string {
  if (tokens < THOUSAND) return String(tokens);
  if (tokens < MILLION) return `${Math.round(tokens / THOUSAND)}k`;
  return `${(tokens / MILLION).toFixed(1)}M`;
}

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

export function elapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / THOUSAND);
  const seconds = String(totalSeconds % SECONDS_PER_MINUTE).padStart(2, '0');
  const totalMinutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  if (totalMinutes < MINUTES_PER_HOUR) return `${totalMinutes}:${seconds}`;
  return `${Math.floor(totalMinutes / MINUTES_PER_HOUR)}:${String(totalMinutes % MINUTES_PER_HOUR).padStart(2, '0')}:${seconds}`;
}

export type NeedsRow = { kind: 'session'; sessionId: string; text: string } | { kind: 'approval'; chainId: string; text: string };

export function needsYou(worktreeId: string, needing: readonly SessionNeedingYou[], queue: readonly QueueEntry[]): NeedsRow[] {
  const sessionRows = needing
    .filter(({ session }) => session.worktreeId === worktreeId)
    .map((need): NeedsRow => ({ kind: 'session', sessionId: need.session.id, text: need.session.label + ' · ' + needText(need) }));
  const approvalRows = queue
    .filter((entry) => entry.worktreeIds.includes(worktreeId))
    .map((entry): NeedsRow => ({ kind: 'approval', chainId: entry.chainId, text: `${entry.repo} ${entry.chainId} · approve in Terminal.app` }));
  const decisions = needing.filter((need) => need.session.worktreeId === worktreeId && need.reason === 'decision').length;
  return [...sessionRows.slice(0, decisions), ...approvalRows, ...sessionRows.slice(decisions)];
}
