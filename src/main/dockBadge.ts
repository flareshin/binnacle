import type { ChatItem } from '../shared/chat.ts';
import { dockBadgeText, ownerWaitingCount } from '../shared/ownerAttention.ts';

export interface DockBadgeDeps {
  queueLength(): number;
  liveChatItems(): ReadonlyArray<readonly ChatItem[]>;
  terminalsAsking(): number;
  setBadge(text: string): void;
}

export function dockBadgeRefresher({ queueLength, liveChatItems, terminalsAsking, setBadge }: DockBadgeDeps): () => void {
  let shown: string | null = null;
  return () => {
    const text = dockBadgeText(ownerWaitingCount(queueLength(), liveChatItems(), terminalsAsking()));
    if (text === shown) return;
    shown = text;
    setBadge(text);
  };
}
