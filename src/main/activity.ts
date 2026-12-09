export const WAITING_AFTER_SILENCE_MS = 3000;
export const KEYSTROKE_ECHO_MS = 300;

export type LivePhase = 'starting' | 'working' | 'waiting';

const ESC = '\u001b';
const TERMINAL_REPORTS = new RegExp(
  `^(?:${ESC}\\[[?>=]?[\\d;]*\\$?[Rcynt]|${ESC}\\[\\?[\\d;]*u|${ESC}\\[[IO]|${ESC}P[^${ESC}]*${ESC}\\\\|${ESC}\\][^\u0007${ESC}]*(?:\u0007|${ESC}\\\\))+$`,
);

export function isOnlyTerminalReports(written: string): boolean {
  return TERMINAL_REPORTS.test(written);
}

export class ActivityEstimate {
  #lastOutputAt: number | null = null;
  #lastKeystrokeAt = Number.NEGATIVE_INFINITY;
  #ownerTyped = false;

  noteKeystroke(now: number): void {
    this.#lastKeystrokeAt = now;
  }

  noteWritten(written: string, now: number): void {
    this.noteKeystroke(now);
    if (!isOnlyTerminalReports(written)) this.#ownerTyped = true;
  }

  ownerTyped(): boolean {
    return this.#ownerTyped;
  }

  noteOutput(now: number): void {
    if (now - this.#lastKeystrokeAt <= KEYSTROKE_ECHO_MS) return;
    this.#lastOutputAt = now;
  }

  phaseAt(now: number): LivePhase {
    if (this.#lastOutputAt === null) return 'starting';
    return now - this.#lastOutputAt >= WAITING_AFTER_SILENCE_MS ? 'waiting' : 'working';
  }
}
