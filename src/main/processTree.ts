export interface ProcessRow {
  pid: number;
  ppid: number;
  pgid: number;
}

type TreeSignal = 'SIGHUP' | 'SIGTERM' | 'SIGKILL';

export interface ProcessControl {
  list(): Promise<ProcessRow[]>;
  signal(target: number, signal: TreeSignal): void;
  isAlive(pid: number): boolean;
  sleep(ms: number): Promise<void>;
}

export interface KillReport {
  targets: number[];
  escalated: boolean;
  survivors: number[];
}

export interface KillOptions {
  hangUpFirst: boolean;
}

export const HANG_UP_GRACE_MS = 500;
export const TERM_GRACE_MS = 1500;
export const KILL_WAIT_MS = 1000;
const POLL_MS = 50;

export async function killSessionTree(rootPid: number, control: ProcessControl, { hangUpFirst }: KillOptions = { hangUpFirst: false }): Promise<KillReport> {
  const targets = sessionTree(await control.list(), rootPid).map((row) => row.pid);
  if (!targets.includes(rootPid)) targets.unshift(rootPid);
  if (hangUpFirst) targets.push(...(await hangUpRoot(rootPid, targets, control)));

  signalTree(rootPid, targets, 'SIGTERM', control);
  let survivors = await waitUntilGone(targets, TERM_GRACE_MS, control);
  if (survivors.length === 0) return { targets, escalated: false, survivors };

  signalTree(rootPid, survivors, 'SIGKILL', control);
  survivors = await waitUntilGone(survivors, KILL_WAIT_MS, control);
  return { targets, escalated: true, survivors };
}

async function hangUpRoot(rootPid: number, listed: readonly number[], control: ProcessControl): Promise<number[]> {
  signalEach([rootPid], 'SIGHUP', control);
  await waitUntilGone([rootPid], HANG_UP_GRACE_MS, control);
  const rowsAfter = await control.list().catch((): ProcessRow[] => []);
  const startedMeanwhile = treesUnder(rowsAfter, listed).filter((row) => !listed.includes(row.pid));
  return startedMeanwhile.map((row) => row.pid);
}

export function sessionTree(rows: readonly ProcessRow[], rootPid: number): ProcessRow[] {
  return treesUnder(rows, [rootPid]);
}

function treesUnder(rows: readonly ProcessRow[], rootPids: readonly number[]): ProcessRow[] {
  const inTree = new Set<number>(rootPids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (inTree.has(row.pid)) continue;
      if (rootPids.includes(row.pgid) || inTree.has(row.ppid)) {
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

function signalTree(rootPid: number, pids: readonly number[], signal: TreeSignal, control: ProcessControl): void {
  signalEach([-rootPid, ...pids], signal, control);
}

function signalEach(targets: readonly number[], signal: TreeSignal, control: ProcessControl): void {
  for (const target of targets) {
    try {
      control.signal(target, signal);
    } catch (error) {
      if (!isNoSuchProcess(error) && !isNotPermitted(error)) throw error;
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

export function isNotPermitted(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EPERM';
}
