import { awaitsApproval, type GateView, type Verdict } from '../shared/gate.ts';
import type { SessionState } from '../shared/ipc.ts';
import type { KeelUpdateResult } from '../shared/keelSetup.ts';
import { keelUpdateNoticeText, needsFixesNoticeText, passNoticeText, waitingNoticeText, type Notice } from '../shared/notice.ts';

export const WAITING_NOTICE_COOLDOWN_MS = 60_000;

export interface SessionStateEvent {
  sessionId: string;
  worktreeId: string;
  worktreeName: string;
  state: SessionState;
  windowFocused: boolean;
  now: number;
}

export class WaitingNotices {
  readonly #inWaitingEpisode = new Set<string>();
  readonly #lastNoticeAt = new Map<string, number>();

  onState(event: SessionStateEvent): Notice | null {
    const { sessionId, worktreeId, state, now } = event;
    if (state.phase !== 'waiting') {
      this.#inWaitingEpisode.delete(sessionId);
      return null;
    }
    if (this.#inWaitingEpisode.has(sessionId)) return null;
    this.#inWaitingEpisode.add(sessionId);
    if (event.windowFocused) return null;
    const last = this.#lastNoticeAt.get(sessionId);
    if (last !== undefined && now - last < WAITING_NOTICE_COOLDOWN_MS) return null;
    this.#lastNoticeAt.set(sessionId, now);
    return { text: waitingNoticeText(event.worktreeName), target: { kind: 'session', worktreeId, sessionId } };
  }
}

export class KeelUpdateNotices {
  #announcedOriginCommit: string | null = null;

  onUpdateRead(update: KeelUpdateResult): Notice | null {
    if (update.kind !== 'available' || update.latest === this.#announcedOriginCommit) return null;
    this.#announcedOriginCommit = update.latest;
    return { text: keelUpdateNoticeText(update.head, update.latest), target: { kind: 'keel_setup' } };
  }
}

export class VerdictNotices {
  readonly #primedWorktrees = new Set<string>();
  readonly #verdictByRepoChain = new Map<string, Verdict>();

  onGateView(view: GateView): Notice | null {
    if (view.show.kind !== 'read') return null;
    const firstRead = !this.#primedWorktrees.has(view.worktreeId);
    this.#primedWorktrees.add(view.worktreeId);
    const chain = view.show.chain;
    if (chain === null) return null;
    const key = `${chain.repo}\u0000${chain.id}`;
    const previous = this.#verdictByRepoChain.get(key);
    this.#verdictByRepoChain.set(key, chain.verdict);
    if (firstRead || previous === chain.verdict) return null;

    const target = { kind: 'gate' as const, worktreeId: view.worktreeId };
    if (chain.verdict === 'NEEDS_FIXES') return { text: needsFixesNoticeText(chain.repo, chain.id), target };
    if (awaitsApproval(chain)) return { text: passNoticeText(chain.repo, chain.id), target };
    return null;
  }
}
