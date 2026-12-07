export const TIP_HOVER_DELAY_MS = 500;

export interface TooltipSurface<Trigger> {
  triggerAt(target: unknown): Trigger | null;
  tipText(trigger: Trigger): string;
  isAttached(trigger: Trigger): boolean;
  isInsideTipOrTrigger(trigger: Trigger, target: unknown): boolean;
  open(trigger: Trigger, text: string): void;
  close(): void;
}

export interface TooltipTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export class TooltipControl<Trigger> {
  readonly #surface: TooltipSurface<Trigger>;
  readonly #timers: TooltipTimers;
  #shownFor: Trigger | null = null;
  #hoverTimer: unknown = null;

  constructor(surface: TooltipSurface<Trigger>, timers: TooltipTimers) {
    this.#surface = surface;
    this.#timers = timers;
  }

  pointerOver(target: unknown): void {
    if (this.#shownFor !== null && !this.#stillOver(this.#shownFor, target)) this.dismiss();
    const trigger = this.#surface.triggerAt(target);
    if (trigger === null || trigger === this.#shownFor) return;
    this.#cancelHover();
    this.#hoverTimer = this.#timers.set(() => this.#show(trigger), TIP_HOVER_DELAY_MS);
  }

  pointerOut(nextTarget: unknown): void {
    if (this.#shownFor !== null && this.#stillOver(this.#shownFor, nextTarget)) return;
    this.dismiss();
  }

  focusIn(target: unknown, keyboardFocus: boolean): void {
    const trigger = this.#surface.triggerAt(target);
    if (trigger !== null && keyboardFocus) this.#show(trigger);
  }

  dismiss(): void {
    this.#cancelHover();
    if (this.#shownFor === null) return;
    this.#shownFor = null;
    this.#surface.close();
  }

  #show(trigger: Trigger): void {
    this.dismiss();
    const text = this.#surface.tipText(trigger);
    if (text === '' || !this.#surface.isAttached(trigger)) return;
    this.#surface.open(trigger, text);
    this.#shownFor = trigger;
  }

  #stillOver(trigger: Trigger, target: unknown): boolean {
    return this.#surface.isAttached(trigger) && this.#surface.isInsideTipOrTrigger(trigger, target);
  }

  #cancelHover(): void {
    if (this.#hoverTimer === null) return;
    this.#timers.clear(this.#hoverTimer);
    this.#hoverTimer = null;
  }
}
