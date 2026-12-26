import type { SessionState } from '../shared/ipc.ts';
import type { TerminalEvent } from './terminalHooks.ts';

export const WAITING_AFTER_SILENCE_MS = 3000;
export const KEYSTROKE_ECHO_MS = 300;

export type LiveState = Extract<SessionState, { phase: 'starting' | 'working' | 'waiting' }>;

const ESC = '\u001b';
const TERMINAL_REPORTS = new RegExp(
  `^(?:${ESC}\\[[?>=]?[\\d;]*\\$?[Rcynt]|${ESC}\\[\\?[\\d;]*u|${ESC}\\[[IO]|${ESC}P[^${ESC}]*${ESC}\\\\|${ESC}\\][^\u0007${ESC}]*(?:\u0007|${ESC}\\\\))+$`,
);
const INTERRUPT_KEYS: ReadonlySet<string> = new Set([ESC, `${ESC}${ESC}`, '\u0003', `${ESC}[27u`, `${ESC}[99;5u`]);

export function isOnlyTerminalReports(written: string): boolean {
  return TERMINAL_REPORTS.test(written);
}

export function sameLiveState(current: SessionState, next: LiveState): boolean {
  if (current.phase !== next.phase) return false;
  if (current.phase !== 'waiting' || next.phase !== 'waiting') return true;
  return current.estimated === next.estimated && current.decision === next.decision;
}

export class TerminalActivity {
  #lastOutputAt: number | null = null;
  #lastKeystrokeAt = Number.NEGATIVE_INFINITY;
  #ownerTyped = false;
  #reported: 'working' | 'finished' | 'asking' | null = null;
  readonly #openCalls = new Set<string>();

  noteEvent(event: TerminalEvent): void {
    if (event.kind === 'asks') {
      this.#openCalls.add(event.call);
      this.#reported = 'asking';
      return;
    }
    if (event.kind === 'tool_done') {
      const answered = this.#openCalls.delete(event.call);
      if (this.#openCalls.size > 0 || (!answered && !event.mainThread)) return;
      this.#reported = 'working';
      return;
    }
    this.#openCalls.clear();
    this.#reported = event.kind === 'turn_started' ? 'working' : 'finished';
  }

  noteWritten(written: string, now: number): void {
    this.#lastKeystrokeAt = now;
    if (isOnlyTerminalReports(written)) return;
    this.#ownerTyped = true;
    const mayHaveAnswered = this.#reported === 'asking';
    const mayHaveInterrupted = this.#reported === 'working' && INTERRUPT_KEYS.has(written);
    if (!mayHaveAnswered && !mayHaveInterrupted) return;
    this.#openCalls.clear();
    this.#reported = null;
  }

  ownerTyped(): boolean {
    return this.#ownerTyped;
  }

  noteOutput(now: number): void {
    if (now - this.#lastKeystrokeAt <= KEYSTROKE_ECHO_MS) return;
    this.#lastOutputAt = now;
  }

  stateAt(now: number): LiveState {
    if (this.#reported === 'working') return { phase: 'working' };
    if (this.#reported === 'asking') return { phase: 'waiting', estimated: false, decision: true };
    if (this.#reported === 'finished') return { phase: 'waiting', estimated: false };
    if (this.#lastOutputAt === null) return { phase: 'starting' };
    return now - this.#lastOutputAt >= WAITING_AFTER_SILENCE_MS ? { phase: 'waiting', estimated: true } : { phase: 'working' };
  }
}
