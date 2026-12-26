import { sessionOnScreen } from '../shared/onScreen.ts';
import { awaitsApproval, type GateView, type Verdict } from '../shared/gate.ts';
import type { SessionState } from '../shared/ipc.ts';
import { asksInTerminal } from '../shared/ownerAttention.ts';
import type { KeelUpdateResult } from '../shared/keelSetup.ts';
import { keelUpdateNoticeText, needsFixesNoticeText, passNoticeText, waitingNoticeText, type Notice, type WaitingKind } from '../shared/notice.ts';

export const WAITING_NOTICE_COOLDOWN_MS = 60_000;

export interface SessionStateEvent {
  sessionId: string;
  worktreeId: string;
  worktreeName: string;
  state: SessionState;
  awaitsDecision: boolean;
  onScreen: boolean;
  windowFocused: boolean;
  ownerTyped: boolean;
  now: number;
}

export function sessionIsOnScreen(sessionId: string, selectedSessionId: string | null, windowFocused: boolean): boolean {
  return sessionOnScreen(selectedSessionId, windowFocused) === sessionId;
}

export interface ChimeQuestion {
  windowFocused: boolean;
  state: SessionState;
  noticeSound: boolean;
}

export function chimesInApp({ windowFocused, state, noticeSound }: ChimeQuestion): boolean {
  return windowFocused && noticeSound && isExactWaiting(state);
}

export class WaitingNotices {
  readonly #inWaitingEpisode = new Set<string>();
  readonly #askedInEpisode = new Set<string>();
  readonly #lastNotice = new Map<string, { at: number; kind: WaitingKind }>();
  readonly #ranATurn = new Set<string>();
  readonly #waitedSinceStart = new Set<string>();

  onState(event: SessionStateEvent): Notice | null {
    const { sessionId, worktreeId, state, now } = event;
    if (event.onScreen) this.#lastNotice.delete(sessionId);
    if (state.phase === 'working') this.#ranATurn.add(sessionId);
    if (state.phase === 'starting') this.#forgetRun(sessionId);
    if (state.phase !== 'waiting') {
      this.#inWaitingEpisode.delete(sessionId);
      this.#askedInEpisode.delete(sessionId);
      return null;
    }
    const asksNow = asksInTerminal(state) && !this.#askedInEpisode.has(sessionId);
    if (asksNow) this.#askedInEpisode.add(sessionId);
    if (this.#inWaitingEpisode.has(sessionId) && !asksNow) return null;
    this.#inWaitingEpisode.add(sessionId);
    const firstWaitSinceStart = !this.#waitedSinceStart.has(sessionId);
    this.#waitedSinceStart.add(sessionId);
    if (event.onScreen) return null;
    const kind = this.#waitingKind(event);
    if (event.windowFocused && cameUpReady(state, kind, firstWaitSinceStart && !event.ownerTyped)) return null;
    if (this.#coolingDown(sessionId, kind, now)) return null;
    this.#lastNotice.set(sessionId, { at: now, kind });
    return { text: waitingNoticeText(event.worktreeName, kind), target: { kind: 'session', worktreeId, sessionId }, goesWhenViewed: true };
  }

  #forgetRun(sessionId: string): void {
    this.#ranATurn.delete(sessionId);
    this.#waitedSinceStart.delete(sessionId);
  }

  #coolingDown(sessionId: string, kind: WaitingKind, now: number): boolean {
    const last = this.#lastNotice.get(sessionId);
    if (last === undefined || now - last.at >= WAITING_NOTICE_COOLDOWN_MS) return false;
    const decisionAfterOtherNotice = kind === 'decision' && last.kind !== 'decision';
    return !decisionAfterOtherNotice;
  }

  #waitingKind({ sessionId, state, awaitsDecision }: SessionStateEvent): WaitingKind {
    if (awaitsDecision) return 'decision';
    return isExactWaiting(state) && this.#ranATurn.has(sessionId) ? 'finished_turn' : 'waiting';
  }
}

function cameUpReady(state: SessionState, kind: WaitingKind, quietBeforeAnyInput: boolean): boolean {
  if (kind !== 'waiting') return false;
  return isExactWaiting(state) || quietBeforeAnyInput;
}

function isExactWaiting(state: SessionState): boolean {
  return state.phase === 'waiting' && !state.estimated;
}

export class KeelUpdateNotices {
  #announcedOriginCommit: string | null = null;

  onUpdateRead(update: KeelUpdateResult, updateButtonUsable: boolean): Notice | null {
    if (update.kind !== 'available' || update.latest === this.#announcedOriginCommit) return null;
    this.#announcedOriginCommit = update.latest;
    return { text: keelUpdateNoticeText(update.head, update.latest, updateButtonUsable), target: { kind: 'keel_setup' } };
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
