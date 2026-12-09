import type { ChatItem } from '../../shared/chat.ts';
import type { ProjectView, SessionPhase, SessionView } from '../../shared/ipc.ts';
import { isAwaitingOwner } from '../../shared/ownerAttention.ts';

export { UNSEEN_MARK } from '../../shared/statusMarks.ts';
export const UNSEEN_TEXT = 'unseen';
export const ESTIMATED_WAITING_TEXT = 'waiting for input (estimated)';
export const UNSEEN_WORKTREE_TEXT = 'has an unseen session';
export const COLLAPSED_UNSEEN_TEXT = 'a worktree in this project has an unseen session';
export const NO_SESSION_NEEDS_YOU_TEXT = 'No other session needs you: no open card, unseen session or refused start.';

const OUTCOME_PHASES: ReadonlySet<SessionPhase> = new Set(['ended', 'error', 'refused', 'stopped']);

export interface UnseenSessions {
  ids: ReadonlySet<string>;
  lastPhases: ReadonlyMap<string, SessionPhase>;
}

export type UnseenEvent =
  | { kind: 'state'; sessionId: string; phase: SessionPhase; onScreenSessionId: string | null }
  | { kind: 'listed'; sessions: readonly SessionView[] }
  | { kind: 'viewed'; sessionId: string };

export const NO_UNSEEN_IDS: ReadonlySet<string> = new Set();
export const NOTHING_UNSEEN: UnseenSessions = { ids: NO_UNSEEN_IDS, lastPhases: new Map() };

export function unseenAfter(current: UnseenSessions, event: UnseenEvent): UnseenSessions {
  if (event.kind === 'viewed') return withoutUnseen(current, event.sessionId);
  if (event.kind === 'listed') return withListedPhases(current, event.sessions);
  const previous = current.lastPhases.get(event.sessionId);
  const lastPhases = new Map(current.lastPhases).set(event.sessionId, event.phase);
  const missed = asksForALook(previous, event.phase) && event.sessionId !== event.onScreenSessionId;
  return { ids: missed ? new Set(current.ids).add(event.sessionId) : current.ids, lastPhases };
}

export function sessionOnScreen(activeSessionId: string | null, windowFocused: boolean): string | null {
  return windowFocused ? activeSessionId : null;
}

function asksForALook(previous: SessionPhase | undefined, next: SessionPhase): boolean {
  if (next === 'waiting') return previous === 'working';
  return OUTCOME_PHASES.has(next) && previous !== next;
}

function withListedPhases(current: UnseenSessions, sessions: readonly SessionView[]): UnseenSessions {
  const unknown = sessions.filter((session) => !current.lastPhases.has(session.id));
  if (unknown.length === 0) return current;
  const lastPhases = new Map(current.lastPhases);
  for (const session of unknown) lastPhases.set(session.id, session.state.phase);
  return { ...current, lastPhases };
}

function withoutUnseen(current: UnseenSessions, sessionId: string): UnseenSessions {
  if (!current.ids.has(sessionId)) return current;
  const ids = new Set(current.ids);
  ids.delete(sessionId);
  return { ...current, ids };
}

export type NeedReason = 'decision' | 'unseen' | 'refused';

const NEED_ORDER: readonly NeedReason[] = ['decision', 'unseen', 'refused'];

export interface SessionNeedingYou {
  session: SessionView;
  reason: NeedReason;
}

export function sessionsNeedingYou(projects: readonly ProjectView[], sessions: readonly SessionView[], chatItems: Readonly<Record<string, readonly ChatItem[]>>, unseen: ReadonlySet<string>): SessionNeedingYou[] {
  const worktreeOrder = projects.flatMap((project) => project.worktrees.map((worktree) => worktree.id));
  const listed = sessions.filter((session) => worktreeOrder.includes(session.worktreeId));
  const byWorktree = (first: SessionView, second: SessionView) => worktreeOrder.indexOf(first.worktreeId) - worktreeOrder.indexOf(second.worktreeId);
  const needing = [...listed].sort(byWorktree).flatMap((session): SessionNeedingYou[] => {
    const reason = needReason(session, chatItems[session.id] ?? [], unseen);
    return reason === null ? [] : [{ session, reason }];
  });
  return NEED_ORDER.flatMap((reason) => needing.filter((need) => need.reason === reason));
}

export function nextSessionNeedingYou(needing: readonly SessionNeedingYou[], activeSessionId: string | null): SessionNeedingYou | null {
  if (needing.length === 0) return null;
  const next = needing[(needing.findIndex((need) => need.session.id === activeSessionId) + 1) % needing.length]!;
  return next.session.id === activeSessionId ? null : next;
}

export function needText({ session, reason }: SessionNeedingYou): string {
  const phase = session.state.phase;
  if (reason === 'decision') return 'needs your decision';
  if (reason === 'refused') return phase === 'stopped' ? 'stopped by settings watcher' : 'refused at start';
  if (session.state.phase === 'waiting') return session.state.estimated ? `${ESTIMATED_WAITING_TEXT}, ${UNSEEN_TEXT}` : 'finished a turn, unseen';
  if (phase === 'ended') return 'ended, unseen';
  if (phase === 'error') return 'error, unseen';
  return UNSEEN_TEXT;
}

function needReason(session: SessionView, items: readonly ChatItem[], unseen: ReadonlySet<string>): NeedReason | null {
  if (session.state.phase === 'waiting' && items.some(isAwaitingOwner)) return 'decision';
  if (session.state.phase === 'refused' || session.state.phase === 'stopped') return 'refused';
  return unseen.has(session.id) ? 'unseen' : null;
}

export function anyUnseen(sessions: readonly SessionView[], unseen: ReadonlySet<string>): boolean {
  return sessions.some((session) => unseen.has(session.id));
}
