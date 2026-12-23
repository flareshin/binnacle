import { useContext, useEffect, useMemo, useState } from 'react';
import { MAX_PROGRESS_NOTE_CHARS, OWNER_AUTHOR, type ProgressList, type ProgressNote } from '../../shared/progress.ts';
import type { ChatItem } from '../../shared/chat.ts';
import { listedFileKey, type DiffFile, type DiffSummary, type PatchLineKind } from '../../shared/diff.ts';
import type { BinnacleApi, WorktreeView } from '../../shared/ipc.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { limitedDiffRead } from '../state/diffReads.ts';
import { readProgressList } from '../state/progressRead.ts';
import { ChangeLinks } from '../chat/ChangeLinks.tsx';
import { attributedSummary, changeStamp, comparedLines, draftLines, draftReview, fittedReply, handoffChanged, handoffNote, handoffState, noteSummary, noteToContinue, preselectedKeys, resumeDraft, reviewPairs, selectedChanges, type ReviewPair } from '../state/taskFlow.ts';
import { TASK_COMMANDS, taskSheetTitle, type TaskCommand } from '../state/palette.ts';
import { Sheet } from './Sheet.tsx';
import { describedTip } from './Tooltip.tsx';

type SheetCommand = Exclude<TaskCommand, 'progress'>;
export type TaskRequest = { command: SheetCommand; worktreeId: string; selection?: string };
type DraftKind = 'codex' | 'chat';

function useProgress(api: BinnacleApi, worktreeId: string): ProgressList | null {
  const [progress, setProgress] = useState<ProgressList | null>(null);
  useEffect(() => {
    let revision = 0;
    const load = async () => {
      const ticket = ++revision;
      const progressList = await readProgressList(api, worktreeId);
      if (ticket === revision) setProgress(progressList);
    };
    const stop = api.onProgressChanged((id) => {
      if (id === worktreeId) void load();
    });
    void load();
    return () => {
      revision++;
      stop();
    };
  }, [api, worktreeId]);
  return progress;
}

interface ActionsProps {
  api: BinnacleApi;
  worktree: WorktreeView;
  summary: DiffSummary | null;
  restored: boolean;
  empty: boolean;
  onRequest: (command: SheetCommand) => void;
}

export function WorktreeActions({ api, worktree, summary, restored, empty, onRequest }: ActionsProps) {
  const progress = useProgress(api, worktree.id);
  const note = progress?.kind === 'read' ? noteToContinue(progress.notes) : undefined;
  const count = summary?.kind === 'read' ? summary.files.length : 0;
  if (empty && !note && count === 0) return null;

  const reviewOffReason = summary?.kind === 'failed' ? 'Could not read the changes' : summary === null ? 'Reading changes…' : 'No changes to review';
  const review = count ? 'Review ' + count + (count === 1 ? ' file' : ' files') : TASK_COMMANDS.review;
  return (
    <section className={'work-actions' + (empty ? ' start-actions' : '')} aria-label="Worktree actions">
      {empty && (
        <div className="work-lead">
          <span>{withUnseenEscaped(worktree.branch ?? worktree.path)}</span>
          <h2>{note ? 'Pick up where you left off' : 'What changed?'}</h2>
          <p>{note ? withUnseenEscaped(attributedSummary(note)) : 'Select files and preview a review with Codex or Claude.'}</p>
        </div>
      )}
      {!empty && restored && note && <span className="work-recap">{withUnseenEscaped(attributedSummary(note))}</span>}
      {note && <button type="button" className={empty ? 'btn-ui primary' : 'btn-ui'} onClick={() => onRequest('resume')}>{TASK_COMMANDS.resume}</button>}
      <button type="button" className={empty && !note ? 'btn-ui primary' : 'btn-ui'} disabled={count === 0} {...(count === 0 && describedTip(reviewOffReason))} onClick={() => onRequest('review')}>{review}</button>
      <button type="button" className="btn-ui" onClick={() => onRequest('handoff')}>{TASK_COMMANDS.handoff}</button>
      <button type="button" className="btn-ui" onClick={() => onRequest('compare')}>{TASK_COMMANDS.compare}</button>
    </section>
  );
}

