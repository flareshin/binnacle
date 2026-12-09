import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref, type RefObject } from 'react';
import { listedFileKey, type DiffFile, type DiffSummary } from '../../shared/diff.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { foldAllAction, foldedKeys, foldedText, isFolded, type SectionFolds } from '../state/diffFolds.ts';
import { fileGroups } from '../state/diffList.ts';
import { limitedDiffRead } from '../state/diffReads.ts';
import {
  ALL_FILES_NEAR_MARGIN,
  anchoredScrollTop,
  bodiesOnRefresh,
  estimatedBody,
  measuredAfterRedraw,
  readsToStart,
  scrollTopHolding,
  sectionMinHeight,
  sectionResize,
  sectionsToDrop,
  steppedSectionIndex,
  viewAnchor,
  wantedSections,
  withFullRead,
  withReadDone,
  withReadsStarted,
  type FileStep,
  type SectionBodies,
  type SectionBody,
  type MeasuredSection,
  type SectionBox,
  type SectionResize,
  type SectionStep,
  type ViewAnchor,
} from '../state/diffSections.ts';
import { FileLines, READING_TEXT } from './DiffFileLines.tsx';
import { FileFacts, FinderError, finderErrorFor, GroupHeading, ShowInFinderButton, type FinderNote } from './DiffFileList.tsx';
import { describedTip } from './Tooltip.tsx';

export interface AllFilesView {
  step: (step: FileStep) => void;
  keepPlace: () => void;
}

interface DiffAllFilesProps {
  api: Pick<BinnacleApi, 'diffFile'>;
  worktreeId: string;
  summary: DiffSummary;
  files: readonly DiffFile[];
  folds: SectionFolds;
  wrapped: boolean;
  finderNote: FinderNote | null;
  onFold: (key: string, folded: boolean) => void;
  onShowInFinder: (path: string) => void;
  ref?: Ref<AllFilesView>;
}

const SECTION_SELECTOR = '.diff-section';
const PLACEHOLDER_SELECTOR = '.diff-section-placeholder';
const TOGGLE_SELECTOR = '.diff-section-toggle';
const FOLDED_CLASS = 'folded';
const PATH_SEPARATOR = '\0';

const FOLD_ALL_TEXT = {
  fold: { label: 'Fold all', tip: 'Fold every shown file to its header.' },
  unfold: { label: 'Unfold all', tip: 'Unfold every shown file.' },
} as const;

export function FoldAllControl({ files, folds, onFoldAll }: { files: readonly DiffFile[]; folds: SectionFolds; onFoldAll: (folded: boolean) => void }) {
  const action = foldAllAction(folds, files);
  const text = FOLD_ALL_TEXT[action];
  return (
    <button type="button" className="diff-control" {...describedTip(text.tip)} onClick={() => onFoldAll(action === 'fold')}>
      {text.label}
    </button>
  );
}

