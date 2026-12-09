import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref, type RefObject } from 'react';
import type { DiffFile, DiffSummary } from '../../shared/diff.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { fileGroups } from '../state/diffList.ts';
import { limitedDiffRead } from '../state/diffReads.ts';
import {
  ALL_FILES_NEAR_MARGIN,
  bodiesOnRefresh,
  estimatedBody,
  measuredAfterRedraw,
  readsToStart,
  scrollTopHolding,
  sectionResize,
  sectionsToDrop,
  steppedSectionIndex,
  wantedSections,
  withFullRead,
  withReadDone,
  withReadsStarted,
  type FileStep,
  type SectionBodies,
  type SectionBody,
  type MeasuredSection,
  type SectionResize,
  type SectionStep,
} from '../state/diffSections.ts';
import { FileLines, READING_TEXT } from './DiffFileLines.tsx';
import { FileFacts, FinderError, finderErrorFor, GroupHeading, ShowInFinderButton, type FinderNote } from './DiffFileList.tsx';

export interface AllFilesView {
  step: (step: FileStep) => void;
}

interface DiffAllFilesProps {
  api: Pick<BinnacleApi, 'diffFile'>;
  worktreeId: string;
  summary: DiffSummary;
  files: readonly DiffFile[];
  wrapped: boolean;
  finderNote: FinderNote | null;
  onShowInFinder: (path: string) => void;
  ref?: Ref<AllFilesView>;
}

const SECTION_SELECTOR = '.diff-section';
const PLACEHOLDER_SELECTOR = '.diff-section-placeholder';
const PATH_SEPARATOR = '\0';

export function DiffAllFiles({ api, worktreeId, summary, files, wrapped, finderNote, onShowInFinder, ref }: DiffAllFilesProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const orderKey = files.map((file) => file.path).join(PATH_SEPARATOR);
  const order = useMemo(() => (orderKey === '' ? [] : orderKey.split(PATH_SEPARATOR)), [orderKey]);
  const { near, heights } = useNearSections(scrollRef, order);
  const onSectionRedrawn = useScrollHeldAcrossResizes(scrollRef, order);
  const wanted = useMemo(() => wantedSections(order, near), [order, near]);
  const { bodies, showFull } = useSectionBodies(api, worktreeId, summary, order, wanted);
  const lastStep = useRef<SectionStep | null>(null);

  useImperativeHandle(ref, () => ({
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
      sections[index]!.querySelector<HTMLElement>('.diff-section-header')?.focus({ preventScroll: true });
    },
  }));

  return (
    <div ref={scrollRef} className="diff-body diff-all-files">
      {fileGroups(files).map((group) => (
        <div key={group.group} className="diff-group">
          <GroupHeading group={group} />
          {group.files.map((file) => (
            <FileSection
              key={file.path}
              file={file}
              body={bodies.get(file.path)}
              rememberedHeight={heights.get(file.path)}
              wrapped={wrapped}
              finderError={finderErrorFor(finderNote, file.path)}
              onShowFull={showFull}
              onShowInFinder={onShowInFinder}
              onRedrawn={onSectionRedrawn}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

interface FileSectionProps {
  file: DiffFile;
  body: SectionBody | undefined;
  rememberedHeight: number | undefined;
  wrapped: boolean;
  finderError: string | null;
  onShowFull: (path: string) => void;
  onShowInFinder: (path: string) => void;
  onRedrawn: (section: HTMLElement) => void;
}

function FileSection({ file, body, rememberedHeight, wrapped, finderError, onShowFull, onShowInFinder, onRedrawn }: FileSectionProps) {
  const loaded = body !== undefined && body.diff !== null;
  const sectionRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (sectionRef.current !== null) onRedrawn(sectionRef.current);
  }, [loaded, onRedrawn]);
  return (
    <section ref={sectionRef} className="diff-section" data-path={file.path} aria-label={file.path} style={loaded || rememberedHeight === undefined ? undefined : { minHeight: rememberedHeight }}>
      <header className="diff-section-header" tabIndex={-1}>
        <FileFacts file={file} />
        <ShowInFinderButton path={file.path} onShowInFinder={onShowInFinder} />
        <FinderError error={finderError} />
      </header>
      {loaded ? <FileLines diff={body.diff} wrapped={wrapped} onShowFull={onShowFull} /> : <SectionPlaceholder file={file} reading={body !== undefined} />}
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
  path: string;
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
          const path = (entry.target as HTMLElement).dataset.path;
          return path === undefined ? [] : [{ path, near: entry.isIntersecting, height: entry.boundingClientRect.height }];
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

function useScrollHeldAcrossResizes(scrollRef: RefObject<HTMLDivElement | null>, order: readonly string[]): (section: HTMLElement) => void {
  const measured = useRef(new WeakMap<Element, MeasuredSection>());
  useLayoutEffect(() => {
    const root = scrollRef.current;
    if (root === null) return;
    const observer = new ResizeObserver((entries) => {
      const resizes = entries.flatMap((entry): SectionResize[] => {
        const now = { height: entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height, placeholder: holdsPlaceholder(entry.target) };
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
  return useCallback((section: HTMLElement) => {
    const now = { height: section.getBoundingClientRect().height, placeholder: holdsPlaceholder(section) };
    const kept = measuredAfterRedraw(measured.current.get(section), now);
    if (kept !== undefined) measured.current.set(section, kept);
  }, []);
}

function holdsPlaceholder(section: Element): boolean {
  return section.querySelector(PLACEHOLDER_SELECTOR) !== null;
}

function afterCrossings(current: NearSections, crossings: readonly SectionCrossing[]): NearSections {
  const near = new Set(current.near);
  const heights = new Map(current.heights);
  for (const crossing of crossings) {
    if (crossing.near) near.add(crossing.path);
    else near.delete(crossing.path);
    heights.set(crossing.path, crossing.height);
  }
  return { near, heights };
}

function useSectionBodies(api: Pick<BinnacleApi, 'diffFile'>, worktreeId: string, summary: DiffSummary, order: readonly string[], wanted: readonly string[]) {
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
    async (path: string, full: boolean, readId: number) => {
      inFlight.current += 1;
      try {
        const diff = await limitedDiffRead(() => api.diffFile(worktreeId, path, full));
        setBodies((current) => withReadDone(current, path, readId, diff));
      } finally {
        inFlight.current -= 1;
        setSettledReads((count) => count + 1);
      }
    },
    [api, worktreeId],
  );

  useEffect(() => {
    const starts = readsToStart(wanted, bodies, inFlight.current);
    if (starts.length === 0) return;
    const started = new Map(starts.map((path) => [path, ++nextReadId.current]));
    setBodies((current) => withReadsStarted(current, started));
    for (const [path, readId] of started) void readBody(path, bodies.get(path)?.full ?? false, readId);
  }, [wanted, bodies, settledReads, readBody]);

  useEffect(() => {
    const dropped = sectionsToDrop(order, wanted, bodies);
    if (dropped.length === 0) return;
    setBodies((current) => {
      const next = new Map(current);
      for (const path of dropped) next.delete(path);
      return next;
    });
  }, [order, wanted, bodies]);

  const showFull = useCallback((path: string) => setBodies((current) => withFullRead(current, path)), []);
  return { bodies, showFull };
}