interface TaskSheetProps {
  api: BinnacleApi;
  readInventory: BinnacleApi['diffSummary'];
  worktree: WorktreeView;
  request: TaskRequest;
  transcripts: ChatItem[][];
  activeItems: ChatItem[];
  refusal: string | null;
  onRequest: (command: SheetCommand, selection?: string) => void;
  onDraft: (kind: DraftKind, text: string) => Promise<string | null>;
  onDismiss: () => void;
}

export function TaskSheet(props: TaskSheetProps) {
  const { request, worktree, api, readInventory, onDismiss, refusal } = props;
  const progress = useProgress(api, worktree.id);
  const [capture, setCapture] = useState<{ summary: DiffSummary; stamp: string | null } | null>(null);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState('');
  const command = request.command;
  const [openedHead] = useState(worktree.head);
  const captureHead = command === 'handoff' ? openedHead : worktree.head;
  useEffect(() => {
    let closed = false;
    void readInventory(worktree.id).then(async (summary) => {
      const stamp = await changeStamp(summary, captureHead);
      if (closed) return;
      if (command === 'review' && summary.kind === 'read') setChosen((keys) => keys ?? preselectedKeys(summary.files));
      setCapture({ summary, stamp });
    }).catch(() => setError('Could not read current changes. Close and try again.'));
    return () => { closed = true; };
  }, [readInventory, worktree.id, captureHead, command]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not complete the request.');
    } finally {
      setBusy(false);
    }
  };

  const prepare = async (files: DiffFile[]) => {
    const draft = await draftReview(files, (file) => limitedDiffRead(() => api.diffFile(worktree.id, file.path, file.change, true)));
    setPrompt(draft);
  };
  const save = async (text: string) => {
    if (!capture || handoffChanged(capture.summary, openedHead, await api.diffSummary(worktree.id), worktree.head)) {
      throw new Error('Files changed during this handoff. Copy your notes and reopen to check the new changes.');
    }
    const saved = await api.progressAdd(worktree.id, text);
    if (!saved.ok) throw new Error(saved.error);
    props.onRequest('resume', text);
  };
  const openDraft = (kind: DraftKind, text: string) => void run(async () => {
    const startError = await props.onDraft(kind, text);
    if (startError !== null) throw new Error(startError);
  });
  const draft = { busy, refusal, onDraft: openDraft };

  return (
    <Sheet title={taskSheetTitle(command)} onDismiss={onDismiss} dismissible={!busy}>
      <div className="task-sheet">
        <div className="task-branch">{withUnseenEscaped(worktree.branch ?? worktree.path)}</div>
        {prompt ? (
          <DraftPreview {...draft} text={prompt} />
        ) : command === 'compare' ? (
          <CompareReviews onDismiss={onDismiss} pairs={reviewPairs(props.transcripts)} onPreview={setPrompt} onReview={() => props.onRequest('review')} />
        ) : capture ? (
          <>
            {capture.summary.kind === 'failed' && <p role="alert">{capture.summary.error}</p>}
            {command === 'resume' ? (
              <ResumeTask {...draft} saved={request.selection} progress={progress} stamp={capture.stamp} />
            ) : (
              <SelectChanges
                files={capture.summary.kind === 'read' ? capture.summary.files : []}
                review={command === 'review'}
                selection={request.selection}
                items={props.activeItems}
                stamp={capture.stamp}
                busy={busy}
                chosen={chosen ?? []}
                onChoose={setChosen}
                onSave={(text) => void run(() => save(text))}
                onPrepare={(files) => void run(() => prepare(files))}
              />
            )}
          </>
        ) : !error && <p role="status">Reading changes…</p>}
        {error && <p ref={focusOnMount} tabIndex={-1} className="inline-error" role="alert">{error}</p>}
        <div className="task-back">
          {prompt && <button type="button" className="link-btn" disabled={busy} onClick={() => setPrompt('')}>Back</button>}
          <button type="button" className="btn-ui" onClick={onDismiss} disabled={busy}>Close</button>
        </div>
      </div>
    </Sheet>
  );
}

function focusOnMount(node: HTMLElement | null) {
  node?.focus();
}

function focusFirstField(fields: HTMLElement | null) {
  fields?.querySelector<HTMLElement>('input:enabled, textarea:enabled')?.focus();
}

