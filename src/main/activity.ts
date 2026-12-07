export const WAITING_AFTER_SILENCE_MS = 3000;
export const KEYSTROKE_ECHO_MS = 300;

export type LivePhase = 'starting' | 'working' | 'waiting';

export class ActivityEstimate {
  #lastOutputAt: number | null = null;
  #lastKeystrokeAt = Number.NEGATIVE_INFINITY;

  noteKeystroke(now: number): void {
    this.#lastKeystrokeAt = now;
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
