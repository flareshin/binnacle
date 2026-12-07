import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChatAuth } from '../../shared/auth.ts';
import { MAX_CHAT_IMAGES, type ChatControls, type ChatImage, type ChatItem } from '../../shared/chat.ts';
import { AuthChip } from '../components/AuthChip.tsx';
import type { BinnacleApi, SessionState } from '../../shared/ipc.ts';
import { ChatCard, ToolGroupCard, type ChatCardActions } from './ChatCards.tsx';
import { ChatControlsBar } from './ChatControlsBar.tsx';
import { useFocusOnSignal } from '../useFocusOnSignal.ts';
import { attachmentProblem, chatRows, composerKeyAction, imageDataUrl, imageFromDataUrl } from './chatView.ts';

const ESTIMATED_ROW_PX = 72;
const AT_BOTTOM_SLACK_PX = 24;

interface ChatViewProps {
  api: BinnacleApi;
  sessionId: string;
  state: SessionState;
  auth: ChatAuth | undefined;
  controls: ChatControls | undefined;
  items: ChatItem[];
  visible: boolean;
  focusSignal: number;
}

export const AUTH_NOT_READ_TEXT = 'claude: sign-in not read yet';

export function ChatView({ api, sessionId, state, auth, controls, items, visible, focusSignal }: ChatViewProps) {
  const live = state.phase === 'starting' || state.phase === 'working' || state.phase === 'waiting';
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fullRef = useRef<HTMLDialogElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [draft, setDraft] = useState('');
  const [images, setImages] = useState<ChatImage[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [full, setFull] = useState<{ title: string; text: string } | null>(null);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => chatRows(items), [items]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ROW_PX,
    overscan: 6,
    getItemKey: (index) => rows[index]?.id ?? index,
  });

  const jumpToLatest = useCallback(() => {
    if (rows.length > 0) virtualizer.scrollToIndex(rows.length - 1, { align: 'end' });
  }, [rows.length, virtualizer]);

  useLayoutEffect(() => {
    if (atBottom && visible) jumpToLatest();
  }, [items, atBottom, visible, jumpToLatest]);

  useFocusOnSignal(focusSignal, visible, () => inputRef.current?.focus());

  useEffect(() => {
    if (full) fullRef.current?.showModal();
  }, [full]);

  const onScroll = () => {
    const element = scrollRef.current;
    if (element) setAtBottom(element.scrollHeight - element.scrollTop - element.clientHeight <= AT_BOTTOM_SLACK_PX);
  };

  const send = async () => {
    const text = draft;
    if (text.trim() === '' && images.length === 0) return;
    const accepted = await api.chatSend(sessionId, text, images);
    if (accepted) {
      setDraft('');
      setImages((current) => current.filter((image) => !images.includes(image)));
      setSendError(null);
      setAtBottom(true);
    } else setSendError('Not sent: the chat is not running or refused the message.');
  };

  const attachPasted = async (files: File[]) => {
    let attachedCount = images.length;
    for (const file of files) {
      const problem = attachmentProblem(file, attachedCount);
      const image = problem === null ? imageFromDataUrl(await readAsDataUrl(file)) : null;
      if (image === null) {
        setSendError(problem ?? 'Not attached: the image could not be read.');
        continue;
      }
      attachedCount += 1;
      setSendError(null);
      setImages((current) => (current.length < MAX_CHAT_IMAGES ? [...current, image] : current));
    }
  };

  const toggleGroup = (groupId: string) =>
    setOpenGroups((current) => {
      const next = new Set(current);
      if (!next.delete(groupId)) next.add(groupId);
      return next;
    });

  const actions: ChatCardActions = {
    permission: (itemId, choice) => void api.chatPermission(sessionId, itemId, choice),
    answer: (itemId, answers) => void api.chatAnswer(sessionId, itemId, answers),
    showFull: (title, text) => setFull({ title, text }),
  };

  return (
    <div className="chat-pane" hidden={!visible}>
      <div className="chat-header">
        <ChatControlsBar api={api} sessionId={sessionId} controls={controls} live={live} />
        {auth ? <AuthChip auth={auth} /> : <span className="chat-header-note">{AUTH_NOT_READ_TEXT}</span>}
      </div>
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll} role="log" aria-label="Chat messages" aria-live="polite">
        {items.length === 0 && <p className="chat-empty">{state.phase === 'starting' ? 'starting…' : 'Send a message to start.'}</p>}
        <div className="chat-rows" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const row = rows[virtualRow.index];
            if (!row) return null;
            return (
              <div key={virtualRow.key} data-index={virtualRow.index} ref={virtualizer.measureElement} className="chat-row" style={{ transform: `translateY(${virtualRow.start}px)` }}>
                {row.kind === 'tool_group' ? (
                  <ToolGroupCard calls={row.calls} open={openGroups.has(row.id)} onToggle={() => toggleGroup(row.id)} actions={actions} />
                ) : (
                  <ChatCard item={row.item} actions={actions} readOnly={!live} />
                )}
              </div>
            );
          })}
        </div>
      </div>
      {!atBottom && (
        <button type="button" className="jump-latest" onClick={() => {
          setAtBottom(true);
          jumpToLatest();
        }}>
          Jump to latest
        </button>
      )}
      {live ? (
        <div className="chat-composer">
          <textarea
            ref={inputRef}
            className="chat-input"
            aria-label="Message"
            placeholder="Message…"
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={(event) => {
              const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
              if (files.length > 0) void attachPasted(files);
            }}
            onKeyDown={(event) => {
              const action = composerKeyAction({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode });
              if (action === 'send') {
                event.preventDefault();
                void send();
              }
            }}
          />
          <div className="chat-composer-actions">
            <button type="button" className="btn-ui" onClick={() => void send()} disabled={draft.trim() === '' && images.length === 0}>
              Send
            </button>
            {state.phase === 'working' && (
              <button type="button" className="btn-ui" onClick={() => void api.chatStop(sessionId)}>
                Stop
              </button>
            )}
          </div>
          {images.length > 0 && (
            <ul className="chat-attachments" aria-label="Attached images">
              {images.map((image, index) => (
                <li key={`${index}-${image.data.length}`} className="chat-attachment">
                  <img src={imageDataUrl(image)} alt={`Attached image ${index + 1}`} />
                  <button type="button" className="icon-btn" aria-label={`Remove image ${index + 1}`} onClick={() => setImages((current) => current.filter((_, position) => position !== index))}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          {sendError && (
            <p className="inline-error" role="alert">
              {sendError}
            </p>
          )}
        </div>
      ) : (
        <p className="terminal-footer">{state.phase === 'ended' ? 'Chat ended' : 'Chat stopped'} · read-only</p>
      )}
      {full && (
        <dialog ref={fullRef} className="full-output" aria-label={full.title} onClose={() => setFull(null)}>
          <header className="full-output-header">
            <span>{full.title}</span>
            <form method="dialog">
              <button type="submit" className="btn-ui">
                Close
              </button>
            </form>
          </header>
          <pre className="full-output-text">{full.text}</pre>
        </dialog>
      )}
    </div>
  );
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}
