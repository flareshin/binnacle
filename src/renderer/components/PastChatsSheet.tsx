import { useEffect, useState } from 'react';
import type { BinnacleApi, PastChatList, SessionView, WorktreeView } from '../../shared/ipc.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { agoText, PAST_CHATS_LABEL, PAST_CHATS_NOTE, pastChatsStatus } from '../state/pastChats.ts';
import { initialFocus, Sheet } from './Sheet.tsx';

interface PastChatsSheetProps {
  api: BinnacleApi;
  worktree: WorktreeView;
  now: number;
  onOpened: (session: SessionView) => void;
  onDone: () => void;
}

export function PastChatsSheet({ api, worktree, now, onOpened, onDone }: PastChatsSheetProps) {
  const [list, setList] = useState<PastChatList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void api.pastChats(worktree.id).then((read) => {
      if (current) setList(read);
    });
    return () => {
      current = false;
    };
  }, [api, worktree.id]);

  const open = async (sessionId: string) => {
    setOpening(sessionId);
    const result = await api.openPastChat(worktree.id, sessionId);
    setOpening(null);
    if (result.ok) onOpened(result.session);
    else setError(result.error);
  };

  return (
    <Sheet title={`${PAST_CHATS_LABEL} · ${withUnseenEscaped(worktree.branch ?? worktree.path)}`} onDismiss={onDone}>
      <PastChatsList list={list} now={now} opening={opening} onOpen={(sessionId) => void open(sessionId)} />
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="sheet-actions">
        <button type="button" className="btn-ui" {...initialFocus()} onClick={onDone}>
          Close
        </button>
      </div>
    </Sheet>
  );
}

export function PastChatsList({ list, now, opening, onOpen }: { list: PastChatList | null; now: number; opening: string | null; onOpen: (sessionId: string) => void }) {
  const status = pastChatsStatus(list);
  if (status !== null || list?.kind !== 'read') return <p className="sheet-text">{status}</p>;
  return (
    <>
      <p className="sheet-text">{PAST_CHATS_NOTE}</p>
      <ul className="past-chats" aria-label={PAST_CHATS_LABEL}>
        {list.chats.map((chat) => (
          <li key={chat.sessionId}>
            <button type="button" className="past-chat" disabled={opening !== null} onClick={() => onOpen(chat.sessionId)}>
              <span className="past-chat-title">{chat.title}</span>
              <span className="past-chat-when">{agoText(chat.lastModified, now)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
