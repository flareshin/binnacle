export const SHELL_BUSY_READ_GAP_MS = 2000;

export class ShellBusyWatch {
  #activitySinceRead = true;
  #reading = false;
  #lastReadAt = Number.NEGATIVE_INFINITY;

  noteActivity(): void {
    this.#activitySinceRead = true;
  }

  readIsDue(now: number, busy: boolean): boolean {
    if (this.#reading || now - this.#lastReadAt < SHELL_BUSY_READ_GAP_MS) return false;
    return this.#activitySinceRead || busy;
  }

  readStarted(now: number): void {
    this.#reading = true;
    this.#activitySinceRead = false;
    this.#lastReadAt = now;
  }

  readFinished(): void {
    this.#reading = false;
  }
}
