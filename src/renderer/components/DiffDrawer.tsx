import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { diffHeaderText, diffLimitText, emptyDiffText, listedFileChanged, withoutFileHeader, type DiffFile, type DiffSummary, type FileDiff } from '../../shared/diff.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { clampDrawerHeight, drawerMaxPx, DRAWER_KEY_STEP_PX, DRAWER_MIN_PX } from '../state/layout.ts';

export const DIFF_POLL_MS = 15_000;
const READING_TEXT = 'reading diff…';

interface DiffDrawerProps {
  api: BinnacleApi;
  worktreeId: string | null;
  open: boolean;
  refreshSignal: number;
  onToggle: () => void;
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

function listedFile(summary: DiffSummary | null, path: string): DiffFile | undefined {
  return summary?.kind === 'read' ? summary.files.find((file) => file.path === path) : undefined;
}

export function openFileOnRefresh(open: ExpandedFile, previous: DiffSummary | null, read: DiffSummary): 'close' | 'keep' | 'read' {
  const listed = listedFile(read, open.path);
  if (listed === undefined) return 'close';
  if (open.full && open.diff !== null && !listedFileChanged(listedFile(previous, open.path), listed)) return 'keep';
  return 'read';
}

export function DiffDrawer({ api, worktreeId, open, refreshSignal, onToggle }: DiffDrawerProps) {
  const [summary, setSummary] = useState<DiffSummary | null>(null);
  const [expanded, setExpanded] = useState<ExpandedFile | null>(null);
  const [height, setHeight] = useState(DRAWER_MIN_PX);
  const [listedFilesBefore, setListedFilesBefore] = useState(false);
  const latestRequest = useRef(0);
  const expandedRef = useRef<ExpandedFile | null>(null);
  const summaryRef = useRef<DiffSummary | null>(null);
  const drawerRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    expandedRef.current = expanded;
    summaryRef.current = summary;
  }, [expanded, summary]);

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
    if (!open || worktreeId === null) return;
    void refresh();
    const timer = setInterval(() => void refresh(), DIFF_POLL_MS);
    return () => clearInterval(timer);
  }, [open, worktreeId, refresh, refreshSignal]);

  const toggleFile = (file: DiffFile) => {
    if (expanded?.path === file.path) {
      setExpanded(null);
      return;
    }
    setExpanded({ path: file.path, full: false, diff: null });
    void readFile(file.path, false, latestRequest.current);
  };

  const showFull = (path: string) => {
    setExpanded({ path, full: true, diff: expanded?.diff ?? null });
    void readFile(path, true, latestRequest.current);
  };

  const containerHeight = () => drawerRef.current?.parentElement?.clientHeight ?? window.innerHeight;
  const resizeBy = (deltaPx: number) => setHeight((current) => clampDrawerHeight(current + deltaPx, containerHeight()));

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    const handle = event.currentTarget;
    const startY = event.clientY;
    const startHeight = height;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => setHeight(clampDrawerHeight(startHeight + startY - moveEvent.clientY, containerHeight()));
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowUp') resizeBy(DRAWER_KEY_STEP_PX);
    else if (event.key === 'ArrowDown') resizeBy(-DRAWER_KEY_STEP_PX);
    else return;
    event.preventDefault();
  };

  const bodyShown = open && worktreeId !== null;
  const sized = bodyShown && drawerTakesHeight(summary, listedFilesBefore);

  return (
    <section ref={drawerRef} className={`diff-drawer ${bodyShown ? 'open' : 'collapsed'}`} aria-label="Diff" style={sized ? { height } : undefined}>
      {sized && (
        <div
          className="diff-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize diff"
          aria-valuemin={DRAWER_MIN_PX}
          aria-valuemax={drawerMaxPx(containerHeight())}
          aria-valuenow={height}
          tabIndex={0}
          onPointerDown={startDrag}
          onKeyDown={resizeByKey}
        />
      )}
      <button type="button" className="diff-header" aria-expanded={bodyShown} disabled={worktreeId === null} onClick={onToggle}>
        <span>{worktreeId === null ? 'DIFF' : summary === null ? `DIFF · ${READING_TEXT}` : diffHeaderText(summary)}</span>
        <span aria-hidden="true">{bodyShown ? '▾' : '▴'}</span>
      </button>
      {bodyShown && <DiffBody worktreeId={worktreeId} summary={summary} expanded={expanded} onToggleFile={toggleFile} onShowFull={showFull} />}
    </section>
  );
}

interface DiffBodyProps {
  worktreeId: string | null;
  summary: DiffSummary | null;
  expanded: ExpandedFile | null;
  onToggleFile: (file: DiffFile) => void;
  onShowFull: (path: string) => void;
}

function DiffBody({ worktreeId, summary, expanded, onToggleFile, onShowFull }: DiffBodyProps) {
  if (worktreeId === null) return null;
  if (summary === null) return <div className="diff-body placeholder-note">{READING_TEXT}</div>;
  if (summary.kind === 'failed') {
    return (
      <div className="diff-body diff-failed" role="alert">
        Diff could not be read: {summary.error}
      </div>
    );
  }
  if (summary.files.length === 0) return <div className="diff-body placeholder-note">{emptyDiffText(summary.base)}</div>;
  return (
    <ul className="diff-body diff-files">
      {summary.files.map((file) => {
        const isOpen = expanded?.path === file.path;
        return (
          <li key={file.path}>
            <button type="button" className="diff-file-row" aria-expanded={isOpen} onClick={() => onToggleFile(file)}>
              <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
              <span className="diff-file-path">{file.path}</span>
              <span className="diff-file-count">{fileCountText(file)}</span>
            </button>
            {isOpen && <FileLines expanded={expanded} onShowFull={onShowFull} />}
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

function FileLines({ expanded, onShowFull }: { expanded: ExpandedFile; onShowFull: (path: string) => void }) {
  const diff = expanded.diff;
  if (diff === null) return <div className="diff-note">{READING_TEXT}</div>;
  if (diff.kind === 'binary') return <div className="diff-note">binary file changed</div>;
  if (diff.kind === 'untracked') return <div className="diff-note">untracked file: git diff does not list it until it is added</div>;
  if (diff.kind === 'failed') return <div className="diff-note diff-failed">{diff.error}</div>;
  const patch = withoutFileHeader(diff.lines);
  return (
    <div className="diff-lines" role="region" aria-label={`Diff of ${diff.path}`} tabIndex={0}>
      {patch.lines.map((line, index) => (
        <div key={index} className={`diff-line line-${patch.kinds[index]}`}>
          {line}
        </div>
      ))}
      {diff.limit !== null && (
        <div className="diff-truncated">
          <span>{diffLimitText({ ...diff, lines: patch.lines, totalLines: diff.totalLines - patch.hidden })}</span>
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
