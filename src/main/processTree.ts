export interface ProcessRow {
  pid: number;
  ppid: number;
  pgid: number;
}

export interface ProcessControl {
  list(): Promise<ProcessRow[]>;
  signal(target: number, signal: 'SIGTERM' | 'SIGKILL'): void;
  isAlive(pid: number): boolean;
  sleep(ms: number): Promise<void>;
}

export interface KillReport {
  targets: number[];
  escalated: boolean;
  survivors: number[];
}

export const TERM_GRACE_MS = 1500;
export const KILL_WAIT_MS = 1000;
const POLL_MS = 50;

export async function killSessionTree(rootPid: number, control: ProcessControl): Promise<KillReport> {
  const targets = sessionTree(await control.list(), rootPid).map((row) => row.pid);
  if (!targets.includes(rootPid)) targets.unshift(rootPid);

  signalTree(rootPid, targets, 'SIGTERM', control);
  let survivors = await waitUntilGone(targets, TERM_GRACE_MS, control);
  if (survivors.length === 0) return { targets, escalated: false, survivors };

  signalTree(rootPid, survivors, 'SIGKILL', control);
  survivors = await waitUntilGone(survivors, KILL_WAIT_MS, control);
  return { targets, escalated: true, survivors };
}

export function sessionTree(rows: readonly ProcessRow[], rootPid: number): ProcessRow[] {
  const inTree = new Set<number>([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (inTree.has(row.pid)) continue;
      if (row.pgid === rootPid || inTree.has(row.ppid)) {
        inTree.add(row.pid);
        grew = true;
      }
    }
  }
  return rows.filter((row) => inTree.has(row.pid));
}

export function parsePsRows(stdout: string): ProcessRow[] {
  return stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((fields) => fields.length === 3 && fields.every(Number.isInteger))
    .map(([pid, ppid, pgid]) => ({ pid: pid!, ppid: ppid!, pgid: pgid! }));
}

function signalTree(rootPid: number, pids: readonly number[], signal: 'SIGTERM' | 'SIGKILL', control: ProcessControl): void {
  for (const target of [-rootPid, ...pids]) {
    try {
      control.signal(target, signal);
    } catch (error) {
      if (!isNoSuchProcess(error)) throw error;
    }
  }
}

async function waitUntilGone(pids: readonly number[], timeoutMs: number, control: ProcessControl): Promise<number[]> {
  let alive = pids.filter((pid) => control.isAlive(pid));
  for (let waited = 0; alive.length > 0 && waited < timeoutMs; waited += POLL_MS) {
    await control.sleep(POLL_MS);
    alive = alive.filter((pid) => control.isAlive(pid));
  }
  return alive;
}

export function isNoSuchProcess(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ESRCH';
}
