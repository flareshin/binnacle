import { execFile } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parsePsMemoryRows, type PsMemoryRow } from './memory.ts';
import { isNoSuchProcess, isNotPermitted, parsePsRows, sessionTree, type ProcessControl, type ProcessRow } from './processTree.ts';

const PS_BINARY = '/bin/ps';
const PS_FOREGROUND_TIMEOUT_MS = 1000;
const PS_FOREGROUND_MAX_BYTES = 64 * 1024;
const FOREGROUND_NAME_CHARS = 40;

export type ForegroundRead = { kind: 'idle' } | { kind: 'running'; name: string | null; background: number } | { kind: 'background'; name: string | null; count: number; stopped: number } | { kind: 'unknown' };
export type ForegroundReader = (shellPid: number) => Promise<ForegroundRead>;
export type PsForegroundQuery = 'tpgid' | 'group-members' | 'group-states';
export type PsForeground = (query: PsForegroundQuery, id: number) => Promise<string | null>;

const PS_FOREGROUND_ARGS: Record<PsForegroundQuery, (id: string) => string[]> = {
  tpgid: (pid) => ['-o', 'tpgid=', '-p', pid],
  'group-members': (group) => ['-o', 'pid=,comm=', '-g', group],
  'group-states': (group) => ['-o', 'stat=', '-g', group],
};

export const psForeground: PsForeground = (query, id) =>
  new Promise((resolve) => {
    execFile(PS_BINARY, PS_FOREGROUND_ARGS[query](String(id)), { env: { LC_ALL: 'C' }, timeout: PS_FOREGROUND_TIMEOUT_MS, maxBuffer: PS_FOREGROUND_MAX_BYTES }, (error, stdout) => resolve(error ? null : String(stdout)));
  });

export type ProcessLister = () => Promise<ProcessRow[]>;

export async function readForeground(shellPid: number, ps: PsForeground = psForeground, list: ProcessLister = osProcessControl.list): Promise<ForegroundRead> {
  const group = foregroundGroup(await ps('tpgid', shellPid));
  if (group === null) return { kind: 'unknown' };
  if (group === shellPid) return readBackground(shellPid, ps, list);
  const name = groupCommandName(await ps('group-members', group), group);
  return { kind: 'running', name, background: await groupsBehindForeground(shellPid, group, list) };
}

async function groupsBehindForeground(shellPid: number, foreground: number, list: ProcessLister): Promise<number> {
  try {
    const rows = await list();
    const inFront = groupsLeadingTo(rows, foreground);
    return backgroundGroups(rows, shellPid).filter((group) => !inFront.has(group)).length;
  } catch {
    return 0;
  }
}

function groupsLeadingTo(rows: readonly ProcessRow[], foreground: number): Set<number> {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const groups = new Set<number>([foreground]);
  const seen = new Set<number>();
  let ancestors = rows.filter((row) => row.pgid === foreground);
  while (ancestors.length > 0) {
    const parents: ProcessRow[] = [];
    for (const row of ancestors) {
      if (seen.has(row.pid)) continue;
      seen.add(row.pid);
      groups.add(row.pgid);
      const parent = byPid.get(row.ppid);
      if (parent !== undefined) parents.push(parent);
    }
    ancestors = parents;
  }
  return groups;
}

async function readBackground(shellPid: number, ps: PsForeground, list: ProcessLister): Promise<ForegroundRead> {
  let rows: ProcessRow[];
  try {
    rows = await list();
  } catch {
    return { kind: 'unknown' };
  }
  const groups = backgroundGroups(rows, shellPid);
  if (groups.length === 0) return { kind: 'idle' };
  const named = groups.length === 1 ? groups.find((group) => group !== shellPid) : undefined;
  const name = named === undefined ? null : groupCommandName(await ps('group-members', named), named);
  const stopped = await Promise.all(groups.map(async (group) => everyProcessIsStopped(await ps('group-states', group))));
  return { kind: 'background', name, count: groups.length, stopped: stopped.filter(Boolean).length };
}

const STOPPED_STATE = 'T';

function everyProcessIsStopped(psOutput: string | null): boolean {
  const states = (psOutput ?? '').split('\n').map((row) => row.trim()).filter((state) => state !== '');
  return states.length > 0 && states.every((state) => state.startsWith(STOPPED_STATE));
}

function backgroundGroups(rows: readonly ProcessRow[], shellPid: number): number[] {
  const started = sessionTree(rows, shellPid).filter((row) => row.pid !== shellPid);
  return [...new Set(started.map((row) => row.pgid))];
}

function foregroundGroup(psOutput: string | null): number | null {
  const text = psOutput?.trim() ?? '';
  if (!/^[0-9]+$/.test(text)) return null;
  const group = Number(text);
  return group > 0 ? group : null;
}

function groupCommandName(psOutput: string | null, group: number): string | null {
  const members = groupMembers(psOutput ?? '');
  const named = members.find((member) => member.pid === group) ?? members.toSorted((one, other) => one.pid - other.pid)[0];
  return named === undefined ? null : named.name.slice(0, FOREGROUND_NAME_CHARS);
}

function groupMembers(psOutput: string): { pid: number; name: string }[] {
  return psOutput.split('\n').flatMap((row) => {
    const columns = /^\s*(?<pid>[0-9]+)\s+(?<command>.*)$/.exec(row)?.groups;
    if (columns === undefined) return [];
    const name = path.basename((columns.command ?? '').trim()).replace(/^-/, '');
    return name === '' ? [] : [{ pid: Number(columns.pid), name }];
  });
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
      if (isNotPermitted(error)) return true;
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
