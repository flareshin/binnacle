import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { diffHeaderText, diffLimitText, emptyDiffText, listedFileChanged, patchRows, type DiffFile, type DiffRow, type DiffSummary, type FileDiff } from '../../shared/diff.ts';
import { DRAWER_MIN_PX } from '../../shared/drawerHeight.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { FOLDER_GONE_TEXT } from '../../shared/worktreeFolder.ts';
import { clampDrawerHeight, drawerMaxPx, DRAWER_KEY_STEP_PX, neighborId, shownDrawerHeight } from '../state/layout.ts';
import { KEY_COMMIT_DELAY_MS } from '../state/paneSplitterControl.ts';
import { describedTip } from './Tooltip.tsx';

export const DIFF_POLL_MS = 15_000;
const READING_TEXT = 'reading diff…';

interface DiffDrawerProps {
  api: BinnacleApi;
  worktreeId: string | null;
  open: boolean;
  folderGone: boolean;
  refreshSignal: number;
  storedHeight: number | null;
  onToggle: () => void;
}

export function drawerReadsDiff(open: boolean, worktreeId: string | null, folderGone: boolean): boolean {
  return open && worktreeId !== null && !folderGone;
}

function listsFiles(summary: DiffSummary): boolean {
  return summary.kind === 'read' && summary.files.length > 0;
}

export function drawerTakesHeight(summary: DiffSummary | null, listedFilesBefore: boolean): boolean {
  return summary === null ? listedFilesBefore : listsFiles(summary);
}

interface ExpandedFile {
  path: string;
  full: boolean;
  diff: FileDiff | null;
}

interface FinderNote {
  path: string;
  error: string;
}

function listedFile(summary: DiffSummary | null, path: string): DiffFile | undefined {
  return summary?.kind === 'read' ? summary.files.find((file) => file.path === path) : undefined;
}

export function openFileOnRefresh(open: ExpandedFile, previous: DiffSummary | null, read: DiffSummary): 'close' | 'keep' | 'read' {
  const listed = listedFile(read, open.path);
  if (listed === undefined) return 'close';
  if (open.full && open.diff !== null && !listedFileChanged(listedFile(previous, open.path), listed)) return 'keep';
  return 'read';
}

export type FileStep = 1 | -1;

const FILE_STEP_KEYS: ReadonlyMap<string, FileStep> = new Map([
  [']', 1],
  ['[', -1],
]);

export function fileStepForKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>): FileStep | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  return FILE_STEP_KEYS.get(event.key) ?? null;
}

export function steppedFilePath(summary: DiffSummary | null, current: string | null, step: FileStep): string | null {
  if (summary?.kind !== 'read') return null;
  return neighborId(summary.files.map((file) => file.path), current, step);
}

