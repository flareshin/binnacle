import { useContext, useEffect, useState } from 'react';
import { MAX_PROGRESS_NOTE_CHARS, OWNER_AUTHOR, type ProgressList, type ProgressNote } from '../../shared/progress.ts';
import type { ChatItem } from '../../shared/chat.ts';
import { listedFileKey, type DiffFile, type DiffSummary } from '../../shared/diff.ts';
import type { BinnacleApi, WorktreeView } from '../../shared/ipc.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { limitedDiffRead } from '../state/diffReads.ts';
import { ChangeLinks } from '../chat/ChangeLinks.tsx';
import { changeStamp, comparedLines, draftReview, handoffChanged, handoffNote, handoffState, noteSummary, resumeDraft, reviewPairs, selectedChanges, type ReviewPair } from '../state/taskFlow.ts';
import { TASK_COMMANDS, type TaskCommand } from '../state/palette.ts';
import { Sheet } from './Sheet.tsx';

export type TaskRequest = { command: Exclude<TaskCommand, 'progress'>; worktreeId: string; selection?: string };
type OpenDraft = (kind: 'codex' | 'chat', text: string) => void;

interface TaskProps {
  api: BinnacleApi;
  readInventory: BinnacleApi['diffSummary'];
  worktree: WorktreeView;
  summary: DiffSummary | null;
  request: TaskRequest | null;
  transcripts: ChatItem[][];
  activeItems: ChatItem[];
  restored: boolean;
  empty: boolean;
  refusal: string | null;
  onRequest: (command: TaskCommand, selection?: string) => void;
  onDraft: OpenDraft;
  onDismiss: () => void;
}

export function WorktreeTasks(props: TaskProps) {
  const { worktree, api, request, onRequest, summary, empty } = props;
  const [progress, setProgress] = useState<ProgressList | null>(null);
  useEffect(() => {
    let revision = 0;
    const load = async () => {
      const ticket = ++revision;
      const progressList = await api.progressList(worktree.id).catch(() => ({ kind: 'failed' as const, error: 'Could not read Progress.' }));
      if (ticket === revision) setProgress(progressList);
    };
    const stop = api.onProgressChanged((id) => {
      if (id === worktree.id) void load();
    });
    void load();
    return () => {
      revision++;
      stop();
    };
  }, [api, worktree.id]);

  const notes = progress?.kind === 'read' ? progress.notes : [];
  const latest = notes.at(-1);
  const showRecap = props.restored && latest && !empty;
  const count = summary?.kind === 'read' ? summary.files.length : 0;
  const review = count ? 'Review ' + count + (count === 1 ? ' file' : ' files') : 'Review changes';
  return (
    <>
      <section className={'work-actions' + (empty ? ' start-actions' : '')} aria-label="Worktree actions">
        {empty && (
          <div className="work-lead">
            <span>{withUnseenEscaped(worktree.branch ?? worktree.path)}</span>
            <h2>{latest ? 'Pick up where you left off' : count ? 'What changed?' : 'What would you like to do?'}</h2>
            <p>{latest ? withUnseenEscaped(noteSummary(latest.text)) : 'Select files and preview a review with Codex or Claude.'}</p>
          </div>
        )}
        {showRecap && <span className="work-recap">{withUnseenEscaped(noteSummary(latest.text))}</span>}
        {latest && <button className="btn-ui primary" onClick={() => onRequest('resume')}>Resume task</button>}
        <button className={empty && !latest ? 'btn-ui primary' : 'btn-ui'} onClick={() => onRequest('review')}>{review}</button>
        <button onClick={() => onRequest('handoff')}>Hand off</button>
        <button onClick={() => onRequest('compare')}>Compare</button>
        <button onClick={() => onRequest('progress')}>Progress</button>
      </section>
      {request && <TaskSheet key={request.command} {...props} request={request} notes={notes} latest={latest} progress={progress} />}
    </>
  );
}

type SheetProps = TaskProps & { request: TaskRequest; latest?: ProgressNote; notes: ProgressNote[]; progress: ProgressList | null };

