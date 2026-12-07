export class FocusSignalTracker {
  #handled: number;

  constructor(signalAtMount: number) {
    this.#handled = signalAtMount;
  }

  shouldFocus(signal: number, visible: boolean): boolean {
    if (signal === this.#handled) return false;
    this.#handled = signal;
    return visible;
  }
}