export function DiffDrawer({ api, worktreeId, open, folderGone, refreshSignal, storedHeight, onToggle }: DiffDrawerProps) {
  const [summary, setSummary] = useState<DiffSummary | null>(null);
  const [expanded, setExpanded] = useState<ExpandedFile | null>(null);
  const [draggedHeight, setDraggedHeight] = useState<number | null>(null);
  const [tallest, setTallest] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const [containerHeight, setContainerHeight] = useState(0);
  const [listedFilesBefore, setListedFilesBefore] = useState(false);
  const [finderNote, setFinderNote] = useState<FinderNote | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ path: string } | null>(null);
  const latestRequest = useRef(0);
  const expandedRef = useRef<ExpandedFile | null>(null);
  const summaryRef = useRef<DiffSummary | null>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const keyCommitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    expandedRef.current = expanded;
    summaryRef.current = summary;
  }, [expanded, summary]);

  useLayoutEffect(() => {
    const container = drawerRef.current?.parentElement;
    if (!container) return;
    const measure = () => setContainerHeight(container.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (focusRequest === null) return;
    const row = rowRefs.current.get(focusRequest.path);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }, [focusRequest]);

  useEffect(
    () => () => {
      if (keyCommitTimer.current !== null) clearTimeout(keyCommitTimer.current);
    },
    [],
  );

  const readFile = useCallback(
    async (path: string, full: boolean, request: number) => {
      if (worktreeId === null) return;
      const diff = await api.diffFile(worktreeId, path, full);
      if (latestRequest.current === request) setExpanded((current) => (current?.path === path ? { path, full, diff } : current));
    },
    [api, worktreeId],
  );

  const refresh = useCallback(async () => {
    if (worktreeId === null) return;
    const request = ++latestRequest.current;
    const read = await api.diffSummary(worktreeId);
    if (latestRequest.current !== request) return;
    const previous = summaryRef.current;
    setSummary(read);
    setListedFilesBefore(listsFiles(read));
    const current = expandedRef.current;
    if (current === null) return;
    const next = openFileOnRefresh(current, previous, read);
    if (next === 'close') setExpanded(null);
    if (next === 'read') await readFile(current.path, current.full, request);
  }, [api, worktreeId, readFile]);

  useEffect(() => {
    latestRequest.current++;
    setSummary(null);
    setExpanded(null);
  }, [worktreeId]);

  useEffect(() => {
    if (!drawerReadsDiff(open, worktreeId, folderGone)) return;
    void refresh();
    const timer = setInterval(() => void refresh(), DIFF_POLL_MS);
    return () => clearInterval(timer);
  }, [open, worktreeId, folderGone, refresh, refreshSignal]);

  const openFile = (path: string) => {
    if (expanded?.path === path) return;
    setExpanded({ path, full: false, diff: null });
    setFinderNote(null);
    void readFile(path, false, latestRequest.current);
  };

  const toggleFile = (file: DiffFile) => {
    if (expanded?.path === file.path) setExpanded(null);
    else openFile(file.path);
  };

  const stepFile = (step: FileStep) => {
    const next = steppedFilePath(summary, expanded?.path ?? null, step);
    if (next === null) return;
    openFile(next);
    setFocusRequest({ path: next });
  };

  const showFull = (path: string) => {
    setExpanded({ path, full: true, diff: expanded?.diff ?? null });
    void readFile(path, true, latestRequest.current);
  };

  const showInFinder = async (path: string) => {
    if (worktreeId === null) return;
    const result = await api.diffShowInFinder(worktreeId, path);
    setFinderNote(result.ok ? null : { path, error: result.error });
  };

  const persistHeight = (px: number) => void api.setDiffDrawerHeight(px);
  const height = shownDrawerHeight(draggedHeight ?? storedHeight ?? DRAWER_MIN_PX, tallest, containerHeight);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    const handle = event.currentTarget;
    const startY = event.clientY;
    const startHeight = height;
    let dragged: number | null = null;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => {
      dragged = clampDrawerHeight(startHeight + startY - moveEvent.clientY, containerHeight);
      setTallest(false);
      setDraggedHeight(dragged);
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      if (dragged !== null) persistHeight(dragged);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.key === 'ArrowUp' ? DRAWER_KEY_STEP_PX : event.key === 'ArrowDown' ? -DRAWER_KEY_STEP_PX : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = clampDrawerHeight(height + delta, containerHeight);
    setTallest(false);
    setDraggedHeight(next);
    if (keyCommitTimer.current !== null) clearTimeout(keyCommitTimer.current);
    keyCommitTimer.current = setTimeout(() => persistHeight(next), KEY_COMMIT_DELAY_MS);
  };

  const bodyShown = open && worktreeId !== null;
  const sized = bodyShown && !folderGone && drawerTakesHeight(summary, listedFilesBefore);

  const stepByKey = (event: KeyboardEvent<HTMLElement>) => {
    const step = fileStepForKey(event);
    if (step === null || !sized) return;
    event.preventDefault();
    stepFile(step);
  };

  return (
    <section ref={drawerRef} className={`diff-drawer ${bodyShown ? 'open' : 'collapsed'}`} aria-label="Diff" style={sized ? { height } : undefined} onKeyDown={stepByKey}>
      {sized && (
        <div
          className="diff-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize diff"
          aria-valuemin={DRAWER_MIN_PX}
          aria-valuemax={drawerMaxPx(containerHeight)}
          aria-valuenow={height}
          tabIndex={0}
          onPointerDown={startDrag}
          onKeyDown={resizeByKey}
        />
      )}
      <div className="diff-header">
        <button type="button" className="diff-toggle" aria-expanded={bodyShown} disabled={worktreeId === null} onClick={onToggle}>
          <span>{worktreeId === null || folderGone ? 'DIFF' : summary === null ? `DIFF · ${READING_TEXT}` : diffHeaderText(summary)}</span>
          <span aria-hidden="true">{bodyShown ? '▾' : '▴'}</span>
        </button>
        {sized && (
          <div className="diff-controls" role="group" aria-label="Diff view">
            <button type="button" className="diff-control" aria-keyshortcuts="[" {...describedTip('Open the previous listed file. Key: [ while the diff has focus.')} onClick={() => stepFile(-1)}>
              Prev file
            </button>
            <button type="button" className="diff-control" aria-keyshortcuts="]" {...describedTip('Open the next listed file. Key: ] while the diff has focus.')} onClick={() => stepFile(1)}>
              Next file
            </button>
            <button type="button" className="diff-control" aria-pressed={wrapped} {...describedTip('Wrap long lines instead of scrolling sideways.')} onClick={() => setWrapped((current) => !current)}>
              Wrap
            </button>
            <button type="button" className="diff-control" aria-pressed={tallest} {...describedTip('Make the diff as tall as the window allows; press again for the height you dragged.')} onClick={() => setTallest((current) => !current)}>
              Tallest
            </button>
          </div>
        )}
      </div>
      {bodyShown && (
        <DiffBody
          worktreeId={worktreeId}
          folderGone={folderGone}
          summary={summary}
          expanded={expanded}
          wrapped={wrapped}
          finderNote={finderNote}
          rowRefs={rowRefs.current}
          onToggleFile={toggleFile}
          onShowFull={showFull}
          onShowInFinder={(path) => void showInFinder(path)}
        />
      )}
    </section>
  );
}

