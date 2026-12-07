import { execFile } from 'node:child_process';
import type { KillReport } from './processTree.ts';
import type { SpawnRecord } from './appStateStore.ts';

const PS_BINARY = '/bin/ps';
const LAUNCHD_PID = 1;
const PS_ROW = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/;

export interface ProcessIdentity {
  pid: number;
  ppid: number;
  startedAt: string;
  command: string;
}

export type ProcessLookup = () => Promise<ProcessIdentity[]>;

export type ReapOutcome = 'reaped' | 'gone' | 'pid_reused' | 'parent_alive' | 'command_changed';

export interface ReapEntry {
  record: SpawnRecord;
  outcome: ReapOutcome;
  command?: string;
  kill?: KillReport;
}

export async function reapOrphans(
  records: readonly SpawnRecord[],
  lookup: ProcessLookup,
  killTree: (pid: number) => Promise<KillReport>,
): Promise<ReapEntry[]> {
  if (records.length === 0) return [];
  const processes = await lookup();
  const entries: ReapEntry[] = [];
  for (const record of records) {
    const live = processes.find((candidate) => candidate.pid === record.pid);
    if (!live) entries.push({ record, outcome: 'gone' });
    else if (live.startedAt !== record.startedAt) entries.push({ record, outcome: 'pid_reused', command: live.command });
    else if (live.ppid !== LAUNCHD_PID) entries.push({ record, outcome: 'parent_alive', command: live.command });
    else if (live.command !== record.command) entries.push({ record, outcome: 'command_changed', command: live.command });
    else entries.push({ record, outcome: 'reaped', command: live.command, kill: await killTree(record.pid) });
  }
  return entries;
}

export function parseProcessIdentities(stdout: string): ProcessIdentity[] {
  return stdout.split('\n').flatMap((line) => {
    const match = PS_ROW.exec(line);
    if (!match) return [];
    return [{ pid: Number(match[1]), ppid: Number(match[2]), startedAt: normalizeSpaces(match[3]!), command: match[4]!.trim() }];
  });
}

function normalizeSpaces(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export const psProcessLookup: ProcessLookup = () =>
  new Promise((resolve, reject) => {
    execFile(PS_BINARY, ['-A', '-o', 'pid=,ppid=,lstart=,comm='], { env: { LC_ALL: 'C' }, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(parseProcessIdentities(String(stdout)));
    });
  });

export async function processIdentity(pid: number, lookup: ProcessLookup = psProcessLookup): Promise<{ startedAt: string; command: string } | null> {
  const found = (await lookup()).find((candidate) => candidate.pid === pid);
  return found ? { startedAt: found.startedAt, command: found.command } : null;
}

export interface SpawnRecords {
  list(): readonly SpawnRecord[];
  clear(): void;
}

export async function reapRecordedSessions(
  records: SpawnRecords,
  lookup: ProcessLookup,
  killTree: (pid: number) => Promise<KillReport>,
  log: (event: string, fields?: Record<string, unknown>) => void,
): Promise<void> {
  const recorded = records.list();
  let entries: ReapEntry[];
  try {
    entries = await reapOrphans(recorded, lookup, killTree);
  } catch (error) {
    log('orphan.scan_failed', { records: recorded.length, message: error instanceof Error ? error.message : String(error) });
    return;
  }
  for (const entry of entries) log(entry.outcome === 'reaped' ? 'orphan.reaped' : 'orphan.left_alone', { ...entry });
  if (recorded.length > 0) records.clear();
}
