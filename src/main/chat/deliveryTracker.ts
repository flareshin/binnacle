import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { isLiveAgent, isPlanStepStatus, MAX_AGENT_RUNS, MAX_PLAN_STEPS, type AgentRun, type AgentStatus, type PlanStep, type SessionDelivery } from '../../shared/delivery.ts';
import { shownTitle } from '../worktreeTitles.ts';
import { assistantParts, isRecord, toolResults } from './chatItems.ts';

const TODO_LIST_TOOL = 'TodoWrite';
const TASK_CREATE_TOOL = 'TaskCreate';
const TASK_UPDATE_TOOL = 'TaskUpdate';
const DELETED_STATUS = 'deleted';
const SUBAGENT_TASK_TYPE = 'local_agent';
const UNREADABLE_TEXT = '(unreadable text)';

type PendingPlanCall = { tool: typeof TASK_CREATE_TOOL } | { tool: typeof TASK_UPDATE_TOOL; input: Record<string, unknown> };

const REPORTED_STATUS: Record<string, AgentStatus> = { running: 'running', paused: 'paused', completed: 'completed', failed: 'failed', killed: 'stopped', stopped: 'stopped' };

export class DeliveryTracker {
  readonly #pendingPlanCalls = new Map<string, PendingPlanCall>();
  readonly #agents = new Map<string, AgentRun>();
  readonly #taskIdsBySpawnCall = new Map<string, string>();
  #plan: PlanStep[] = [];

  view(): SessionDelivery {
    return { plan: this.#plan.map((step) => ({ ...step })), agents: [...this.#agents.values()].map((agent) => ({ ...agent })) };
  }

  noteMessage(message: SDKMessage): boolean {
    const before = JSON.stringify(this.view());
    if (message.type === 'assistant' && message.parent_tool_use_id === null) this.#notePlanCalls(message.message.content);
    else if (message.type === 'assistant') this.#noteAgentModel(message.parent_tool_use_id, message.message.model);
    else if (message.type === 'user' && message.parent_tool_use_id === null) this.#noteToolResults(message.message.content, message.tool_use_result);
    else if (message.type === 'system') this.#noteAgentEvent(message);
    return JSON.stringify(this.view()) !== before;
  }

  stopLiveAgents(): boolean {
    const live = [...this.#agents.values()].filter(isLiveAgent);
    for (const agent of live) this.#agents.set(agent.taskId, { ...agent, status: 'stopped' });
    return live.length > 0;
  }

  #notePlanCalls(content: unknown): void {
    for (const part of assistantParts(content)) {
      if (part.kind !== 'tool_use') continue;
      if (part.tool === TODO_LIST_TOOL) this.#plan = todoListSteps(part.input.todos);
      else if (part.tool === TASK_CREATE_TOOL) this.#pendingPlanCalls.set(part.toolUseId, { tool: TASK_CREATE_TOOL });
      else if (part.tool === TASK_UPDATE_TOOL) this.#pendingPlanCalls.set(part.toolUseId, { tool: TASK_UPDATE_TOOL, input: part.input });
    }
  }

  #noteToolResults(content: unknown, structuredResult: unknown): void {
    const toolResultBlocks = toolResults(content);
    for (const toolResult of toolResultBlocks) {
      if (toolResultBlocks.length === 1 && isRecord(structuredResult)) this.#noteAgentModel(toolResult.toolUseId, structuredResult.resolvedModel);
      const call = this.#pendingPlanCalls.get(toolResult.toolUseId);
      if (call === undefined) continue;
      this.#pendingPlanCalls.delete(toolResult.toolUseId);
      if (toolResult.isError || toolResultBlocks.length !== 1) continue;
      if (call.tool === TASK_CREATE_TOOL) this.#addCreatedStep(structuredResult);
      else this.#applyStepUpdate(call.input, structuredResult);
    }
  }

  #addCreatedStep(structuredResult: unknown): void {
    const task = isRecord(structuredResult) && isRecord(structuredResult.task) ? structuredResult.task : null;
    if (task === null || typeof task.id !== 'string' || typeof task.subject !== 'string') return;
    if (this.#plan.length >= MAX_PLAN_STEPS || this.#plan.some((step) => step.id === task.id)) return;
    this.#plan = [...this.#plan, { id: task.id, text: shownText(task.subject), status: 'pending' }];
  }