interface SelectionProps {
  files: DiffFile[];
  review: boolean;
  selection?: string;
  items: ChatItem[];
  stamp: string | null;
  busy: boolean;
  chosen: string[];
  onChoose: (keys: string[]) => void;
  onSave: (text: string) => void;
  onPrepare: (files: DiffFile[]) => void;
}

function SelectChanges({ files, review, selection, items, stamp, busy, chosen, onChoose, onSave, onPrepare }: SelectionProps) {
  const [summary, setSummary] = useState('');
  const [tests, setTests] = useState(selection ?? '');
  const [next, setNext] = useState('');
  const reply = items.findLast((item) => item.kind === 'message' && item.author !== 'You');
  const selected = selectedChanges(files, chosen);
  const labels = selected.map((file) => file.deletion ? file.path + ' (deleted)' : file.path);
  const text = handoffNote(stamp, summary, labels, tests, next);
  const tooLong = text.length > MAX_PROGRESS_NOTE_CHARS;
  const replySummary = reply?.kind === 'message' ? fittedReply(reply.text, stamp, labels, tests, next) : '';
  return (
    <fieldset ref={focusFirstField} disabled={busy} className="task-fields">
      <legend>{review ? 'Choose patches to include' : 'Share with sessions in this worktree'}</legend>
      {!review && (
        <>
          <label>What changed?<textarea rows={2} value={summary} onChange={(event) => setSummary(event.target.value)} /></label>
          {reply?.kind === 'message' && !summary && replySummary && <button type="button" className="link-btn" onClick={() => setSummary(replySummary)}>Use latest {reply.author} reply</button>}
        </>
      )}
      {files.length ? (
        <div className="task-files">
          {files.map((file) => {
            const key = listedFileKey(file);
            return (
              <label key={key}>
                <input type="checkbox" disabled={review && file.binary} checked={chosen.includes(key)}
                  onChange={(event) => onChoose(event.target.checked ? [...chosen, key] : chosen.filter((entry) => entry !== key))} />
                <span>{withUnseenEscaped(file.path)}</span>
                <small>{file.deletion ? 'deleted' : file.binary ? 'binary' : file.stage === 'untracked' ? 'new' : '+' + file.added + ' −' + file.deleted}</small>
              </label>
            );
          })}
        </div>
      ) : <p>No changes listed. You can still record a handoff or start a chat.</p>}
      {review ? (
        <button type="button" className="btn-ui primary" disabled={!selected.length} onClick={() => onPrepare(selected)}>
          {busy ? 'Reading patches…' : 'Preview review · ' + selected.length + ' selected'}
        </button>
      ) : (
        <>
          <label>Test results · optional<textarea rows={2} value={tests} placeholder="Paste test output or select it in a shell" onChange={(event) => setTests(event.target.value)} /></label>
          <label>Next question<input value={next} onChange={(event) => setNext(event.target.value)} /></label>
          <small>Progress saves this note and selected file names locally. Remove sensitive text. Test results are your report, separate from gate evidence.</small>
          <p className="task-note">{withUnseenEscaped(noteSummary(text))}</p>
          <div className="task-save-bar">
            <small role="status">{text.length} / {MAX_PROGRESS_NOTE_CHARS} characters{tooLong && ' · Shorten the note to save it'} · {stamp ? 'Change metadata captured' : 'Change metadata unavailable'}</small>
            <button type="button" className="btn-ui primary task-save" disabled={tooLong || !(summary.trim() || next.trim() || tests.trim())} onClick={() => onSave(text)}>
              {busy ? 'Saving…' : 'Save handoff & continue'}
            </button>
          </div>
        </>
      )}
    </fieldset>
  );
}

interface DraftProps {
  busy: boolean;
  refusal: string | null;
  onDraft: (kind: DraftKind, text: string) => void;
}

