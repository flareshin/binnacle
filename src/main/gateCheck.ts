import { execFile } from 'node:child_process';
import type { GateKind } from '../shared/ipc.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const KEEL_CHECK_TIMEOUT_MS = 30_000;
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

export type KeelRunner = (keelPath: string, args: readonly string[], env: SpawnEnv) => Promise<KeelRun>;

export function keelCheckArgs(worktree: string): string[] {
  return ['evidence', 'check', '--repo', worktree];
}

export async function detectGate(run: KeelRunner, keelPath: string | null, worktree: string, env: SpawnEnv): Promise<GateDetection> {
  if (keelPath === null) return { kind: 'unknown', detail: 'keel not found' };
  return parseKeelCheck(await run(keelPath, keelCheckArgs(worktree), env));
}

export function parseKeelCheck(run: KeelRun): GateDetection {
  if (run.failure !== undefined) return unknown(run.failure);
  if (run.exitCode !== EXIT_READY && run.exitCode !== EXIT_NOT_READY) {
    return unknown(`exit ${String(run.exitCode)}: ${firstLine(run.stderr) || firstLine(run.stdout)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    return unknown(`exit ${run.exitCode}: output is not JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return unknown(`exit ${run.exitCode}: output is not an object`);
  const { gated, ok } = parsed as Record<string, unknown>;
  if (typeof gated !== 'boolean' || typeof ok !== 'boolean') return unknown(`exit ${run.exitCode}: gated or ok missing`);
  if (ok !== (run.exitCode === EXIT_READY)) return unknown(`exit ${run.exitCode} disagrees with ok:${String(ok)}`);
  return { kind: gated ? 'gated' : 'ungated' };
}

function unknown(detail: string): GateDetection {
  return { kind: 'unknown', detail: detail.slice(0, MAX_DETAIL_CHARS) };
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim().length > 0)?.trim() ?? '';
}

export const execKeel: KeelRunner = (keelPath, args, env) =>
  new Promise((resolve) => {
    execFile(keelPath, [...args], { env, timeout: KEEL_CHECK_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      const out = String(stdout);
      const err = String(stderr);
      if (!error) return resolve({ exitCode: 0, stdout: out, stderr: err });
      if (typeof error.code === 'number') return resolve({ exitCode: error.code, stdout: out, stderr: err });
      resolve({ exitCode: null, stdout: out, stderr: err, failure: error.killed ? 'keel check timed out' : error.message });
    });
  });
