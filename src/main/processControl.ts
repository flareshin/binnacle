import { execFile } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parsePsMemoryRows, type PsMemoryRow } from './memory.ts';
import { isNoSuchProcess, parsePsRows, type ProcessControl } from './processTree.ts';

const PS_BINARY = '/bin/ps';
const PS_ONE_ROW_TIMEOUT_MS = 1000;
const PS_ONE_ROW_MAX_BYTES = 4096;
const FOREGROUND_NAME_CHARS = 40;

export type ForegroundRead = { kind: 'idle' } | { kind: 'running'; name: string | null } | { kind: 'unknown' };
export type ForegroundReader = (shellPid: number) => Promise<ForegroundRead>;
export type PsOneRow = (column: 'tpgid' | 'comm', pid: number) => Promise<string | null>;

export const psOneRow: PsOneRow = (column, pid) =>
  new Promise((resolve) => {
    execFile(PS_BINARY, ['-o', `${column}=`, '-p', String(pid)], { env: { LC_ALL: 'C' }, timeout: PS_ONE_ROW_TIMEOUT_MS, maxBuffer: PS_ONE_ROW_MAX_BYTES }, (error, stdout) => resolve(error ? null : String(stdout)));
  });

export async function readForeground(shellPid: number, ps: PsOneRow = psOneRow): Promise<ForegroundRead> {
  const group = foregroundGroup(await ps('tpgid', shellPid));
  if (group === null) return { kind: 'unknown' };
  if (group === shellPid) return { kind: 'idle' };
  return { kind: 'running', name: commandName(await ps('comm', group)) };
}

function foregroundGroup(psOutput: string | null): number | null {
  const text = psOutput?.trim() ?? '';
  if (!/^[0-9]+$/.test(text)) return null;
  const group = Number(text);
  return group > 0 ? group : null;
}

function commandName(psOutput: string | null): string | null {
  const name = path.basename(psOutput?.trim() ?? '').replace(/^-/, '');
  return name === '' ? null : name.slice(0, FOREGROUND_NAME_CHARS);
}

export const osProcessControl: ProcessControl = {
  list: () =>
    new Promise((resolve, reject) => {
      execFile(PS_BINARY, ['-A', '-o', 'pid=,ppid=,pgid='], { env: {} }, (error, stdout) => {
        if (error) reject(error);
        else resolve(parsePsRows(stdout));
      });
    }),
  signal: (target, signal) => process.kill(target, signal),
  isAlive: (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if (isNoSuchProcess(error)) return false;
      throw error;
    }
  },
  sleep: (ms) => sleep(ms),
};

export function listProcessMemory(signal: AbortSignal): Promise<PsMemoryRow[]> {
  return new Promise((resolve, reject) => {
    execFile(PS_BINARY, ['-A', '-o', 'pid=,ppid=,rss=,comm='], { env: { LC_ALL: 'C' }, maxBuffer: 8 * 1024 * 1024, signal }, (error, stdout) => {
      if (error) reject(error);
      else resolve(parsePsMemoryRows(stdout));
    });
  });
}
