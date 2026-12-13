import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { PROGRESS_FILE_ENV, type ProgressAddResult, type ProgressList } from '../../shared/progress.ts';
import { FOLDER_GONE_TEXT } from '../../shared/worktreeFolder.ts';
import { modifiedText, READING_TEXT } from '../state/artifactsView.ts';

export const NO_PROGRESS_NOTES_TEXT = 'No progress notes yet. A note you add here, or one a claude chat in this worktree adds, shows here for every session to see.';

export function noteAddable(worktreeId: string | null, text: string, adding: boolean): boolean {
  return worktreeId !== null && text.trim() !== '' && !adding;
}

export function draftAfterAdd(text: string, added: ProgressAddResult): { text: string; refusal: string | null } {
  return added.ok ? { text: '', refusal: null } : { text, refusal: added.error };
}

interface ProgressPanelProps {
  api: BinnacleApi;
  worktreeId: string | null;
  worktreeName: string | null;
  folderGone: boolean;
  onClose?: () => void;
}

export function ProgressPanel({ api, worktreeId, worktreeName, folderGone, onClose }: ProgressPanelProps) {
  const [list, setList] = useState<ProgressList | null>(null);
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const shownWorktree = useRef(worktreeId);
  useLayoutEffect(() => {
    shownWorktree.current = worktreeId;
  }, [worktreeId]);

  const load = useCallback(async () => {
    if (worktreeId === null) return;
    const read = await api.progressList(worktreeId);
    if (shownWorktree.current === worktreeId) setList(read);
  }, [api, worktreeId]);

  useEffect(() => {
    setList(null);
    setText('');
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
    const added = await api.progressAdd(worktreeId, text);
    setAdding(false);
    if (shownWorktree.current !== worktreeId) return;
    const draft = draftAfterAdd(text, added);
    setText(draft.text);
    setRefusal(draft.refusal);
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
      onText={setText}
      onAdd={() => void add()}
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
  onClose?: () => void;
}

export function ProgressNotesView(props: ProgressNotesViewProps) {
  const { worktreeId, worktreeName, list, onClose } = props;
  const noteField = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="gp-title-row">
        <div className="gp-section-title">{worktreeName ? `PROGRESS · ${worktreeName}` : 'PROGRESS'}</div>
        {onClose && (
          <button type="button" className="link-btn" onClick={onClose}>
            Close
          </button>
        )}
      </div>
      {worktreeId === null ? (
        <div className="placeholder-note">Select a worktree</div>
      ) : props.folderGone ? (
        <div className="placeholder-note">{FOLDER_GONE_TEXT}</div>
      ) : list === null ? (
        <div className="placeholder-note">{READING_TEXT}</div>
      ) : list.kind === 'failed' ? (
        <div className="inline-error progress-error" role="alert">
          {list.error}
        </div>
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
