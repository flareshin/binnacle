import type { SessionPhase } from '../../shared/ipc.ts';

export const DEFAULT_WAIT_SECONDS = 120;
export const MAX_WAIT_SECONDS = 600;
export const WAIT_POLL_MS = 500;

export type WaitEnd = 'not_answering' | 'finished' | 'still_answering' | 'closed' | 'failed' | 'stopped';

export interface TurnWait {
  phaseOf(): SessionPhase | null;
  seconds: number;
  now(): number;
  sleep(ms: number): Promise<void>;
  signal: AbortSignal;
}

export async function waitForTurnEnd(wait: TurnWait): Promise<WaitEnd> {
  const first = wait.phaseOf();
  if (first === null) return 'closed';
  if (stoppedRunning(first)) return 'failed';
  if (first !== 'working') return 'not_answering';
  const deadline = wait.now() + wait.seconds * 1000;
  while (!wait.signal.aborted) {
    await wait.sleep(Math.min(WAIT_POLL_MS, deadline - wait.now()));
    const phase = wait.phaseOf();
    if (wait.signal.aborted) break;
    if (phase === null || phase === 'ended') return 'closed';
    if (stoppedRunning(phase)) return 'failed';
    if (phase !== 'working') return 'finished';
    if (wait.now() >= deadline) return 'still_answering';
  }
  return 'stopped';
}

function stoppedRunning(phase: SessionPhase): boolean {
  return phase === 'error' || phase === 'stopped';
}
