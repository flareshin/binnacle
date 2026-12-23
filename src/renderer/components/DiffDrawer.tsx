import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { diffHeaderText, emptyDiffText, listedFileKey, type DiffFile, type DiffSummary, type ListedFile } from '../../shared/diff.ts';
import { DRAWER_MIN_PX } from '../../shared/drawerHeight.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { FOLDER_GONE_TEXT } from '../../shared/worktreeFolder.ts';
import { foldsOf, withFolds, withShownFolds, type SectionFolds, type WorktreeFolds } from '../state/diffFolds.ts';
import { filterShown, noMatchText, shownFiles } from '../state/diffList.ts';
import { newLineFile, reviewMatchesFile, type LineLink } from '../state/taskFlow.ts';
import { limitedDiffRead } from '../state/diffReads.ts';
import { leftWithFocus } from '../state/focusLoss.ts';
import { focusAfterUnlisting, focusOnRowOrDrawer, openFileOnRefresh, rowAfterClose, stepOrigin, type DrawerFocus, type FileStep } from '../state/diffSections.ts';
import { clampDrawerHeight, drawerMaxPx, DRAWER_KEY_STEP_PX, neighborId, shownDrawerHeight } from '../state/layout.ts';
import { KEY_COMMIT_DELAY_MS } from '../state/paneSplitterControl.ts';
import { DiffAllFiles, FoldAllControl, type AllFilesView } from './DiffAllFiles.tsx';
import { ADD_TO_CHAT_LABEL, addToChatTip, hasSelectedDiffLines, selectedDiffNote } from '../state/diffNote.ts';
import { READING_TEXT } from './DiffFileLines.tsx';
import { DiffFileFilter, DiffFileList, type ExpandedFile, type FinderNote } from './DiffFileList.tsx';
import { describedTip, tip } from './Tooltip.tsx';

export const DIFF_POLL_MS = 15_000;

interface DiffDrawerProps {
  readInventory: BinnacleApi['diffSummary'];
  jump?: LineLink | null;
  api: BinnacleApi;
  worktreeId: string | null;
  open: boolean;
  folderGone: boolean;
  refreshSignal: number;
  storedHeight: number | null;
  onToggle: () => void;
  chatTakesNote: boolean;
  onAddToChat: (note: string) => void;
}

export function drawerReadsDiff(open: boolean, worktreeId: string | null, folderGone: boolean): boolean {
  return open && worktreeId !== null && !folderGone;
}

export function drawerHeaderText(open: boolean, worktreeId: string | null, folderGone: boolean, summary: DiffSummary | null): string {
  if (!open || worktreeId === null || folderGone) return 'DIFF';
  return summary === null ? `DIFF · ${READING_TEXT}` : diffHeaderText(summary);
}

function listsFiles(summary: DiffSummary): boolean {
  return summary.kind === 'read' && summary.files.length > 0;
}

export function drawerTakesHeight(summary: DiffSummary | null, listedFilesBefore: boolean): boolean {
  return summary === null ? listedFilesBefore : listsFiles(summary);
}

const FILE_STEP_KEYS: ReadonlyMap<string, FileStep> = new Map([
  [']', 1],
  ['[', -1],
]);

export function fileStepForKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>): FileStep | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  return FILE_STEP_KEYS.get(event.key) ?? null;
}

const TEXT_ENTRY_TAGS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA']);

export function entersText(target: EventTarget | null): boolean {
  return target !== null && 'tagName' in target && TEXT_ENTRY_TAGS.has(String(target.tagName));
}

export function steppedFile(files: readonly DiffFile[], current: ListedFile | null, step: FileStep): DiffFile | null {
  const next = neighborId(files.map(listedFileKey), current === null ? null : listedFileKey(current), step);
  return files.find((file) => listedFileKey(file) === next) ?? null;
}

const DRAWER_BODY = 'drawer-body';

