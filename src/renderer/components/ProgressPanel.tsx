import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { PROGRESS_FILE_ENV, type ProgressList } from '../../shared/progress.ts';
import { FOLDER_GONE_TEXT } from '../../shared/worktreeFolder.ts';
import { modifiedText, READING_TEXT } from '../state/artifactsView.ts';
import { readProgressList } from '../state/progressRead.ts';
import { panelTabId } from './PanelTabs.tsx';
import { PanelTitle } from './PanelTitle.tsx';

export const NO_PROGRESS_NOTES_TEXT = 'No progress notes yet. A note you add here, or one a claude chat in this worktree adds, shows here for every session to see.';

const NOTE_NOT_SAVED = 'binnacle could not save this note. Try again.';

export function noteAddable(worktreeId: string | null, text: string, adding: boolean): boolean {
  return worktreeId !== null && text.trim() !== '' && !adding;
}

interface ProgressPanelProps {
  api: BinnacleApi;
  worktreeId: string | null;
  worktreeName: string | null;
  folderGone: boolean;
  text: string;
  onText: (text: string) => void;
  onClose?: () => void;
}

export function ProgressPanel({ api, worktreeId, worktreeName, folderGone, text, onText, onClose }: ProgressPanelProps) {
  const [list, setList] = useState<ProgressList | null>(null);
  const [adding, setAdding] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const shownWorktree = useRef(worktreeId);
  useLayoutEffect(() => {
    shownWorktree.current = worktreeId;
  }, [worktreeId]);

  const load = useCallback(async () => {
    if (worktreeId === null) return;
    const read = await readProgressList(api, worktreeId);
    if (shownWorktree.current === worktreeId) setList(read);
  }, [api, worktreeId]);

  useEffect(() => {
    setList(null);
    setRefusal(null);
    void load();
  }, [load]);

  useEffect(
    () =>
      api.onProgressChanged((changedWorktreeId) => {
        if (changedWorktreeId === worktreeId) void load();
      }),
    [api, worktreeId, load],
  );

  const add = async () => {
    if (worktreeId === null || !noteAddable(worktreeId, text, adding)) return;
    setAdding(true);
    const added = await api.progressAdd(worktreeId, text).catch(() => ({ ok: false as const, error: NOTE_NOT_SAVED }));
    setAdding(false);
    if (added.ok) onText('');
    if (shownWorktree.current === worktreeId) setRefusal(added.ok ? null : added.error);
  };

  return (
    <ProgressNotesView
      worktreeId={worktreeId}
      worktreeName={worktreeName}
      folderGone={folderGone}
      list={list}
      now={new Date()}
      text={text}
      addable={noteAddable(worktreeId, text, adding)}
      refusal={refusal}
      onText={onText}
      onAdd={() => void add()}
      onReadAgain={() => {
        document.getElementById(panelTabId('progress'))?.focus();
        setList(null);
        void load();
      }}
      onClose={onClose}
    />
  );
}

interface ProgressNotesViewProps {
  worktreeId: string | null;
  worktreeName: string | null;
  folderGone: boolean;
  list: ProgressList | null;
  now: Date;
  text: string;
  addable: boolean;
  refusal: string | null;
  onText: (text: string) => void;
  onAdd: () => void;
  onReadAgain: () => void;
  onClose?: () => void;
}

export function ProgressNotesView(props: ProgressNotesViewProps) {
  const { worktreeId, worktreeName, list, onClose } = props;
  const noteField = useRef<HTMLInputElement>(null);
  return (
    <>
      <PanelTitle heading={worktreeName ? `PROGRESS · ${worktreeName}` : 'PROGRESS'} onClose={onClose} />
      {worktreeId === null ? (
        <div className="placeholder-note">Select a worktree</div>
      ) : props.folderGone ? (
        <div className="placeholder-note">{FOLDER_GONE_TEXT}</div>
      ) : list === null ? (
        <div className="placeholder-note">{READING_TEXT}</div>
      ) : list.kind === 'failed' ? (
        <>
          <div className="inline-error progress-error" role="alert">
            {list.error}
          </div>
          <button type="button" className="btn-ui read-again" onClick={props.onReadAgain}>
            Try again
          </button>
        </>
      ) : (
        <>
          {list.notes.length === 0 ? (
            <div className="gp-detail">{NO_PROGRESS_NOTES_TEXT}</div>
          ) : (
            <ol className="progress-list" aria-label="Progress notes">
              {list.notes.map((note, index) => (
                <li key={`${index}:${note.at}`} className="progress-note">
                  <span className="progress-meta">
                    {modifiedText(note.at, props.now)} · {note.who}
                  </span>{' '}
                  <span className="progress-text">{note.text}</span>
                </li>
              ))}
            </ol>
          )}
          <form
            className="artifact-toolbar"
            onSubmit={(event) => {
              event.preventDefault();
              noteField.current?.focus();
              props.onAdd();
            }}
          >
            <input
              ref={noteField}
              type="text"
              className="artifact-filter"
              aria-label="Progress note"
              placeholder="Add a note for the other sessions"
              value={props.text}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => props.onText(event.target.value)}
            />
            <button type="submit" className="btn-ui" disabled={!props.addable}>
              Add
            </button>
          </form>
          {props.refusal !== null && (
            <p className="inline-error progress-error" role="alert">
              {props.refusal}
            </p>
          )}
          <div className="artifact-rule">
            A Codex chat can read these notes at <code>${PROGRESS_FILE_ENV}</code>, which is this file:
            <div className="progress-file">{list.file}</div>
          </div>
        </>
      )}
    </>
  );
}
