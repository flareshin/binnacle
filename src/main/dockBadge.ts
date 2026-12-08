import type { ChatItem } from '../shared/chat.ts';
import { dockBadgeText, ownerWaitingCount } from '../shared/ownerAttention.ts';

export interface DockBadgeDeps {
  queueLength(): number;
  liveChatItems(): ReadonlyArray<readonly ChatItem[]>;
  setBadge(text: string): void;
}

export function dockBadgeRefresher({ queueLength, liveChatItems, setBadge }: DockBadgeDeps): () => void {
  let shown: string | null = null;
  return () => {
    const text = dockBadgeText(ownerWaitingCount(queueLength(), liveChatItems()));
    if (text === shown) return;
    shown = text;
    setBadge(text);
  };
}
