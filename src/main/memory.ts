import path from 'node:path';
import type { AgentMemory, AppMetrics, MemoryLevel, ProcessMemory } from '../shared/ipc.ts';

export const MEMORY_BUDGET_MB = 1536;
const MEMORY_WARNING_SHARE = 0.9;
const KB_PER_MB = 1024;
const PROCESS_TYPE_LABELS: Record<string, string> = { Browser: 'main process', Tab: 'renderer' };

export interface AppProcessMetric {
  pid: number;
  type: string;
  name?: string;
  workingSetKb: number;
}

export interface PsMemoryRow {
  pid: number;
  ppid: number;
  rssKb: number;
  command: string;
}

export interface SessionRoot {
  label: string;
  pid: number;
}

export function memoryReport(metrics: readonly AppProcessMetric[], agents: AgentMemory): AppMetrics {
  const totalKb = metrics.reduce((sum, metric) => sum + metric.workingSetKb, 0);
  const totalMb = toMb(totalKb);
  return {
    totalMb,
    budgetMb: MEMORY_BUDGET_MB,
    level: memoryLevel(totalMb),
    app: metrics.map((metric) => ({ pid: metric.pid, label: processLabel(metric), mb: toMb(metric.workingSetKb) })),
    agents,
  };
}

export function agentMemory(rows: readonly PsMemoryRow[], roots: readonly SessionRoot[]): AgentMemory {
  const children = new Map<number, PsMemoryRow[]>();
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
  const processes: ProcessMemory[] = [];
  let totalKb = 0;
  for (const root of roots) {
    const pending = rows.filter((row) => row.pid === root.pid);
    while (pending.length > 0) {
      const row = pending.shift()!;
      totalKb += row.rssKb;
      processes.push({ pid: row.pid, label: `${root.label} · ${path.basename(row.command)}`, mb: toMb(row.rssKb) });
      pending.push(...(children.get(row.pid) ?? []));
    }
  }
  return { kind: 'read', mb: toMb(totalKb), processes };
}

export function parsePsMemoryRows(stdout: string): PsMemoryRow[] {
  return stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (!match) return [];
    return [{ pid: Number(match[1]), ppid: Number(match[2]), rssKb: Number(match[3]), command: match[4]!.trim() }];
  });
}

function memoryLevel(totalMb: number): MemoryLevel {
  if (totalMb > MEMORY_BUDGET_MB) return 'over';
  return totalMb >= MEMORY_BUDGET_MB * MEMORY_WARNING_SHARE ? 'warning' : 'normal';
}

function processLabel(metric: AppProcessMetric): string {
  const type = PROCESS_TYPE_LABELS[metric.type] ?? metric.type;
  return metric.name ? `${type} · ${metric.name}` : type;
}

function toMb(kb: number): number {
  return Math.round(kb / KB_PER_MB);
}