function TaskSheet(props: SheetProps) {
  const { request, worktree, api, readInventory, onDismiss, onDraft, refusal } = props;
  const [capture, setCapture] = useState<{ summary: DiffSummary; stamp: string | null } | null>(null);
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
      if (!closed) setCapture({ summary, stamp });
    }).catch(() => setError('Could not read current changes. Close and try again.'));
    return () => { closed = true; };
  }, [readInventory, worktree.id, captureHead]);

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

  return (
    <Sheet title={TASK_COMMANDS[command]} onDismiss={onDismiss} dismissible={!busy}>
      <div className="task-sheet">
        <div className="task-branch">{withUnseenEscaped(worktree.branch ?? worktree.path)}</div>
        {prompt ? (
          <DraftPreview text={prompt} onDraft={onDraft} refusal={refusal} />
        ) : command === 'compare' ? (
          <CompareReviews onDismiss={onDismiss} pairs={reviewPairs(props.transcripts)} onPreview={setPrompt} onReview={() => props.onRequest('review')} />
        ) : capture ? (
          <>
            {capture.summary.kind === 'failed' && <p role="alert">{capture.summary.error}</p>}
            {command === 'resume' ? (
              <ResumeTask saved={request.selection} notes={props.notes} latest={props.latest} progress={props.progress} stamp={capture.stamp} onDraft={onDraft} refusal={refusal} />
            ) : (
              <SelectChanges
                files={capture.summary.kind === 'read' ? capture.summary.files : []}
                review={command === 'review'}
                selection={request.selection}
                items={props.activeItems}
                stamp={capture.stamp}
                busy={busy}
                onSave={(text) => void run(() => save(text))}
                onPrepare={(files) => void run(() => prepare(files))}
              />
            )}
          </>
        ) : !error && <p role="status">Reading changes…</p>}
        {error && <p className="inline-error" role="alert">{error}</p>}
        <div className="task-back">
          {prompt && <button className="link-btn" onClick={() => setPrompt('')}>Back</button>}
          <button className="btn-ui" onClick={onDismiss} disabled={busy}>Close</button>
        </div>
      </div>
    </Sheet>
  );
}

interface SelectionProps {
  files: DiffFile[];
  review: boolean;
  selection?: string;
  items: ChatItem[];
  stamp: string | null;
  busy: boolean;
  onSave: (text: string) => void;
  onPrepare: (files: DiffFile[]) => void;
}

function SelectChanges({ files, review, selection, items, stamp, busy, onSave, onPrepare }: SelectionProps) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [summary, setSummary] = useState('');
  const [tests, setTests] = useState(selection ?? '');
  const [next, setNext] = useState('');
  const reply = items.findLast((item) => item.kind === 'message' && item.author !== 'You');
  const selected = selectedChanges(files, chosen);
  const labels = selected.map((file) => file.deletion ? file.path + ' (deleted)' : file.path);
  const text = handoffNote(stamp, summary, labels, tests, next);
  const tooLong = text.length > MAX_PROGRESS_NOTE_CHARS;
  return (
    <fieldset disabled={busy} className="task-fields">
      <legend>{review ? 'Choose patches to include' : 'Share with sessions in this worktree'}</legend>
      {!review && (
        <>
          <label>What changed?<textarea rows={2} value={summary} onChange={(event) => setSummary(event.target.value)} /></label>
          {reply?.kind === 'message' && !summary && <button className="link-btn" onClick={() => setSummary(reply.text)}>Use latest {reply.author} reply</button>}
        </>
      )}
      {files.length ? (
        <div className="task-files">
          {files.map((file) => {
            const key = listedFileKey(file);
            return (
              <label key={key}>
                <input type="checkbox" disabled={review && file.binary} checked={chosen.includes(key)}
                  onChange={(event) => setChosen(event.target.checked ? [...chosen, key] : chosen.filter((entry) => entry !== key))} />
                <span>{withUnseenEscaped(file.path)}</span>
                <small>{file.deletion ? 'deleted' : file.binary ? 'binary' : file.stage === 'untracked' ? 'new' : '+' + file.added + ' −' + file.deleted}</small>
              </label>
            );
          })}
        </div>
      ) : <p>No changes listed. You can still record a handoff or start a chat.</p>}
      {review ? (
        <button className="btn-ui primary" disabled={!selected.length} onClick={() => onPrepare(selected)}>
          {busy ? 'Reading patches…' : 'Preview review · ' + selected.length + ' selected'}
        </button>
      ) : (
        <>
          <label>Test results · optional<textarea rows={2} value={tests} placeholder="Paste test output or select it in a shell" onChange={(event) => setTests(event.target.value)} /></label>
          <label>Next question<input value={next} onChange={(event) => setNext(event.target.value)} /></label>
          <small>Progress saves this note and selected file names locally. Remove sensitive text. Test results are your report, separate from gate evidence.</small>
          <p className="task-note">{withUnseenEscaped(noteSummary(text))}</p>
          <div className="task-save-bar">
            <small role="status">{text.length} / {MAX_PROGRESS_NOTE_CHARS} characters · {stamp ? 'Change metadata captured' : 'Change metadata unavailable'}</small>
            <button className="btn-ui primary task-save" disabled={tooLong || !(summary.trim() || next.trim() || tests.trim())} onClick={() => onSave(text)}>
              {busy ? 'Saving…' : 'Save handoff & continue'}
            </button>
          </div>
        </>
      )}
    </fieldset>
  );
}