export function DiffDrawer({ readInventory, jump, api, worktreeId, open, folderGone, refreshSignal, storedHeight, onToggle, chatTakesNote, onAddToChat }: DiffDrawerProps) {
  const [summary, setSummary] = useState<DiffSummary | null>(null);
  const [staleReview, setStaleReview] = useState(false);
  const [target, setTarget] = useState<typeof jump>(null);
  const [expanded, setExpanded] = useState<ExpandedFile | null>(null);
  const [draggedHeight, setDraggedHeight] = useState<number | null>(null);
  const [tallest, setTallest] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const [allFiles, setAllFiles] = useState(false);
  const [query, setQuery] = useState('');
  const [containerHeight, setContainerHeight] = useState(0);
  const [listedFilesBefore, setListedFilesBefore] = useState(false);
  const [finderNote, setFinderNote] = useState<FinderNote | null>(null);
  const [focusRequest, setFocusRequest] = useState<DrawerFocus | null>(null);
  const [folds, setFolds] = useState<WorktreeFolds>(() => new Map());
  const latestRequest = useRef(0);
  const expandedRef = useRef<ExpandedFile | null>(null);
  const summaryRef = useRef<DiffSummary | null>(null);
  const queryRef = useRef('');
  const summaryWorktree = useRef<string | null>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const [linesSelected, setLinesSelected] = useState(false);
  useEffect(() => {
    const noteSelection = () => setLinesSelected(hasSelectedDiffLines(document.getSelection(), drawerRef.current));
    document.addEventListener('selectionchange', noteSelection);
    return () => document.removeEventListener('selectionchange', noteSelection);
  }, []);
  const addSelectionToChat = () => {
    const note = selectedDiffNote(document.getSelection(), drawerRef.current);
    if (note !== null) onAddToChat(note);
  };
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const allFilesView = useRef<AllFilesView>(null);
  const keyCommitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    expandedRef.current = expanded;
    summaryRef.current = summary;
    queryRef.current = query;
  }, [expanded, summary, query]);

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
    if (focusRequest.key === null) {
      (drawerRef.current?.querySelector<HTMLElement>('.diff-filter-input') ?? drawerRef.current?.querySelector<HTMLElement>('.diff-toggle'))?.focus();
      return;
    }
    const row = rowRefs.current.get(focusRequest.key);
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
    async (file: ListedFile, full: boolean, request: number) => {
      if (worktreeId === null) return;
      const diff = await limitedDiffRead(() => api.diffFile(worktreeId, file.path, file.change, full));
      if (latestRequest.current === request) setExpanded((current) => (current !== null && listedFileKey(current) === listedFileKey(file) ? { ...current, full, diff } : current));
    },
    [api, worktreeId],
  );

  const focusedRowOf = useCallback((files: readonly DiffFile[]) => files.find((file) => rowRefs.current.get(listedFileKey(file)) === document.activeElement) ?? null, []);

  const closeUnlisted = useCallback((closed: ListedFile, read: DiffSummary) => {
    const focused = rowRefs.current.get(listedFileKey(closed))?.closest('li')?.contains(document.activeElement) ?? false;
    setExpanded(null);
    if (focused) setFocusRequest(focusOnRowOrDrawer(read.kind === 'read' ? rowAfterClose(shownFiles(read.files, queryRef.current), closed.path) : null));
  }, []);

  const handledJump = useRef<typeof jump>(null);
  const refresh = useCallback(async () => {
    if (worktreeId === null) return;
    const request = ++latestRequest.current;
    const read = await readInventory(worktreeId);
    if (latestRequest.current !== request) return;
    const previous = summaryRef.current;
    const focusedRow = previous?.kind === 'read' ? focusedRowOf(previous.files) : null;
    summaryWorktree.current = worktreeId;
    setSummary(read);
    setListedFilesBefore(listsFiles(read));
    if (jump && jump !== handledJump.current) {
      handledJump.current = jump;
      setStaleReview(false);
      const file = read.kind === 'read' && newLineFile(read.files, jump.path);
      if (file) {
        setAllFiles(false);
        setQuery('');
        setFinderNote(null);
        setTarget(jump);
        setExpanded({ path: file.path, change: file.change, full: true, diff: null });
        await readFile(file, true, request);
        return;
      }
      if (jump.reviewPrompt) setStaleReview(true);
    }
    const current = expandedRef.current;
    if (current === null) {
      const focus = focusAfterUnlisting(read.kind === 'read' ? shownFiles(read.files, queryRef.current) : [], focusedRow);
      if (focus !== null) setFocusRequest(focus);
      return;
    }
    const next = openFileOnRefresh({ key: listedFileKey(current), diff: current.diff }, previous, read);
    if (next === 'close') closeUnlisted(current, read);
    if (next === 'read') await readFile(current, current.full, request);
  }, [worktreeId, readFile, closeUnlisted, focusedRowOf, readInventory, jump]);

  useEffect(() => {
    latestRequest.current++;
    setSummary(null);
    setExpanded(null);
    setQuery('');
    setTarget(null);
    setStaleReview(false);
  }, [worktreeId]);

  const shown = useMemo(() => (summary?.kind === 'read' ? shownFiles(summary.files, query) : []), [summary, query]);
  const shownFolds = foldsOf(folds, worktreeId);

  useEffect(() => {
    if (!allFiles || worktreeId === null || summaryWorktree.current !== worktreeId || summary?.kind !== 'read') return;
    setFolds((current) => withShownFolds(current, worktreeId, summary.files, shown));
  }, [allFiles, worktreeId, summary, shown]);

  const fold = useCallback(
    (key: string, folded: boolean) => {
      if (worktreeId !== null) setFolds((current) => withFolds(current, worktreeId, [key], folded));
    },
    [worktreeId],
  );

  const foldAll = (folded: boolean) => {
    if (worktreeId === null) return;
    allFilesView.current?.keepPlace();
    const keys = shown.map(listedFileKey);
    setFolds((current) => withFolds(current, worktreeId, keys, folded));
  };

  useEffect(() => {
    if (!drawerReadsDiff(open, worktreeId, folderGone)) return;
    void refresh();
    const timer = setInterval(() => void refresh(), DIFF_POLL_MS);
    return () => clearInterval(timer);
  }, [open, worktreeId, folderGone, refresh, refreshSignal]);

  useEffect(() => {
    if (open) return;
    latestRequest.current++;
    summaryWorktree.current = null;
    setSummary(null);
  }, [open]);

  useEffect(() => {
    if (!target) return;
    if (!open || allFiles || expanded?.path !== target.path) {
      setTarget(null);
      return;
    }
    if (!expanded.diff) return;
    if (target.reviewPrompt && !reviewMatchesFile(target.reviewPrompt, expanded.diff)) {
      setTarget(null);
      setStaleReview(true);
      setFocusRequest({ key: listedFileKey(expanded) });
      return;
    }
    const line = drawerRef.current?.querySelector<HTMLElement>('.diff-line[data-new="' + target.line + '"]');
    if (!line) {
      setTarget(null);
      setFinderNote({ path: target.path, error: 'Line ' + target.line + ' is outside the current diff.' });
      setFocusRequest({ key: listedFileKey(expanded) });
      return;
    }
    setFinderNote(null);
    line.tabIndex = -1;
    line.focus({ preventScroll: true });
    line.scrollIntoView({ block: 'center' });
    setTarget(null);
  }, [target, expanded, open, allFiles]);

  const isExpanded = (file: ListedFile) => expanded !== null && listedFileKey(expanded) === listedFileKey(file);

  const openFile = (file: ListedFile) => {
    if (isExpanded(file)) return;
    setExpanded({ path: file.path, change: file.change, full: false, diff: null });
    setFinderNote(null);
    void readFile(file, false, latestRequest.current);
  };

  const toggleFile = (file: DiffFile) => {
    if (!isExpanded(file)) {
      openFile(file);
      return;
    }
    setExpanded(null);
    setFocusRequest({ key: listedFileKey(file) });
  };

  const stepFile = (step: FileStep) => {
    if (allFiles) {
      allFilesView.current?.step(step);
      return;
    }
    const next = steppedFile(shown, stepOrigin(shown, expanded, focusedRowOf(shown)), step);
    if (next === null) return;
    openFile(next);
    setFocusRequest({ key: listedFileKey(next) });
  };

  const showFull = (file: ListedFile) => {
    setExpanded({ path: file.path, change: file.change, full: true, diff: expanded?.diff ?? null });
    void readFile(file, true, latestRequest.current);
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
  const heldBody = useRef<typeof DRAWER_BODY | null>(null);
  useEffect(() => {
    if (!leftWithFocus(bodyShown ? [DRAWER_BODY] : [], heldBody.current, document.activeElement === document.body)) return;
    heldBody.current = null;
    drawerRef.current?.querySelector<HTMLElement>('.diff-toggle')?.focus();
  }, [bodyShown]);
  const listedCount = summary?.kind === 'read' ? summary.files.length : 0;
  const filterVisible = sized && filterShown(listedCount);

  const stepByKey = (event: KeyboardEvent<HTMLElement>) => {
    const step = fileStepForKey(event);
    if (step === null || !sized || entersText(event.target)) return;
    event.preventDefault();
    stepFile(step);
  };

  const headerText = drawerHeaderText(open, worktreeId, folderGone, summary);

  return (
    <section
      ref={drawerRef}
      className={`diff-drawer ${bodyShown ? 'open' : 'collapsed'}`}
      aria-label="Diff"
      style={sized ? { height } : undefined}
      onKeyDown={stepByKey}
      onFocus={() => {
        heldBody.current = DRAWER_BODY;
      }}
      onBlur={(event) => {
        if (event.currentTarget.isConnected) heldBody.current = null;
      }}
    >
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
        <button type="button" className="diff-toggle" aria-expanded={bodyShown} disabled={worktreeId === null} {...tip(headerText)} onClick={onToggle}>
          <span>{headerText}</span>
          <span aria-hidden="true">{bodyShown ? '▾' : '▴'}</span>
        </button>
        {sized && (
          <div className="diff-controls" role="group" aria-label="Diff view">
            <button type="button" className="diff-control" aria-pressed={allFiles} {...describedTip('Show every listed file one under another, to read the whole change by scrolling; press again to open one file at a time.')} onClick={() => setAllFiles((current) => !current)}>
              All files
            </button>
            {allFiles && shown.length > 0 && <FoldAllControl files={shown} folds={shownFolds} onFoldAll={foldAll} />}
            <button type="button" className="diff-control" aria-keyshortcuts="[" {...describedTip(stepTip(allFiles, 'previous'))} onClick={() => stepFile(-1)}>
              Prev file
            </button>
            <button type="button" className="diff-control" aria-keyshortcuts="]" {...describedTip(stepTip(allFiles, 'next'))} onClick={() => stepFile(1)}>
              Next file
            </button>
            <button type="button" className="diff-control" disabled={!chatTakesNote || !linesSelected} {...describedTip(addToChatTip(chatTakesNote, linesSelected))} onMouseDown={(event) => event.preventDefault()} onClick={addSelectionToChat}>
              {ADD_TO_CHAT_LABEL}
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
      {open && staleReview && (
        <div className="review-warning" role="alert">
          Review is out of date or the patch cannot be verified. Review current changes before using this line.
          <button type="button" className="link-btn" onClick={() => setStaleReview(false)}>Dismiss</button>
        </div>
      )}
      {filterVisible && <DiffFileFilter query={query} shown={shown.length} listed={listedCount} onQuery={setQuery} />}
      {bodyShown && (
        <DiffBody
          api={api}
          worktreeId={worktreeId}
          folderGone={folderGone}
          summary={summary}
          shown={shown}
          query={query}
          allFiles={allFiles}
          allFilesView={allFilesView}
          folds={shownFolds}
          expanded={expanded}
          wrapped={wrapped}
          finderNote={finderNote}
          rowRefs={rowRefs.current}
          onFold={fold}
          onToggleFile={toggleFile}
          onShowFull={showFull}
          onShowInFinder={(path) => void showInFinder(path)}
        />
      )}
    </section>
  );
}

function stepTip(allFiles: boolean, direction: 'previous' | 'next'): string {
  const key = direction === 'previous' ? '[' : ']';
  const action = allFiles ? `Scroll to the ${direction} file's header.` : `Open the ${direction} listed file.`;
  return `${action} Key: ${key} while the diff has focus.`;
}

interface DiffBodyProps {
  api: BinnacleApi;
  worktreeId: string | null;
  folderGone: boolean;
  summary: DiffSummary | null;
  shown: readonly DiffFile[];
  query: string;
  allFiles: boolean;
  allFilesView: RefObject<AllFilesView | null>;
  folds: SectionFolds;
  expanded: ExpandedFile | null;
  wrapped: boolean;
  finderNote: FinderNote | null;
  rowRefs: Map<string, HTMLButtonElement>;
  onFold: (key: string, folded: boolean) => void;
  onToggleFile: (file: DiffFile) => void;
  onShowFull: (file: ListedFile) => void;
  onShowInFinder: (path: string) => void;
}

function DiffBody({ api, worktreeId, folderGone, summary, shown, query, allFiles, allFilesView, folds, expanded, wrapped, finderNote, rowRefs, onFold, onToggleFile, onShowFull, onShowInFinder }: DiffBodyProps) {
  if (worktreeId === null) return null;
  if (folderGone) return <div className="diff-body placeholder-note">{FOLDER_GONE_TEXT}</div>;
  if (summary === null) return <div className="diff-body placeholder-note">{READING_TEXT}</div>;
  if (summary.kind === 'failed') {
    return (
      <div className="diff-body diff-failed" role="alert">
        Diff could not be read: {withUnseenEscaped(summary.error)}
      </div>
    );
  }
  if (summary.files.length === 0) return <div className="diff-body placeholder-note">{emptyDiffText(summary.base)}</div>;
  if (shown.length === 0) return <div className="diff-body placeholder-note">{noMatchText(query)}</div>;
  if (allFiles) {
    return <DiffAllFiles key={worktreeId} ref={allFilesView} api={api} worktreeId={worktreeId} summary={summary} files={shown} folds={folds} wrapped={wrapped} finderNote={finderNote} onFold={onFold} onShowInFinder={onShowInFinder} />;
  }
  return <DiffFileList files={shown} expanded={expanded} wrapped={wrapped} finderNote={finderNote} rowRefs={rowRefs} onToggleFile={onToggleFile} onShowFull={onShowFull} onShowInFinder={onShowInFinder} />;
}
