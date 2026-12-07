export const PLAN_STEP_STATUSES = ['pending', 'in_progress', 'completed'] as const;
export type PlanStepStatus = (typeof PLAN_STEP_STATUSES)[number];

export interface PlanStep {
  id: string;
  text: string;
  status: PlanStepStatus;
}

export type AgentStatus = 'running' | 'paused' | 'completed' | 'failed' | 'stopped';

export interface AgentRun {
  taskId: string;
  description: string;
  agentType: string | null;
  model: string | null;
  status: AgentStatus;
  tokens: number | null;
  toolUses: number | null;
  durationMs: number | null;
  lastTool: string | null;
}

export interface SessionDelivery {
  plan: PlanStep[];
  agents: AgentRun[];
}

export const EMPTY_DELIVERY: SessionDelivery = { plan: [], agents: [] };

export const MAX_PLAN_STEPS = 50;
export const MAX_AGENT_RUNS = 30;

export function isPlanStepStatus(value: unknown): value is PlanStepStatus {
  return typeof value === 'string' && (PLAN_STEP_STATUSES as readonly string[]).includes(value);
}

export function isLiveAgent(agent: AgentRun): boolean {
  return agent.status === 'running' || agent.status === 'paused';
}
