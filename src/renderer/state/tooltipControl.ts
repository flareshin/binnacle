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
  scrollsWith(scroller: unknown, target: unknown): boolean;
  open(trigger: Trigger, text: string): void;
  close(): void;
}

export interface TooltipTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface PointerPosition {
  readonly x: number;
  readonly y: number;
}

export class TooltipControl<Trigger> {
  readonly #surface: TooltipSurface<Trigger>;
  readonly #timers: TooltipTimers;
  #shownFor: Trigger | null = null;
  #hoverTimer: unknown = null;
  #navigationKeyPending = false;
  #pointerRests = false;
  #pointerAt: PointerPosition | null = null;
  #pressedSinceEntering = false;
  #under: unknown = null;

  constructor(surface: TooltipSurface<Trigger>, timers: TooltipTimers) {
    this.#surface = surface;
    this.#timers = timers;
  }

  pointerOver(target: unknown, at: PointerPosition): void {
    this.#under = target;
    if (this.#shownFor !== null && !this.#stillOver(this.#shownFor, target)) this.dismiss();
    if (!this.#isWhereThePointerWas(at)) {
      this.#pressedSinceEntering = false;
      this.#startHover(target);
    } else if (!this.#pressedSinceEntering) {
      this.#pointerRests = true;
    }
  }

  pointerOut(nextTarget: unknown): void {
    if (this.#shownFor !== null && this.#stillOver(this.#shownFor, nextTarget)) return;
    this.dismiss();
  }

  pointerMove(target: unknown, at: PointerPosition): void {
    if (this.#isWhereThePointerWas(at)) return;
    this.#pointerAt = at;
    if (!this.#pointerRests) return;
    this.#pointerRests = false;
    if (this.#shownFor === null) this.#startHover(target);
  }

  keyDown(pressed: PressedKey): void {
    this.#navigationKeyPending = movesFocusByNavigation(pressed);
    this.#pointerRests = true;
  }

  pointerDown(at: PointerPosition): void {
    this.#navigationKeyPending = false;
    this.#pointerAt = at;
    this.#pressedSinceEntering = true;
    this.#pointerRests = false;
    this.dismiss();
  }

  scrolled(scroller: unknown): void {
    this.dismiss();
    if (!this.#surface.scrollsWith(scroller, this.#under)) return;
    this.#pressedSinceEntering = false;
    this.#pointerRests = true;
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

  #isWhereThePointerWas(at: PointerPosition): boolean {
    return this.#pointerAt !== null && this.#pointerAt.x === at.x && this.#pointerAt.y === at.y;
  }

  #startHover(target: unknown): void {
    const trigger = this.#surface.triggerAt(target);
    if (trigger === null || trigger === this.#shownFor || this.#pointerRests) return;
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
