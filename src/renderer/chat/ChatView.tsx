import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PROGRESS_FILE_ENV } from '../../shared/progress.ts';
import { reviewPromptsByReply } from '../state/taskFlow.ts';
import { draftWithNote, type DraftNote } from '../state/diffNote.ts';
import type { ChatAuth } from '../../shared/auth.ts';
import { NEW_CONVERSATION_REFUSED, startsNewConversation, USAGE_TOOLTIP, usageText, type ChatControls, type ChatImage, type ChatItem, type ChatUsage, type QueuedChoice } from '../../shared/chat.ts';
import { AuthChip } from '../components/AuthChip.tsx';
import { describedTip } from '../components/Tooltip.tsx';
import type { BinnacleApi, SessionState } from '../../shared/ipc.ts';
import { ChatCard, ToolGroupCard, type ChatCardActions, type ChatCardView, type FindHit } from './ChatCards.tsx';
import { ChatControlsBar } from './ChatControlsBar.tsx';
import { ChatFindBar } from './ChatFindBar.tsx';
import { callsHoldingQuery, matchingRowIndexes } from './chatSearch.ts';
import { ComposerMenu, composerOptionId, type ComposerMenuOption } from './ComposerMenu.tsx';
import { applyPick, commandDetail, commandInsert, composerTrigger, fileInsert, fileMenuNote, matchingCommands, matchingFiles, isWholeCommandTyped } from './composerMenu.ts';
import { steppedIndex } from '../state/palette.ts';
import type { WorktreeFiles } from '../../shared/worktreeFiles.ts';
import { useFocusOnSignal } from '../useFocusOnSignal.ts';
import { attachmentProblem, chatRows, composerKeyAction, draftsOfOpenQuestions, elapsedText, emptyChatText, imageDataUrl, imageFromDataUrl, imagesAfterSend, startTicking, draftAfterWithdraw, messageLengthRefusal, textAfterSend, withAnswerDraft, withAnswerPick, withdrawnImagesText, CODEX_IMAGE_REFUSAL, CODEX_LIMITS_TEXT, CODEX_MODE_NOTE, codexSendRefusal, showsStop, composerPlaceholder, followingAfterItems, followingAfterScroll, idsAwaitingOwnerInView, idsSettled, jumpPill, rowAwaitingOwnerOutside, startAnswerHold, workingText, type ChatAgent, type AnswerDrafts, type AnswerPicks, type EndFollowing, type JumpPill } from './chatView.ts';

const ESTIMATED_ROW_PX = 72;

interface ChatViewProps {
  api: BinnacleApi;
  sessionId: string;
  agent: ChatAgent;
  worktreeId: string;
  state: SessionState;
  auth: ChatAuth | undefined;
  controls: ChatControls | undefined;
  usage: ChatUsage | undefined;
  resumable: boolean;
  resumeRefusal?: string | null;
  onResume: () => void;
  items: ChatItem[];
  visible: boolean;
  focusSignal: number;
  findSignal: number;
  draftNote: DraftNote | null;
  panelId?: string;
  tabId?: string;
}

export const AUTH_NOT_READ_TEXT = 'claude: sign-in not read yet';
export const RESUME_CHAT_LABEL = 'Resume chat';