interface DraftProps {
  refusal: string | null;
  onDraft: OpenDraft;
}

function ResumeTask({ notes, latest, progress, stamp, saved, ...draft }: DraftProps & Pick<SheetProps, 'notes' | 'latest' | 'progress'> & { stamp: string | null; saved?: string }) {
  const [selected, setSelected] = useState<ProgressNote>();
  if (progress === null) return <p>Reading Progress…</p>;
  if (progress.kind === 'failed') return <p role="alert">{progress.error}</p>;
  const justSaved = saved ? notes.findLast((entry) => entry.who === OWNER_AUTHOR && entry.text === saved) : undefined;
  if (saved && !justSaved) return <p role="status">Saved. Waiting for the note in Progress. If it is missing, close this window and reopen Progress.</p>;
  const note = selected ?? justSaved ?? latest;
  if (!note) return <p>No saved work yet. Choose Hand off to leave a note.</p>;
  return (
    <>
      <label>Worktree note
        <select value={notes.findIndex((item) => item.at === note.at && item.text === note.text)} onChange={(event) => setSelected(notes[Number(event.target.value)])}>
          {notes.map((entry, i) => <option key={i} value={i}>{new Date(entry.at).toLocaleString()} · {entry.who} · {withUnseenEscaped(noteSummary(entry.text).slice(0, 72))}</option>).reverse()}
        </select>
      </label>
      <DraftPreview {...draft} text={resumeDraft(note.text, handoffState(note.text, stamp))} />
    </>
  );
}

function previewText(text: string): string {
  return text.split('\n').map(withUnseenEscaped).join('\n');
}

function DraftPreview({ text, onDraft, refusal }: DraftProps & { text: string }) {
  return (
    <>
      <p>Preview · A new chat opens with an editable draft. Check for secrets before sending. Each provider may charge for use and has its own workspace permissions.</p>
      <pre className="task-note" tabIndex={0}>{previewText(text)}</pre>
      {refusal && <p role="alert">{refusal}</p>}
      <div className="task-buttons">
        <button className="btn-ui primary" disabled={!!refusal} onClick={() => onDraft('codex', text)}>Draft in Codex</button>
        <button className="btn-ui" disabled={!!refusal} onClick={() => onDraft('chat', text)}>Draft in Claude</button>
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
      <button className="btn-ui primary" onClick={onReview}>Review changes</button>
    </>
  );
  return (
    <>
      <p>Matching requests from open chats. Each column shows a reply to the same patch. Shared line references do not imply agreement or approval.</p>
      <select aria-label="Review request" value={pairs.indexOf(pair)} onChange={(event) => setSelected(pairs[Number(event.target.value)]!.prompt)}>
        {pairs.map((entry, i) => <option key={i} value={i}>{i + 1} · {entry.prompt.split('\n')[2]?.slice(6, 100)}</option>)}
      </select>
      {changes && (
        <div className="task-buttons" aria-label="Lines cited in the replies">
          {comparedLines(pair, changes.root, changes.files).map(({ path, line, by }) => (
            <button key={path + ':' + line} className="link-btn" onClick={() => {
              onDismiss();
              changes.jump({ path, line });
            }}>{by} · {withUnseenEscaped(path)}:{line}</button>
          ))}
        </div>
      )}
      <div className="task-compare">
        {(['Codex', 'Claude'] as const).map((provider) => (
          <section key={provider}><h3>{provider}</h3><pre tabIndex={0}>{previewText(pair[provider] ?? 'No reply for this patch yet.')}</pre></section>
        ))}
      </div>
      <button className="btn-ui" onClick={() => onPreview(pair.prompt)}>Preview same patch in a new chat</button>
    </>
  );
}
