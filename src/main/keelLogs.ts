import { open } from 'node:fs/promises';
import path from 'node:path';
import type { DenyRow } from '../shared/gate.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const FIRES_LOG = 'keel-fires.jsonl';
export const SCORES_LOG = 'keel-review-scores.jsonl';
export const LOG_TAIL_BYTES = 512 * 1024;
export const MAX_DENY_ROWS = 20;
const DENY_OUTCOME = 'deny';

export type LogTail = { kind: 'missing' } | { kind: 'read'; lines: string[] };

export function keelLogsDir(env: SpawnEnv): string {
  return path.join(env.KEEL_DATA_DIR!, 'logs');
}

export async function readLogTail(file: string, maxBytes: number = LOG_TAIL_BYTES): Promise<LogTail> {
  let handle;
  try {
    handle = await open(file, 'r');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { kind: 'missing' };
    throw error;
  }
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - maxBytes);
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const lines = buffer.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    return { kind: 'read', lines: lines.filter((line) => line.trim().length > 0) };
  } finally {
    await handle.close();
  }
}

export function denyRows(lines: readonly string[], sessionIds: ReadonlySet<string>): DenyRow[] {
  const rows: DenyRow[] = [];
  for (const line of lines) {
    const record = parseRecord(line);
    if (record === null || record.outcome !== DENY_OUTCOME) continue;
    const { ts, rule_id: ruleId, hook, session } = record;
    if (typeof session !== 'string' || !sessionIds.has(session)) continue;
    if (typeof ts !== 'string' || typeof ruleId !== 'string' || typeof hook !== 'string') continue;
    rows.push({ at: ts, ruleId, hook, sessionId: session });
  }
  return rows.reverse().slice(0, MAX_DENY_ROWS);
}

export interface SessionDeny {
  at: string;
  hook: string;
  ruleId: string;
  detail: string;
}

export function sessionDenies(lines: readonly string[], sessionId: string): SessionDeny[] {
  return lines.flatMap((line): SessionDeny[] => {
    const record = parseRecord(line);
    if (record === null || record.outcome !== DENY_OUTCOME || record.session !== sessionId) return [];
    const { ts, rule_id: ruleId, hook, detail } = record;
    if (typeof ts !== 'string' || typeof ruleId !== 'string' || typeof hook !== 'string') return [];
    return [{ at: ts, hook, ruleId, detail: typeof detail === 'string' ? detail : '' }];
  });
}

export function reviewScore(lines: readonly string[], evidenceId: string): number | null {
  for (let index = lines.length - 1; index >= 0; index--) {
    const record = parseRecord(lines[index]!);
    if (record?.evidence_id !== evidenceId) continue;
    return typeof record.score === 'number' && Number.isFinite(record.score) ? record.score : null;
  }
  return null;
}

function parseRecord(line: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
