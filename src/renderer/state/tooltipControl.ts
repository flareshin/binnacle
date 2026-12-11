export const TIP_HOVER_DELAY_MS = 500;

const FOCUS_NAVIGATION_KEYS: ReadonlySet<string> = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

export interface PressedKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export function movesFocusByNavigation(pressed: PressedKey): boolean {
  return FOCUS_NAVIGATION_KEYS.has(pressed.key) && !pressed.ctrlKey && !pressed.metaKey && !pressed.altKey;
}

export interface TooltipSurface<Trigger> {
  triggerAt(target: unknown): Trigger | null;
  tipText(trigger: Trigger): string;
  isAttached(trigger: Trigger): boolean;
  isInsideTrigger(trigger: Trigger, target: unknown): boolean;
  open(trigger: Trigger, text: string): void;
  close(): void;
}

export interface TooltipTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

type PointerRest = 'moved' | 'resting-since-key' | 'resting-since-press';

export class TooltipControl<Trigger> {
  readonly #surface: TooltipSurface<Trigger>;
  readonly #timers: TooltipTimers;
  #shownFor: Trigger | null = null;
  #hoverTimer: unknown = null;
  #navigationKeyPending = false;
  #pointer: PointerRest = 'moved';

  constructor(surface: TooltipSurface<Trigger>, timers: TooltipTimers) {
    this.#surface = surface;
    this.#timers = timers;
  }

  pointerOver(target: unknown): void {
    if (this.#shownFor !== null && !this.#stillOver(this.#shownFor, target)) this.dismiss();
    this.#startHover(target);
  }

  pointerOut(nextTarget: unknown): void {
    if (this.#shownFor !== null && this.#stillOver(this.#shownFor, nextTarget)) return;
    this.dismiss();
  }

  pointerMove(target: unknown): void {
    const restedSinceKey = this.#pointer === 'resting-since-key';
    this.#pointer = 'moved';
    if (restedSinceKey && this.#shownFor === null) this.#startHover(target);
  }

  keyDown(pressed: PressedKey): void {
    this.#navigationKeyPending = movesFocusByNavigation(pressed);
    this.#pointer = 'resting-since-key';
  }

  pointerDown(): void {
    this.#navigationKeyPending = false;
    this.#pointer = 'resting-since-press';
    this.dismiss();
  }

  keyUp(): void {
    this.#navigationKeyPending = false;
  }

  focusIn(target: unknown, focusRingShown: boolean): void {
    const followsNavigationKey = this.#navigationKeyPending;
    this.#navigationKeyPending = false;
    const trigger = this.#surface.triggerAt(target);
    if (trigger !== null && focusRingShown && followsNavigationKey) this.#show(trigger);
  }

  dismiss(): void {
    this.#cancelHover();
    if (this.#shownFor === null) return;
    this.#shownFor = null;
    this.#surface.close();
  }

  #startHover(target: unknown): void {
    const trigger = this.#surface.triggerAt(target);
    if (trigger === null || trigger === this.#shownFor || this.#pointer !== 'moved') return;
    this.#cancelHover();
    this.#hoverTimer = this.#timers.set(() => this.#show(trigger), TIP_HOVER_DELAY_MS);
  }

  #show(trigger: Trigger): void {
    this.dismiss();
    const text = this.#surface.tipText(trigger);
    if (text === '' || !this.#surface.isAttached(trigger)) return;
    this.#surface.open(trigger, text);
    this.#shownFor = trigger;
  }

  #stillOver(trigger: Trigger, target: unknown): boolean {
    return this.#surface.isAttached(trigger) && this.#surface.isInsideTrigger(trigger, target);
  }

  #cancelHover(): void {
    if (this.#hoverTimer === null) return;
    this.#timers.clear(this.#hoverTimer);
    this.#hoverTimer = null;
  }
}
