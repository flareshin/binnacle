import type { LastSelection } from '../shared/ipc.ts';
import type { StoredSelection } from './appStateStore.ts';

export interface KnownWorktree {
  id: string;
  path: string;
}

export interface KnownSession {
  id: string;
  worktreeId: string;
}

export function selectionToStore(worktreeId: string, sessionId: string | null, worktrees: readonly KnownWorktree[], sessions: readonly KnownSession[]): StoredSelection | null {
  const worktree = worktrees.find((candidate) => candidate.id === worktreeId);
  if (!worktree) return null;
  return { worktreePath: worktree.path, sessionId: tabIn(worktreeId, sessionId, sessions) };
}

export function restoredSelection(stored: StoredSelection | null, worktrees: readonly KnownWorktree[], sessions: readonly KnownSession[]): LastSelection {
  if (stored === null) return { kind: 'none' };
  const worktree = worktrees.find((candidate) => candidate.path === stored.worktreePath);
  if (!worktree) return { kind: 'none' };
  return { kind: 'restored', worktreeId: worktree.id, sessionId: tabIn(worktree.id, stored.sessionId, sessions) };
}

function tabIn(worktreeId: string, sessionId: string | null, sessions: readonly KnownSession[]): string | null {
  if (sessionId === null) return null;
  return sessions.some((session) => session.id === sessionId && session.worktreeId === worktreeId) ? sessionId : null;
}