export function DiffAllFiles({ api, worktreeId, summary, files, folds, wrapped, finderNote, onFold, onShowInFinder, ref }: DiffAllFilesProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const orderKey = files.map(listedFileKey).join(PATH_SEPARATOR);
  const order = useMemo(() => (orderKey === '' ? [] : orderKey.split(PATH_SEPARATOR)), [orderKey]);
  const listed = useMemo(() => new Map(files.map((file) => [listedFileKey(file), file])), [files]);
  const { near, heights } = useNearSections(scrollRef, order);
  const { onSectionRedrawn, keepPlace } = useScrollHeldAcrossResizes(scrollRef, order, folds);
  const folded = useMemo(() => foldedKeys(folds, files), [folds, files]);
  const wanted = useMemo(() => wantedSections(order, near, folded), [order, near, folded]);
  const { bodies, showFull } = useSectionBodies(api, worktreeId, summary, listed, order, wanted);
  const lastStep = useRef<SectionStep | null>(null);
  const foldKeepingPlace = useCallback(
    (key: string, folded: boolean) => {
      keepPlace();
      onFold(key, folded);
    },
    [keepPlace, onFold],
  );

  useImperativeHandle(ref, () => ({
    keepPlace,
    step: (step) => {
      const root = scrollRef.current;
      if (root === null) return;
      const sections = [...root.querySelectorAll<HTMLElement>(SECTION_SELECTOR)];
      const index = steppedSectionIndex(
        sections.map((section) => section.offsetTop),
        root.scrollTop,
        step,
        lastStep.current,
      );
      if (index === null) return;
      root.scrollTo({ top: sections[index]!.offsetTop });
      lastStep.current = { index, scrollTop: root.scrollTop };
      sections[index]!.querySelector<HTMLElement>(TOGGLE_SELECTOR)?.focus({ preventScroll: true });
    },
  }));

  return (
    <div ref={scrollRef} className="diff-body diff-all-files">
      {fileGroups(files).map((group) => (
        <div key={group.group} className="diff-group">
          <GroupHeading group={group} />
          {group.files.map((file) => {
            const key = listedFileKey(file);
            return (
              <FileSection
                key={key}
                file={file}
                folded={isFolded(folds, file)}
                body={bodies.get(key)}
                rememberedHeight={heights.get(key)}
                wrapped={wrapped}
                finderError={finderErrorFor(finderNote, file.path)}
                onFold={foldKeepingPlace}
                onShowFull={showFull}
                onShowInFinder={onShowInFinder}
                onRedrawn={onSectionRedrawn}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

interface FileSectionProps {
  file: DiffFile;
  folded: boolean;
  body: SectionBody | undefined;
  rememberedHeight: number | undefined;
  wrapped: boolean;
  finderError: string | null;
  onFold: (key: string, folded: boolean) => void;
  onShowFull: (key: string) => void;
  onShowInFinder: (path: string) => void;
  onRedrawn: (section: HTMLElement) => void;
}

function FileSection({ file, folded, body, rememberedHeight, wrapped, finderError, onFold, onShowFull, onShowInFinder, onRedrawn }: FileSectionProps) {
  const key = listedFileKey(file);
  const loaded = body !== undefined && body.diff !== null;
  const sectionRef = useRef<HTMLElement>(null);
  const showFull = useCallback(() => onShowFull(key), [onShowFull, key]);
  useLayoutEffect(() => {
    if (sectionRef.current !== null) onRedrawn(sectionRef.current);
  }, [loaded, onRedrawn]);
  const minHeight = sectionMinHeight({ folded, loaded }, rememberedHeight);
  return (
    <section ref={sectionRef} className={folded ? `diff-section ${FOLDED_CLASS}` : 'diff-section'} data-key={key} aria-label={withUnseenEscaped(file.path)} style={minHeight === undefined ? undefined : { minHeight }}>
      <header className="diff-section-header">
        <button type="button" className="diff-section-toggle" aria-expanded={!folded} onClick={() => onFold(key, !folded)}>
          <span aria-hidden="true">{folded ? '▸' : '▾'}</span>
          <FileFacts file={file} />
          {folded && <span className="diff-file-mark">{foldedText(file)}</span>}
        </button>
        <ShowInFinderButton file={file} onShowInFinder={onShowInFinder} />
        <FinderError error={finderError} />
      </header>
      {!folded && (loaded ? <FileLines diff={body.diff} wrapped={wrapped} onShowFull={showFull} /> : <SectionPlaceholder file={file} reading={body !== undefined} />)}
    </section>
  );
}

function SectionPlaceholder({ file, reading }: { file: DiffFile; reading: boolean }) {
  const estimate = estimatedBody(file);
  const shape = estimate.kind === 'note' ? ' note' : estimate.cut ? ' cut' : '';
  const style = estimate.kind === 'rows' ? ({ '--estimated-rows': estimate.rows } as CSSProperties) : undefined;
  return (
    <div className={`diff-section-placeholder${shape}`} style={style}>
      {reading ? READING_TEXT : null}
    </div>
  );
}

interface NearSections {
  near: ReadonlySet<string>;
  heights: ReadonlyMap<string, number>;
}

interface SectionCrossing {
  key: string;
  near: boolean;
  height: number;
}

function useNearSections(scrollRef: RefObject<HTMLDivElement | null>, order: readonly string[]): NearSections {
  const [sections, setSections] = useState<NearSections>(() => ({ near: new Set(), heights: new Map() }));
  useLayoutEffect(() => {
    const root = scrollRef.current;
    if (root === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const crossings = entries.flatMap((entry) => {
          const key = (entry.target as HTMLElement).dataset.key;
          return key === undefined ? [] : [{ key, near: entry.isIntersecting, height: entry.boundingClientRect.height }];
        });
        setSections((current) => afterCrossings(current, crossings));
      },
      { root, rootMargin: ALL_FILES_NEAR_MARGIN },
    );
    for (const section of root.querySelectorAll(SECTION_SELECTOR)) observer.observe(section);
    return () => observer.disconnect();
  }, [scrollRef, order]);
  return sections;
}

interface HeldScroll {
  onSectionRedrawn: (section: HTMLElement) => void;
  keepPlace: () => void;
}

interface KeptPlace {
  anchor: ViewAnchor | null;
}

function useScrollHeldAcrossResizes(scrollRef: RefObject<HTMLDivElement | null>, order: readonly string[], folds: SectionFolds): HeldScroll {
  const measured = useRef(new WeakMap<Element, MeasuredSection>());
  const keptPlace = useRef<KeptPlace | null>(null);
  useLayoutEffect(() => {
    const root = scrollRef.current;
    if (root === null) return;
    const observer = new ResizeObserver((entries) => {
      const resizes = entries.flatMap((entry): SectionResize[] => {
        const now = measuredNow(entry.target, entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height);
        const resize = sectionResize(measured.current.get(entry.target), now, (entry.target as HTMLElement).offsetTop);
        measured.current.set(entry.target, now);
        return resize === null ? [] : [resize];
      });
      const held = scrollTopHolding(root.scrollTop, resizes);
      if (held !== root.scrollTop) root.scrollTop = held;
    });
    for (const section of root.querySelectorAll(SECTION_SELECTOR)) observer.observe(section);
    return () => observer.disconnect();
  }, [scrollRef, order]);

  useLayoutEffect(() => {
    const root = scrollRef.current;
    const kept = keptPlace.current;
    keptPlace.current = null;
    if (root === null || kept === null) return;
    const sections = [...root.querySelectorAll<HTMLElement>(SECTION_SELECTOR)];
    for (const section of sections) measured.current.set(section, measuredNow(section, section.getBoundingClientRect().height));
    const { anchor } = kept;
    if (anchor === null) return;
    const anchored = sections.find((section) => section.dataset.key === anchor.key);
    if (anchored !== undefined) root.scrollTop = anchoredScrollTop(anchor, { top: anchored.offsetTop, folded: isDrawnFolded(anchored) });
  }, [scrollRef, folds]);

  const keepPlace = useCallback(() => {
    const root = scrollRef.current;
    if (root === null) return;
    const boxes = [...root.querySelectorAll<HTMLElement>(SECTION_SELECTOR)].flatMap((section): SectionBox[] => {
      const key = section.dataset.key;
      return key === undefined ? [] : [{ key, top: section.offsetTop, height: section.offsetHeight, folded: isDrawnFolded(section) }];
    });
    keptPlace.current = { anchor: viewAnchor(boxes, root.scrollTop) };
  }, [scrollRef]);

  const onSectionRedrawn = useCallback((section: HTMLElement) => {
    const kept = measuredAfterRedraw(measured.current.get(section), measuredNow(section, section.getBoundingClientRect().height));
    if (kept !== undefined) measured.current.set(section, kept);
  }, []);

  return { onSectionRedrawn, keepPlace };
}

function isDrawnFolded(section: Element): boolean {
  return section.classList.contains(FOLDED_CLASS);
}

function measuredNow(section: Element, height: number): MeasuredSection {
  return { height, placeholder: section.querySelector(PLACEHOLDER_SELECTOR) !== null };
}

function afterCrossings(current: NearSections, crossings: readonly SectionCrossing[]): NearSections {
  const near = new Set(current.near);
  const heights = new Map(current.heights);
  for (const crossing of crossings) {
    if (crossing.near) near.add(crossing.key);
    else near.delete(crossing.key);
    heights.set(crossing.key, crossing.height);
  }
  return { near, heights };
}

function useSectionBodies(api: Pick<BinnacleApi, 'diffFile'>, worktreeId: string, summary: DiffSummary, listed: ReadonlyMap<string, DiffFile>, order: readonly string[], wanted: readonly string[]) {
  const [bodies, setBodies] = useState<SectionBodies>(() => new Map());
  const [settledReads, setSettledReads] = useState(0);
  const inFlight = useRef(0);
  const nextReadId = useRef(0);
  const previousSummary = useRef(summary);
  const wantedRef = useRef<ReadonlySet<string>>(new Set(wanted));

  useLayoutEffect(() => {
    wantedRef.current = new Set(wanted);
  }, [wanted]);

  useEffect(() => {
    const previous = previousSummary.current;
    previousSummary.current = summary;
    if (previous === summary) return;
    setBodies((current) => bodiesOnRefresh(current, wantedRef.current, previous, summary));
  }, [summary]);

  const readBody = useCallback(
    async (key: string, full: boolean, readId: number) => {
      const file = listed.get(key)!;
      inFlight.current += 1;
      try {
        const diff = await limitedDiffRead(() => api.diffFile(worktreeId, file.path, file.change, full));
        setBodies((current) => withReadDone(current, key, readId, diff));
      } finally {
        inFlight.current -= 1;
        setSettledReads((count) => count + 1);
      }
    },
    [api, worktreeId, listed],
  );

  useEffect(() => {
    const starts = readsToStart(wanted, bodies, inFlight.current);
    if (starts.length === 0) return;
    const started = new Map(starts.map((key) => [key, ++nextReadId.current]));
    setBodies((current) => withReadsStarted(current, started));
    for (const [key, readId] of started) void readBody(key, bodies.get(key)?.full ?? false, readId);
  }, [wanted, bodies, settledReads, readBody]);

  useEffect(() => {
    const dropped = sectionsToDrop(order, wanted, bodies);
    if (dropped.length === 0) return;
    setBodies((current) => {
      const next = new Map(current);
      for (const key of dropped) next.delete(key);
      return next;
    });
  }, [order, wanted, bodies]);

  const showFull = useCallback((key: string) => setBodies((current) => withFullRead(current, key)), []);
  return { bodies, showFull };
}