export function ChatView({ api, sessionId, agent, worktreeId, state, auth, controls, usage, resumable, resumeRefusal = null, onResume, items, visible, focusSignal, findSignal, draftNote, panelId, tabId }: ChatViewProps) {
  const live = state.phase === 'starting' || state.phase === 'working' || state.phase === 'waiting';
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fullRef = useRef<HTMLDialogElement>(null);
  const [following, setFollowing] = useState<EndFollowing>('following');
  const lastScrollTop = useRef(0);
  const [draft, setDraft] = useState('');
  const [images, setImages] = useState<ChatImage[]>([]);
  const attachedCount = useRef(0);
  attachedCount.current = images.length;
  const [sendError, setSendError] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [full, setFull] = useState<{ title: string; text: string } | null>(null);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
  const [openCalls, setOpenCalls] = useState<ReadonlySet<string>>(new Set());
  const [answerDrafts, setAnswerDrafts] = useState<AnswerDrafts>(new Map());
  const [answerPicks, setAnswerPicks] = useState<AnswerPicks>(new Map());
  const rows = useMemo(() => chatRows(items), [items]);

  useEffect(() => setAnswerDrafts((current) => draftsOfOpenQuestions(current, items)), [items]);
  useEffect(() => setAnswerPicks((current) => draftsOfOpenQuestions(current, items)), [items]);

  const menuId = useId();
  const [caret, setCaret] = useState(0);
  const caretAfterPick = useRef<number | null>(null);
  const [menuClosedForDraft, setMenuClosedForDraft] = useState<string | null>(null);
  const [menuIndex, setMenuIndex] = useState(0);
  const [files, setFiles] = useState<WorktreeFiles | null>(null);
  const trigger = useMemo(() => (menuClosedForDraft === draft ? null : composerTrigger(draft, caret)), [draft, caret, menuClosedForDraft]);
  const fileMenuOpen = trigger?.kind === 'file';
  const commands = controls?.commands;
  const menuOptions = useMemo((): ComposerMenuOption[] => {
    if (trigger === null) return [];
    if (trigger.kind === 'command') return matchingCommands(commands ?? [], trigger.query).map((command) => ({ key: command.name, label: `/${command.name}`, detail: commandDetail(command), insert: commandInsert(command.name) }));
    return matchingFiles(files?.kind === 'read' ? files.files : [], trigger.query).map((file) => ({ key: file, label: file, detail: '', insert: fileInsert(file) }));
  }, [trigger, commands, files]);
  const menuNote = fileMenuOpen ? fileMenuNote(files, menuOptions.length) : null;
  const menuOpen = menuOptions.length > 0;
  const activeOption = menuOptions[Math.min(menuIndex, menuOptions.length - 1)];

  useEffect(() => {
    if (!fileMenuOpen) return;
    let stale = false;
    setFiles(null);
    void api.worktreeFiles(worktreeId).then(
      (read) => {
        if (!stale) setFiles(read);
      },
      () => {
        if (!stale) setFiles({ kind: 'failed', error: 'the request did not complete' });
      },
    );
    return () => {
      stale = true;
    };
  }, [fileMenuOpen, api, worktreeId]);

  useEffect(() => setMenuIndex(0), [trigger?.kind, trigger?.query]);

  useLayoutEffect(() => {
    if (caretAfterPick.current === null) return;
    inputRef.current?.setSelectionRange(caretAfterPick.current, caretAfterPick.current);
    caretAfterPick.current = null;
  }, [draft]);

  const pick = (option: ComposerMenuOption | undefined) => {
    if (!option || trigger === null) return;
    const picked = applyPick(draft, trigger, option.insert);
    caretAfterPick.current = picked.caret;
    setDraft(picked.draft);
    setCaret(picked.caret);
  };

  const canInsertDraft = draft === '' && !sending;
  const insertPrompt = (text: string) => {
    if (!canInsertDraft || sendingRef.current) return;
    setDraft(text);
    setCaret(text.length);
    inputRef.current?.focus();
  };

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findPosition, setFindPosition] = useState(0);
  const [findSteps, setFindSteps] = useState(0);
  const hits = useMemo(() => (findOpen ? matchingRowIndexes(rows, findQuery) : []), [findOpen, rows, findQuery]);
  const currentHit = hits[Math.min(findPosition, hits.length - 1)];
  const currentHitRow = currentHit === undefined ? undefined : rows[currentHit];
  const findHit = useMemo((): FindHit | null => (currentHitRow === undefined ? null : { query: findQuery, callIds: new Set(callsHoldingQuery(currentHitRow, findQuery)) }), [currentHitRow, findQuery]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ROW_PX,
    overscan: 6,
    getItemKey: (index) => rows[index]?.id ?? index,
  });

  const [settleCount, setSettleCount] = useState(0);
  const [releasedSettleCount, setReleasedSettleCount] = useState(0);
  const answersHeld = settleCount !== releasedSettleCount;
  useEffect(() => startAnswerHold(() => setReleasedSettleCount(settleCount)), [settleCount]);

  const [readItems, setReadItems] = useState(items);
  if (items !== readItems) {
    setReadItems(items);
    setFollowing(followingAfterItems(following, readItems, items, idsAwaitingOwnerInView(chatRows(readItems), virtualizer.calculateRange())));
    if (idsSettled(readItems, items).length > 0) setSettleCount(settleCount + 1);
  }

  const jumpToLatest = useCallback(() => {
    if (rows.length > 0) virtualizer.scrollToIndex(rows.length - 1, { align: 'end' });
  }, [rows.length, virtualizer]);

  useLayoutEffect(() => {
    if (following === 'following' && visible) jumpToLatest();
  }, [items, following, visible, jumpToLatest]);

  const keepEndInView = useEffectEvent(() => {
    if (following === 'following' && visible) jumpToLatest();
  });
  useEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => keepEndInView());
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pill = jumpPill(following, rowAwaitingOwnerOutside(rows, virtualizer.calculateRange()));
  const followPill = (followed: JumpPill) => {
    if (followed.rowIndex !== null) {
      setFollowing('held');
      virtualizer.scrollToIndex(followed.rowIndex, { align: 'center' });
      return;
    }
    setFollowing('following');
    jumpToLatest();
  };

  useFocusOnSignal(focusSignal, visible, () => inputRef.current?.focus());
  const noteSequence = draftNote?.sequence ?? 0;
  const takeNote = useEffectEvent(() => {
    if (draftNote === null) return;
    setDraft((current) => draftWithNote(current, draftNote.text));
    inputRef.current?.focus();
  });
  useEffect(() => takeNote(), [noteSequence]);
  useFocusOnSignal(findSignal, visible, () => setFindOpen(true));

  useEffect(() => {
    if (currentHit === undefined) return;
    const row = rows[currentHit];
    if (row?.kind === 'tool_group') setOpenGroups((current) => new Set(current).add(row.id));
    if (findHit !== null) setOpenCalls((current) => withIds(current, [...findHit.callIds]));
    setFollowing('stopped');
    virtualizer.scrollToIndex(currentHit, { align: 'center' });
  }, [currentHit, findQuery, findSteps]);

  const closeFind = () => {
    setFindOpen(false);
    inputRef.current?.focus();
  };

  useEffect(() => {
    if (full) fullRef.current?.showModal();
  }, [full]);

  const onScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const reading = { top: element.scrollTop, distanceFromEnd: element.scrollHeight - element.scrollTop - element.clientHeight };
    const previousTop = lastScrollTop.current;
    lastScrollTop.current = reading.top;
    setFollowing((current) => followingAfterScroll(current, previousTop, reading));
  };

  const send = async () => {
    const text = draft;
    const submittedImages = images;
    if (sendingRef.current || (text.trim() === '' && submittedImages.length === 0)) return;
    if (startsNewConversation(text)) {
      setSendError(NEW_CONVERSATION_REFUSED);
      return;
    }
    const tooLong = messageLengthRefusal(text);
    if (tooLong !== null) {
      setSendError(tooLong);
      return;
    }
    const busy = codexSendRefusal(agent, state.phase, items);
    if (busy !== null) {
      setSendError(busy);
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setDraft('');
    setCaret(0);
    setImages([]);
    const accepted = await api.chatSend(sessionId, text, submittedImages).catch((error: unknown) => {
      console.warn(`chat send failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    });
    sendingRef.current = false;
    setSending(false);
    setDraft((current) => textAfterSend(text, current, accepted));
    setImages((current) => imagesAfterSend(submittedImages, current, accepted));
    if (accepted) {
      setSendError(null);
      setFollowing('following');
    } else setSendError('Not sent: the chat did not take the message.');
  };

  const attachPasted = async (files: File[]) => {
    if (agent === 'codex') {
      setSendError(CODEX_IMAGE_REFUSAL);
      return;
    }
    for (const file of files) {
      const refusal = attachmentProblem(file, attachedCount.current);
      const image = refusal === null ? imageFromDataUrl(await readAsDataUrl(file)) : null;
      const problem = refusal ?? (image === null ? 'Not attached: the image could not be read.' : attachmentProblem(file, attachedCount.current));
      if (image === null || problem !== null) {
        setSendError(problem);
        continue;
      }
      attachedCount.current += 1;
      setSendError(null);
      setImages((current) => [...current, image]);
    }
  };

  const chooseQueued = async (itemId: string, choice: QueuedChoice) => {
    const item = items.find((candidate) => candidate.id === itemId);
    const done = await api.chatQueued(sessionId, itemId, choice);
    if (!done || choice !== 'withdraw' || item?.kind !== 'message') return;
    setDraft((current) => draftAfterWithdraw(item, current));
    if (item.imageCount !== undefined) setSendError(withdrawnImagesText(item.imageCount));
    inputRef.current?.focus();
  };

  const toggleGroup = (groupId: string) => setOpenGroups((current) => toggledId(current, groupId));

  const actions: ChatCardActions = {
    permission: (itemId, choice) => void api.chatPermission(sessionId, itemId, choice),
    answer: (itemId, answers) => void api.chatAnswer(sessionId, itemId, answers),
    queued: (itemId, choice) => void chooseQueued(itemId, choice),
    showFull: (title, text) => setFull({ title, text }),
  };

  const cardView: ChatCardView = {
    answersHeld,
    reviewPrompts: useMemo(() => reviewPromptsByReply(items), [items]),
    openCalls,
    toggleCall: (callId) => setOpenCalls((current) => toggledId(current, callId)),
    findHit,
    answerDrafts,
    setAnswerDraft: (itemId, index, value) => setAnswerDrafts((current) => withAnswerDraft(current, itemId, index, value)),
    answerPicks,
    toggleAnswerPick: (itemId, index, label) => setAnswerPicks((current) => withAnswerPick(current, itemId, index, label)),
  };

  return (
    <div className="chat-pane" hidden={!visible} id={panelId} role={panelId === undefined ? undefined : 'tabpanel'} aria-labelledby={tabId}>
      {findOpen && (
        <ChatFindBar
          query={findQuery}
          position={Math.min(findPosition, Math.max(hits.length - 1, 0))}
          count={hits.length}
          focusSignal={findSignal}
          onQuery={(query) => {
            setFindQuery(query);
            setFindPosition(0);
          }}
          onStep={(step) => {
            setFindPosition((current) => steppedIndex(Math.min(current, hits.length - 1), hits.length, step));
            setFindSteps((count) => count + 1);
          }}
          onClose={closeFind}
        />
      )}
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll} role="log" aria-label="Chat messages" aria-live="polite">
        {items.length === 0 && (
          agent === 'codex' && state.phase === 'waiting' ? (
            <CodexWelcome canInsert={canInsertDraft} onInsert={insertPrompt} />
          ) : (
            <p className="chat-empty">{emptyChatText(state.phase, resumable, agent)}</p>
          )
        )}
        <div className="chat-rows" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const row = rows[virtualRow.index];
            if (!row) return null;
            return (
              <div key={virtualRow.key} data-index={virtualRow.index} ref={virtualizer.measureElement} className={`chat-row${virtualRow.index === currentHit ? ' chat-row-current' : hits.includes(virtualRow.index) ? ' chat-row-match' : ''}`} style={{ transform: `translateY(${virtualRow.start}px)` }}>
                {row.kind === 'tool_group' ? (
                  <ToolGroupCard calls={row.calls} open={openGroups.has(row.id)} onToggle={() => toggleGroup(row.id)} actions={actions} view={cardView} />
                ) : (
                  <ChatCard item={row.item} actions={actions} view={cardView} readOnly={!live} />
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="chat-dock">
        {pill !== null && (
          <button type="button" className="jump-latest" onClick={() => followPill(pill)}>
            {pill.text}
          </button>
        )}
        {state.phase === 'working' && <WorkingStatus agent={agent} />}
        {live ? (
          <div className="chat-composer">
            <div className="chat-box">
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
              {(menuOpen || menuNote !== null) && (
                <ComposerMenu id={menuId} label={fileMenuOpen ? 'Files' : 'Slash commands'} options={menuOptions} activeIndex={Math.min(menuIndex, menuOptions.length - 1)} note={menuNote} onPick={pick} />
              )}
              <textarea
                ref={inputRef}
                className="chat-input"
                aria-label="Message"
                aria-autocomplete="list"
                aria-controls={menuOpen ? menuId : undefined}
                aria-activedescendant={menuOpen ? composerOptionId(menuId, Math.min(menuIndex, menuOptions.length - 1)) : undefined}
                placeholder={composerPlaceholder(agent)}
                rows={3}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setCaret(event.target.selectionStart);
                  setMenuClosedForDraft(null);
                }}
                onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
                onPaste={(event) => {
                  const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
                  if (files.length === 0) return;
                  event.preventDefault();
                  void attachPasted(files);
                }}
                onKeyDown={(event) => {
                  const action = composerKeyAction({ key: event.key, repeat: event.repeat, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode }, menuOpen ? 'options' : menuNote !== null ? 'note' : 'closed');
                  if (action === 'none' || action === 'newline') return;
                  event.preventDefault();
                  if (action === 'suppress') return;
                  const sendsTypedCommand = action === 'menu-pick' && event.key === 'Enter' && trigger?.kind === 'command' && isWholeCommandTyped(draft, activeOption?.label);
                  if (action === 'send' || sendsTypedCommand) void send();
                  else if (action === 'menu-pick') pick(activeOption);
                  else if (action === 'menu-close') setMenuClosedForDraft(draft);
                  else setMenuIndex((current) => steppedIndex(Math.min(current, menuOptions.length - 1), menuOptions.length, action === 'menu-next' ? 1 : -1));
                }}
              />
              <div className="chat-box-footer">
                {agent === 'codex' ? <span className="chat-meta">Text only</span> : <ChatControlsBar api={api} sessionId={sessionId} controls={controls} />}
                <div className="chat-composer-actions">
                  {usage && (
                    <span className="chat-meta" {...describedTip(USAGE_TOOLTIP)}>
                      {usageText(usage)}
                    </span>
                  )}
                  {auth ? <AuthChip auth={auth} /> : <span className="chat-meta">{agent === 'codex' ? CODEX_LIMITS_TEXT : AUTH_NOT_READ_TEXT}</span>}
                  {showsStop(agent, state.phase, items) && (
                    <button type="button" className="btn-ui" onClick={() => void api.chatStop(sessionId)}>
                      Stop
                    </button>
                  )}
                  <button type="button" className="btn-ui" onClick={() => void send()} disabled={sending || (draft.trim() === '' && images.length === 0)}>
                    {sending ? 'Sending…' : 'Send'}
                  </button>
                </div>
              </div>
            </div>
            {sendError && (
              <p className="inline-error" role="alert">
                {sendError}
              </p>
            )}
          </div>
        ) : (
          <div className="terminal-footer">
            <span>{state.phase === 'ended' ? 'Chat ended' : 'Chat stopped'} · read-only</span>
            {resumable && (
              <button type="button" className="btn-ui" disabled={resumeRefusal !== null} {...(resumeRefusal === null ? {} : describedTip(resumeRefusal))} onClick={onResume}>
                {RESUME_CHAT_LABEL}
              </button>
            )}
          </div>
        )}
      </div>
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

function toggledId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
}

function withIds(ids: ReadonlySet<string>, added: readonly string[]): ReadonlySet<string> {
  return added.every((id) => ids.has(id)) ? ids : new Set([...ids, ...added]);
}

const WORKING_TICK_MS = 1000;

function WorkingStatus({ agent }: { agent: ChatAgent }) {
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  useEffect(() => startTicking(() => setNow(Date.now()), WORKING_TICK_MS), []);
  return (
    <p className="chat-working" aria-live="off">
      <span className="act-mark act-working" aria-hidden="true">
        ◌
      </span>
      <span>{`${workingText(agent)} · ${elapsedText(now - startedAt)}`}</span>
    </p>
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

function CodexWelcome({ canInsert, onInsert }: { canInsert: boolean; onInsert: (text: string) => void }) {
  return (
    <div className="codex-welcome">
      <h2>Codex Chat</h2>
      <p>{CODEX_MODE_NOTE}</p>
      <p className="prompt-help">Type a question or pick a draft to edit. Use @ to reference files.</p>
      <div className="codex-prompts" role="group" aria-label="Insert a draft for editing">
        <button type="button" className="btn-ui" disabled={!canInsert} onClick={() => onInsert('Review the changes in this worktree. List likely regressions with file and line references.')}>
          Review changes
        </button>
        <button type="button" className="btn-ui" disabled={!canInsert} onClick={() => onInsert('Read the progress notes at $' + PROGRESS_FILE_ENV + ' if available. Summarize what changed and what remains open.')}>
          Summarize progress
        </button>
      </div>
    </div>
  );
}