function ResumeTask({ progress, stamp, saved, ...draft }: DraftProps & { progress: ProgressList | null; stamp: string | null; saved?: string }) {
  const [selected, setSelected] = useState<ProgressNote>();
  if (progress === null) return <p>Reading Progress…</p>;
  if (progress.kind === 'failed') return <p role="alert">{progress.error}</p>;
  const { notes } = progress;
  const justSaved = saved ? notes.findLast((entry) => entry.who === OWNER_AUTHOR && entry.text === saved) : undefined;
  if (saved && !justSaved) return <p role="status">Saved. Waiting for the note in Progress. If it is missing, close this window and reopen Progress.</p>;
  const note = selected ?? justSaved ?? noteToContinue(notes);
  if (!note) return <p>No saved work yet. Choose Hand off to leave a note.</p>;
  return (
    <>
      <label>Worktree note
        <select value={notes.findIndex((item) => item.at === note.at && item.text === note.text)} onChange={(event) => setSelected(notes[Number(event.target.value)])}>
          {notes.map((entry, i) => <option key={i} value={i}>{new Date(entry.at).toLocaleString()} · {withUnseenEscaped(entry.who)} · {withUnseenEscaped(noteSummary(entry.text).slice(0, 72))}</option>).reverse()}
        </select>
      </label>
      <DraftPreview {...draft} text={resumeDraft(note, handoffState(note, stamp))} />
    </>
  );
}

function previewText(text: string): string {
  return text.split('\n').map(withUnseenEscaped).join('\n');
}

const PREVIEW_LINE_CLASS: Partial<Record<PatchLineKind, string>> = { added: ' line-added', deleted: ' line-deleted', hunk: ' line-hunk' };

function DraftPreview({ text, busy, onDraft, refusal }: DraftProps & { text: string }) {
  const blocked = busy || refusal !== null;
  const lines = useMemo(() => draftLines(text), [text]);
  return (
    <>
      <p>Preview · A new chat opens with an editable draft. Check for secrets before sending. Each provider may charge for use and has its own workspace permissions.</p>
      <pre ref={focusOnMount} className="task-note draft-preview" tabIndex={0}>
        {lines.map((line, index) => (
          <span key={index} className={'draft-line' + (PREVIEW_LINE_CLASS[line.kind] ?? '')}>{withUnseenEscaped(line.text) + '\n'}</span>
        ))}
      </pre>
      {refusal && <p role="alert">{refusal}</p>}
      <div className="task-buttons">
        <button type="button" className="btn-ui primary" disabled={blocked} onClick={() => onDraft('codex', text)}>Draft in Codex</button>
        <button type="button" className="btn-ui" disabled={blocked} onClick={() => onDraft('chat', text)}>Draft in Claude</button>
      </div>
    </>
  );
}

function CompareReviews({ pairs, onPreview, onReview, onDismiss }: { onDismiss: () => void; pairs: ReviewPair[]; onPreview: (prompt: string) => void; onReview: () => void }) {
  const changes = useContext(ChangeLinks);
  const [selected, setSelected] = useState('');
  const pair = pairs.find((entry) => entry.prompt === selected) ?? pairs[0];
  if (!pair) return (
    <>
      <p>Start with Review changes. Send the draft in one chat, then return here to reuse the exact patch with the other provider. Keep both tabs open.</p>
      <button type="button" className="btn-ui primary" onClick={onReview}>Review changes</button>
    </>
  );
  return (
    <>
      <p>Matching requests from open chats. Each column shows a reply to the same patch. Shared line references do not imply agreement or approval.</p>
      <select aria-label="Review request" value={pairs.indexOf(pair)} onChange={(event) => setSelected(pairs[Number(event.target.value)]!.prompt)}>
        {pairs.map((entry, i) => <option key={i} value={i}>{i + 1} · {withUnseenEscaped(entry.prompt.split('\n')[2]?.slice(6, 100) ?? '')}</option>)}
      </select>
      {changes && (
        <div className="task-buttons" aria-label="Lines cited in the replies">
          {comparedLines(pair, changes.root, changes.files).map(({ path, line, by }) => (
            <button key={path + ':' + line} type="button" className="link-btn" onClick={() => {
              onDismiss();
              changes.jump({ path, line, reviewPrompt: pair.prompt });
            }}>{by} · {withUnseenEscaped(path)}:{line}</button>
          ))}
        </div>
      )}
      <div className="task-compare">
        {(['Codex', 'Claude'] as const).map((provider) => (
          <section key={provider}><h3>{provider}</h3><pre tabIndex={0}>{previewText(pair[provider] ?? 'No reply for this patch yet.')}</pre></section>
        ))}
      </div>
      <button type="button" className="btn-ui" onClick={() => onPreview(pair.prompt)}>Preview same patch in a new chat</button>
    </>
  );
}