interface DiffBodyProps {
  worktreeId: string | null;
  folderGone: boolean;
  summary: DiffSummary | null;
  expanded: ExpandedFile | null;
  wrapped: boolean;
  finderNote: FinderNote | null;
  rowRefs: Map<string, HTMLButtonElement>;
  onToggleFile: (file: DiffFile) => void;
  onShowFull: (path: string) => void;
  onShowInFinder: (path: string) => void;
}

function DiffBody({ worktreeId, folderGone, summary, expanded, wrapped, finderNote, rowRefs, onToggleFile, onShowFull, onShowInFinder }: DiffBodyProps) {
  if (worktreeId === null) return null;
  if (folderGone) return <div className="diff-body placeholder-note">{FOLDER_GONE_TEXT}</div>;
  if (summary === null) return <div className="diff-body placeholder-note">{READING_TEXT}</div>;
  if (summary.kind === 'failed') {
    return (
      <div className="diff-body diff-failed" role="alert">
        Diff could not be read: {summary.error}
      </div>
    );
  }
  if (summary.files.length === 0) return <div className="diff-body placeholder-note">{emptyDiffText(summary.base)}</div>;
  const rememberRow = (path: string) => (row: HTMLButtonElement | null) => {
    if (row === null) rowRefs.delete(path);
    else rowRefs.set(path, row);
  };
  return (
    <ul className="diff-body diff-files">
      {summary.files.map((file) => {
        const isOpen = expanded?.path === file.path;
        return (
          <li key={file.path}>
            <button ref={rememberRow(file.path)} type="button" className="diff-file-row" aria-expanded={isOpen} onClick={() => onToggleFile(file)}>
              <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
              <span className="diff-file-path">{file.path}</span>
              <span className="diff-file-count">{fileCountText(file)}</span>
            </button>
            {isOpen && (
              <>
                <FileActions path={file.path} finderError={finderNote?.path === file.path ? finderNote.error : null} onShowInFinder={onShowInFinder} />
                <FileLines expanded={expanded} wrapped={wrapped} onShowFull={onShowFull} />
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function fileCountText(file: DiffFile): string {
  if (file.change === 'untracked') return 'untracked';
  if (file.binary) return 'binary';
  return `+${file.added} −${file.deleted}`;
}

function FileActions({ path, finderError, onShowInFinder }: { path: string; finderError: string | null; onShowInFinder: (path: string) => void }) {
  return (
    <div className="diff-file-actions">
      <button type="button" className="link-btn" onClick={() => onShowInFinder(path)}>
        Show in Finder
      </button>
      {finderError !== null && (
        <span className="diff-failed" role="alert">
          {finderError}
        </span>
      )}
    </div>
  );
}

export function FileLines({ expanded, wrapped, onShowFull }: { expanded: ExpandedFile; wrapped: boolean; onShowFull: (path: string) => void }) {
  const diff = expanded.diff;
  const patch = useMemo(() => (diff?.kind === 'lines' ? patchRows(diff.lines) : null), [diff]);
  if (diff === null) return <div className="diff-note">{READING_TEXT}</div>;
  if (diff.kind === 'binary') return <div className="diff-note">binary file changed</div>;
  if (diff.kind === 'refused') return <div className="diff-note diff-failed">Not shown: {diff.reason}</div>;
  if (diff.kind === 'failed') return <div className="diff-note diff-failed">{diff.error}</div>;
  if (patch === null) return null;
  if (patch.rows.length === 0) return <div className="diff-note">empty file</div>;
  return (
    <div className={`diff-lines${wrapped ? ' wrapped' : ''}`} role="region" aria-label={`Diff of ${diff.path}`} tabIndex={0} style={lineNumberWidth(patch.rows)}>
      {patch.rows.map((row, index) => (
        <DiffLine key={index} row={row} />
      ))}
      {diff.limit !== null && (
        <div className="diff-truncated">
          <span>{diffLimitText({ ...diff, lines: patch.rows.map((row) => row.text), totalLines: diff.totalLines - patch.hidden })}</span>
          {diff.limit === 'preview' && (
            <>
              {' '}
              <button type="button" className="link-btn" onClick={() => onShowFull(diff.path)}>
                Show full file diff
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function lineNumberWidth(rows: readonly DiffRow[]): CSSProperties {
  const largest = rows.reduce((most, row) => Math.max(most, row.oldNumber ?? 0, row.newNumber ?? 0), 0);
  return { '--line-number-chars': String(largest).length } as CSSProperties;
}

function DiffLine({ row }: { row: DiffRow }) {
  return (
    <div className={`diff-line line-${row.kind}`} data-old={row.oldNumber ?? ''} data-new={row.newNumber ?? ''}>
      <span className="diff-text">{lineText(row)}</span>
    </div>
  );
}

function lineText(row: DiffRow): ReactNode {
  if (row.changed === null) return row.text;
  const { start, end } = row.changed;
  return (
    <>
      {row.text.slice(0, start)}
      <span className="diff-changed">{row.text.slice(start, end)}</span>
      {row.text.slice(end)}
    </>
  );
}
