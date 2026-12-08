import { execFile } from 'node:child_process';
import type { CheckReading, ReadinessReason } from '../shared/gate.ts';
import type { GateKind } from '../shared/ipc.ts';
import { keelCheckArgs } from './keelArgs.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const KEEL_GIT_ENV = {
  GIT_NO_LAZY_FETCH: '1',
  GIT_PROXY_COMMAND: '',
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'core.fsmonitor',
  GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'core.hooksPath',
  GIT_CONFIG_VALUE_1: '/dev/null',
} as const;

export function keelEnv(env: SpawnEnv): Record<string, string> {
  return { ...env, ...KEEL_GIT_ENV };
}

export const KEEL_TIMEOUT_MS = 30_000;
const KEEL_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const EXIT_READY = 0;
const EXIT_NOT_READY = 1;
const MAX_DETAIL_CHARS = 300;

export type GateDetection = { kind: Exclude<GateKind, 'unknown'> } | { kind: 'unknown'; detail: string };

export interface KeelRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  failure?: string;
}

export type KeelRunner = (keelPath: string, args: readonly string[], env: SpawnEnv, signal?: AbortSignal) => Promise<KeelRun>;

export async function detectGate(run: KeelRunner, keelPath: string | null, worktree: string, env: SpawnEnv): Promise<GateDetection> {
  if (keelPath === null) return { kind: 'unknown', detail: 'keel not found' };
  return parseKeelCheck(await run(keelPath, keelCheckArgs(worktree), env));
}

export function parseKeelCheck(run: KeelRun): GateDetection {
  const reading = readKeelCheck(run);
  if (reading.kind === 'unknown') return reading;
  return { kind: reading.gated ? 'gated' : 'ungated' };
}

export function readKeelCheck(run: KeelRun): CheckReading {
  if (run.failure !== undefined) return unknownReading(run.failure);
  if (run.exitCode !== EXIT_READY && run.exitCode !== EXIT_NOT_READY) return unknownReading(exitDetail(run));
  const parsed = parseJsonObject(run.stdout);
  if (parsed === null) return unknownReading(`exit ${run.exitCode}: output is not a JSON object`);
  const { gated, ok, risk, root_run_id: rootRunId, reasons } = parsed;
  if (typeof gated !== 'boolean' || typeof ok !== 'boolean') return unknownReading(`exit ${run.exitCode}: gated or ok missing`);
  if (ok !== (run.exitCode === EXIT_READY)) return unknownReading(`exit ${run.exitCode} disagrees with ok:${String(ok)}`);
  if (!isStringOrNull(risk) || !isStringOrNull(rootRunId)) return unknownReading(`exit ${run.exitCode}: risk or root_run_id has an unknown shape`);
  const readReasons = readinessReasons(reasons);
  if (readReasons === null) return unknownReading(`exit ${run.exitCode}: reasons has an unknown shape`);
  return { kind: 'read', ok, gated, risk, rootRunId, reasons: readReasons };
}

function readinessReasons(value: unknown): ReadinessReason[] | null {
  if (!Array.isArray(value)) return null;
  const reasons: ReadinessReason[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null;
    const { rule_id: ruleId, text } = item as Record<string, unknown>;
    if (typeof ruleId !== 'string' || typeof text !== 'string') return null;
    reasons.push({ ruleId, text });
  }
  return reasons;
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

export function exitDetail(run: KeelRun): string {
  return `exit ${String(run.exitCode)}: ${firstLine(run.stderr) || firstLine(run.stdout)}`;
}

export function unknownReading(detail: string): { kind: 'unknown'; detail: string } {
  return { kind: 'unknown', detail: detail.slice(0, MAX_DETAIL_CHARS) };
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim().length > 0)?.trim() ?? '';
}

export const execKeel: KeelRunner = (keelPath, args, env, signal) =>
  new Promise((resolve) => {
    execFile(keelPath, [...args], { env: keelEnv(env), timeout: KEEL_TIMEOUT_MS, maxBuffer: KEEL_MAX_OUTPUT_BYTES, signal }, (error, stdout, stderr) => {
      const out = String(stdout);
      const err = String(stderr);
      if (!error) return resolve({ exitCode: 0, stdout: out, stderr: err });
      if (typeof error.code === 'number') return resolve({ exitCode: error.code, stdout: out, stderr: err });
      resolve({ exitCode: null, stdout: out, stderr: err, failure: keelFailure(error) });
    });
  });

export const KEEL_ABORTED = 'keel call aborted';
export const KEEL_TIMED_OUT = 'keel call timed out';

function keelFailure(error: Error & { killed?: boolean }): string {
  if (error.name === 'AbortError') return KEEL_ABORTED;
  return error.killed ? KEEL_TIMED_OUT : error.message;
}
