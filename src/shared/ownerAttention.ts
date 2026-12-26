import type { ChatItem } from './chat.ts';
import type { SessionState } from './ipc.ts';

const NO_BADGE = '';

export function isAwaitingOwner(item: ChatItem): boolean {
  return (item.kind === 'permission' && item.resolution === null) || (item.kind === 'question' && item.resolution === null);
}

export function asksInTerminal(state: SessionState): boolean {
  return state.phase === 'waiting' && state.decision === true;
}

export type CloseTabWarning = 'working' | 'awaiting_owner';

export function closeTabWarning(state: SessionState, items: readonly ChatItem[]): CloseTabWarning | null {
  if (state.phase === 'working') return 'working';
  if (asksInTerminal(state)) return 'awaiting_owner';
  if (state.phase === 'waiting' && items.some(isAwaitingOwner)) return 'awaiting_owner';
  return null;
}

export function ownerWaitingCount(queueLength: number, liveChatItems: ReadonlyArray<readonly ChatItem[]>, terminalsAsking: number): number {
  return queueLength + terminalsAsking + liveChatItems.filter((items) => items.some(isAwaitingOwner)).length;
}

export function dockBadgeText(count: number): string {
  return count > 0 ? String(count) : NO_BADGE;
}
