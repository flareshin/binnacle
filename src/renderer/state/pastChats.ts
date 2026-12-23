import type { BinnacleApi, PastChatList } from '../../shared/ipc.ts';

export const PAST_CHATS_LABEL = 'Past chats';
export const PAST_CHATS_READING_TEXT = 'reading saved chats…';
export const NO_PAST_CHATS_TEXT = 'No saved chat for this worktree that is not already open.';
export const PAST_CHATS_OFF_TEXT = 'Saved chats are not read: binnacle and its sessions use different Claude config dirs.';
export const PAST_CHATS_NOTE = 'Claude sessions saved for this folder, newest first, including ones started outside binnacle. A chat opens as a tab with its history; Resume chat continues it. Do not resume a session that is still running somewhere else.';

const PAST_CHATS_UNANSWERED = 'binnacle did not answer';
export const PAST_CHAT_NOT_OPENED = 'binnacle could not open this chat. Try again.';

export function readPastChats(api: Pick<BinnacleApi, 'pastChats'>, worktreeId: string): Promise<PastChatList> {
  return api.pastChats(worktreeId).catch(() => ({ kind: 'failed', error: PAST_CHATS_UNANSWERED }));
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function agoText(then: number, now: number): string {
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)} h ago`;
  return `${Math.floor(elapsed / DAY_MS)} d ago`;
}

export function pastChatsStatus(list: PastChatList | null): string | null {
  if (list === null) return PAST_CHATS_READING_TEXT;
  if (list.kind === 'off') return PAST_CHATS_OFF_TEXT;
  if (list.kind === 'failed') return `Saved chats could not be read: ${list.error}`;
  return list.chats.length === 0 ? NO_PAST_CHATS_TEXT : null;
}
