export interface WidthObserver {
  observe(element: Element): void;
  disconnect(): void;
}

export type CreateWidthObserver = (report: (width: number) => void) => WidthObserver;

export class ElementWidthTracker {
  readonly #createObserver: CreateWidthObserver;
  readonly #onWidth: (width: number) => void;
  #element: Element | null = null;
  #observer: WidthObserver | null = null;

  constructor(createObserver: CreateWidthObserver, onWidth: (width: number) => void) {
    this.#createObserver = createObserver;
    this.#onWidth = onWidth;
  }

  readonly attach = (element: Element | null): void => {
    if (element === this.#element) return;
    this.#observer?.disconnect();
    this.#observer = null;
    this.#element = element;
    if (element === null) return;
    this.#observer = this.#createObserver(this.#onWidth);
    this.#observer.observe(element);
  };
}