  #applyStepUpdate(input: Record<string, unknown>, structuredResult: unknown): void {
    if (!isRecord(structuredResult) || structuredResult.success !== true) return;
    const taskId = input.taskId;
    if (input.status === DELETED_STATUS) {
      this.#plan = this.#plan.filter((step) => step.id !== taskId);
      return;
    }
    this.#plan = this.#plan.map((step) => {
      if (step.id !== taskId) return step;
      return {
        ...step,
        text: typeof input.subject === 'string' ? shownText(input.subject) : step.text,
        status: isPlanStepStatus(input.status) ? input.status : step.status,
      };
    });
  }

  #noteAgentEvent(message: Extract<SDKMessage, { type: 'system' }>): void {
    if (message.subtype === 'task_started') this.#startAgent(message);
    else if (message.subtype === 'task_progress') {
      this.#patchAgent(message.task_id, { ...usageFields(message.usage), lastTool: message.last_tool_name === undefined ? null : shownText(message.last_tool_name) });
    } else if (message.subtype === 'task_updated') {
      const status = message.patch.status === undefined ? undefined : REPORTED_STATUS[message.patch.status];
      if (status !== undefined) this.#patchAgent(message.task_id, { status });
    } else if (message.subtype === 'task_notification') {
      const status = REPORTED_STATUS[message.status];
      if (status !== undefined) this.#patchAgent(message.task_id, { status, ...(message.usage === undefined ? {} : usageFields(message.usage)) });
    }
  }

  #noteAgentModel(spawnCallId: string | null, model: unknown): void {
    const taskId = spawnCallId === null ? undefined : this.#taskIdsBySpawnCall.get(spawnCallId);
    if (taskId === undefined || typeof model !== 'string') return;
    this.#patchAgent(taskId, { model: shownText(model) });
  }

  #startAgent(started: Extract<SDKMessage, { subtype: 'task_started' }>): void {
    if (started.task_type !== SUBAGENT_TASK_TYPE || started.ambient === true) return;
    this.#agents.delete(started.task_id);
    if (started.tool_use_id !== undefined) this.#taskIdsBySpawnCall.set(started.tool_use_id, started.task_id);
    this.#agents.set(started.task_id, {
      taskId: started.task_id,
      description: shownText(started.description),
      agentType: started.subagent_type === undefined ? null : shownText(started.subagent_type),
      model: null,
      status: 'running',
      tokens: null,
      toolUses: null,
      durationMs: null,
      lastTool: null,
    });
    this.#dropOldestBeyondCap();
  }

  #patchAgent(taskId: string, patch: Partial<AgentRun>): void {
    const agent = this.#agents.get(taskId);
    if (agent === undefined) return;
    const patched = { ...agent, ...patch };
    const reopensEndedRun = !isLiveAgent(agent) && isLiveAgent(patched);
    this.#agents.set(taskId, reopensEndedRun ? { ...patched, status: agent.status } : patched);
  }

  #dropOldestBeyondCap(): void {
    while (this.#agents.size > MAX_AGENT_RUNS) {
      const runs = [...this.#agents.values()];
      const oldest = runs.find((agent) => !isLiveAgent(agent)) ?? runs[0]!;
      this.#agents.delete(oldest.taskId);
      for (const [spawnCallId, taskId] of this.#taskIdsBySpawnCall) if (taskId === oldest.taskId) this.#taskIdsBySpawnCall.delete(spawnCallId);
    }
  }
}

function todoListSteps(todos: unknown): PlanStep[] {
  if (!Array.isArray(todos)) return [];
  return todos.slice(0, MAX_PLAN_STEPS).flatMap((todo, index): PlanStep[] => {
    if (!isRecord(todo) || typeof todo.content !== 'string' || !isPlanStepStatus(todo.status)) return [];
    return [{ id: `todo-${index}`, text: shownText(todo.content), status: todo.status }];
  });
}

function usageFields(usage: { total_tokens: number; tool_uses: number; duration_ms: number }): Pick<AgentRun, 'tokens' | 'toolUses' | 'durationMs'> {
  return { tokens: wholeCount(usage.total_tokens), toolUses: wholeCount(usage.tool_uses), durationMs: wholeCount(usage.duration_ms) };
}

function wholeCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

function shownText(agentText: string): string {
  return shownTitle(agentText) ?? UNREADABLE_TEXT;
}
