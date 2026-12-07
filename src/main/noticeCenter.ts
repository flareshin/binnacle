import { setTimeout as sleep } from 'node:timers/promises';
import type { Notice, NoticeTarget } from '../shared/notice.ts';
import type { Logger } from './log.ts';

export const SHOW_EVENT_TIMEOUT_MS = 3000;
const DELIVERY_NOT_CONFIRMED = 'the show event fired; whether macOS displayed it to the owner is not confirmed';

export interface NativeNotice {
  onShow(listener: () => void): void;
  onFailed(listener: (error: string) => void): void;
  onClick(listener: () => void): void;
  onClose(listener: () => void): void;
  show(): void;
}

export interface NoticeCenterDeps {
  supported(): boolean;
  create(text: string): NativeNotice;
  banner(notice: Notice): void;
  focus(target: NoticeTarget): void;
  log: Logger;
  showTimeoutMs?: number;
}

export type NoticePath = 'notification' | 'banner';

type ShowOutcome = { kind: 'show' } | { kind: 'failed'; error: string } | { kind: 'timeout' };

export class NoticeCenter {
  readonly #deps: NoticeCenterDeps;
  readonly #live = new Set<NativeNotice>();

  constructor(deps: NoticeCenterDeps) {
    this.#deps = deps;
  }

  get liveCount(): number {
    return this.#live.size;
  }

  sendWhereTheOwnerLooks(notice: Notice, windowFocused: boolean): Promise<NoticePath> {
    if (windowFocused) return Promise.resolve(this.#fallBack(notice, 'the window is focused'));
    return this.send(notice);
  }

  async send(notice: Notice): Promise<NoticePath> {
    const { log } = this.#deps;
    if (!this.#deps.supported()) return this.#fallBack(notice, 'notifications are not supported');

    const native = this.#deps.create(notice.text);
    this.#live.add(native);
    native.onClick(() => {
      this.#live.delete(native);
      log('notice.clicked', { text: notice.text, target: notice.target });
      this.#deps.focus(notice.target);
    });
    native.onClose(() => this.#live.delete(native));

    const outcome = await this.#showAndWait(native);
    if (outcome.kind === 'show') {
      log('notice.sent', { path: 'notification', text: notice.text, target: notice.target, note: DELIVERY_NOT_CONFIRMED });
      return 'notification';
    }
    this.#live.delete(native);
    const timeoutMs = this.#deps.showTimeoutMs ?? SHOW_EVENT_TIMEOUT_MS;
    return this.#fallBack(notice, outcome.kind === 'failed' ? `notification failed: ${outcome.error}` : `no show event within ${timeoutMs} ms`);
  }

  #showAndWait(native: NativeNotice): Promise<ShowOutcome> {
    const timeout = new AbortController();
    const settled = new Promise<ShowOutcome>((resolve) => {
      native.onShow(() => resolve({ kind: 'show' }));
      native.onFailed((error) => resolve({ kind: 'failed', error }));
      sleep(this.#deps.showTimeoutMs ?? SHOW_EVENT_TIMEOUT_MS, undefined, { signal: timeout.signal }).then(
        () => resolve({ kind: 'timeout' }),
        () => undefined,
      );
    });
    native.show();
    return settled.finally(() => timeout.abort());
  }

  #fallBack(notice: Notice, reason: string): NoticePath {
    this.#deps.log('notice.sent', { path: 'banner', reason, text: notice.text, target: notice.target });
    this.#deps.banner(notice);
    return 'banner';
  }
}
