import { DIFF_LINE_CAP, listedFileChanged, listedFileKey, type DiffFile, type DiffSummary, type FileDiff, type ListedFile } from '../../shared/diff.ts';
import { DIFF_CONCURRENT_READS } from './diffReads.ts';

export type FileStep = 1 | -1;

export const ALL_FILES_MOUNTED_LIMIT = 24;
export const ALL_FILES_ROW_BUDGET = 40_000;
export const ALL_FILES_NEAR_MARGIN = '50% 0px';

export type SectionRead = 'due' | 'reading' | 'done';

export interface SectionBody {
  full: boolean;
  diff: FileDiff | null;
  read: SectionRead;
  readId: number;
}

export type SectionBodies = ReadonlyMap<string, SectionBody>;

export interface OpenBody {
  key: string;
  diff: FileDiff | null;
}

export function openFileOnRefresh(open: OpenBody, previous: DiffSummary | null, read: DiffSummary): 'close' | 'keep' | 'read' {
  const listed = listedFile(read, open.key);
  if (listed === undefined) return 'close';
  const sameBase = previous?.base === read.base;
  if (open.diff !== null && sameBase && !listedFileChanged(listedFile(previous, open.key), listed)) return 'keep';
  return 'read';
}

export function stepOrigin(shown: readonly DiffFile[], open: ListedFile | null, focused: ListedFile | null): ListedFile | null {
  const openIsShown = open !== null && shown.some((file) => listedFileKey(file) === listedFileKey(open));
  return openIsShown ? open : focused;
}

export interface DrawerFocus {
  key: string | null;
}

export function focusOnRowOrDrawer(row: DiffFile | null): DrawerFocus {
  return { key: row === null ? null : listedFileKey(row) };
}

export function focusAfterUnlisting(files: readonly DiffFile[], focused: ListedFile | null): DrawerFocus | null {
  if (focused === null || files.some((file) => listedFileKey(file) === listedFileKey(focused))) return null;
  return focusOnRowOrDrawer(rowAfterClose(files, focused.path));
}

export function rowAfterClose(files: readonly DiffFile[], closedPath: string): DiffFile | null {
  return files.find((file) => file.path === closedPath) ?? files[0] ?? null;
}

function listedFile(summary: DiffSummary | null, key: string): DiffFile | undefined {
  return summary?.kind === 'read' ? summary.files.find((file) => listedFileKey(file) === key) : undefined;
}

const NONE_FOLDED: ReadonlySet<string> = new Set();

export function wantedSections(order: readonly string[], near: ReadonlySet<string>, folded = NONE_FOLDED, limit = ALL_FILES_MOUNTED_LIMIT): string[] {
  const open = order.filter((path) => !folded.has(path));
  const nearInOrder = open.filter((path) => near.has(path));
  if (nearInOrder.length <= limit) return nearInOrder;
  if (nearInOrder[0] === open[0]) return nearInOrder.slice(0, limit);
  if (nearInOrder.at(-1) === open.at(-1)) return nearInOrder.slice(-limit);
  const start = Math.floor((nearInOrder.length - limit) / 2);
  return nearInOrder.slice(start, start + limit);
}

export function readsToStart(wanted: readonly string[], bodies: SectionBodies, inFlight: number, limit = DIFF_CONCURRENT_READS): string[] {
  const free = Math.max(0, limit - inFlight);
  return wanted.filter((path) => needsRead(bodies.get(path))).slice(0, free);
}

function needsRead(body: SectionBody | undefined): boolean {
  return body === undefined || body.read === 'due';
}

export function withReadsStarted(bodies: SectionBodies, started: ReadonlyMap<string, number>): SectionBodies {
  const next = new Map(bodies);
  for (const [path, readId] of started) {
    const body = bodies.get(path);
    next.set(path, { full: body?.full ?? false, diff: body?.diff ?? null, read: 'reading', readId });
  }
  return next;
}

export function withReadDone(bodies: SectionBodies, path: string, readId: number, diff: FileDiff): SectionBodies {
  const body = bodies.get(path);
  if (body === undefined || body.readId !== readId || body.read !== 'reading') return bodies;
  return new Map(bodies).set(path, { ...body, diff, read: 'done' });
}

export function withFullRead(bodies: SectionBodies, path: string): SectionBodies {
  const body = bodies.get(path);
  return new Map(bodies).set(path, { full: true, diff: body?.diff ?? null, read: 'due', readId: body?.readId ?? 0 });
}

export interface MountLimits {
  count: number;
  rows: number;
}

const DEFAULT_LIMITS: MountLimits = { count: ALL_FILES_MOUNTED_LIMIT, rows: ALL_FILES_ROW_BUDGET };

export function sectionsToDrop(order: readonly string[], wanted: readonly string[], bodies: SectionBodies, limits = DEFAULT_LIMITS): string[] {
  let count = bodies.size;
  let rows = [...bodies.values()].reduce((sum, body) => sum + bodyRows(body), 0);
  const kept = new Set(wanted);
  const candidates = [...bodies.keys()].filter((path) => !kept.has(path)).sort(byDistanceFrom(order, wanted));
  const dropped: string[] = [];
  for (const path of candidates) {
    if (count <= limits.count && rows <= limits.rows) break;
    dropped.push(path);
    count -= 1;
    rows -= bodyRows(bodies.get(path)!);
  }
  return dropped;
}

function bodyRows(body: SectionBody): number {
  return body.diff?.kind === 'lines' ? body.diff.lines.length : 1;
}

function byDistanceFrom(order: readonly string[], wanted: readonly string[]): (left: string, right: string) => number {
  const indexes = new Map(order.map((path, index) => [path, index]));
  const wantedIndexes = wanted.flatMap((path) => indexes.get(path) ?? []);
  const first = Math.min(...wantedIndexes);
  const last = Math.max(...wantedIndexes);
  const distance = (path: string) => {
    const index = indexes.get(path);
    if (index === undefined || wantedIndexes.length === 0) return Number.POSITIVE_INFINITY;
    return index < first ? first - index : Math.max(0, index - last);
  };
  return (left, right) => distance(right) - distance(left) || (indexes.get(right) ?? 0) - (indexes.get(left) ?? 0);
}

export function bodiesOnRefresh(bodies: SectionBodies, wanted: ReadonlySet<string>, previous: DiffSummary | null, read: DiffSummary): SectionBodies {
  const next = new Map<string, SectionBody>();
  for (const [key, body] of bodies) {
    const decision = openFileOnRefresh({ key, diff: body.diff }, previous, read);
    if (decision === 'keep') next.set(key, body);
    else if (decision === 'read' && wanted.has(key)) next.set(key, { ...body, read: 'due' });
  }
  return next;
}

export interface SectionStep {
  index: number;
  scrollTop: number;
}

const SCROLL_SLACK_PX = 2;

export function steppedSectionIndex(tops: readonly number[], scrollTop: number, step: FileStep, last: SectionStep | null): number | null {
  if (tops.length === 0) return null;
  const stayed = last !== null && Math.abs(last.scrollTop - scrollTop) <= SCROLL_SLACK_PX;
  const current = stayed ? last.index : tops.findLastIndex((top) => top <= scrollTop + SCROLL_SLACK_PX);
  if (step === 1) return current + 1 < tops.length ? current + 1 : 0;
  if (current === -1) return tops.length - 1;
  const insideCurrent = !stayed && tops[current]! < scrollTop - SCROLL_SLACK_PX;
  if (insideCurrent) return current;
  return current > 0 ? current - 1 : tops.length - 1;
}

export interface SectionResize {
  top: number;
  before: number;
  after: number;
  filled: boolean;
}

export interface MeasuredSection {
  height: number;
  placeholder: boolean;
}

export const SAME_HEIGHT_PX = 0.5;

function sameHeight(first: MeasuredSection, second: MeasuredSection): boolean {
  return Math.abs(first.height - second.height) < SAME_HEIGHT_PX;
}

export function measuredAfterRedraw(last: MeasuredSection | undefined, now: MeasuredSection): MeasuredSection | undefined {
  return last !== undefined && sameHeight(last, now) ? now : last;
}

export function sectionResize(last: MeasuredSection | undefined, now: MeasuredSection, top: number): SectionResize | null {
  if (last === undefined || sameHeight(last, now)) return null;
  return { top, before: last.height, after: now.height, filled: last.placeholder && !now.placeholder };
}

export function scrollTopHolding(scrollTop: number, resizes: readonly SectionResize[]): number {
  let held = scrollTop;
  let shiftAbove = 0;
  for (const resize of [...resizes].sort((first, second) => first.top - second.top)) {
    const delta = resize.after - resize.before;
    if (scrollFollows({ ...resize, top: resize.top - shiftAbove }, scrollTop)) held += delta;
    shiftAbove += delta;
  }
  return held;
}

function scrollFollows({ top, before, filled }: SectionResize, viewTop: number): boolean {
  if (top >= viewTop) return false;
  const whollyAbove = top + before <= viewTop;
  return whollyAbove || filled;
}

export interface SectionBox {
  key: string;
  top: number;
  height: number;
  folded: boolean;
}

export interface ViewAnchor {
  key: string;
  offset: number;
  folded: boolean;
}

export function viewAnchor(sections: readonly SectionBox[], scrollTop: number): ViewAnchor | null {
  const atTop = sections.find((section) => section.top + section.height > scrollTop);
  return atTop === undefined ? null : { key: atTop.key, offset: scrollTop - atTop.top, folded: atTop.folded };
}

export function anchoredScrollTop(anchor: ViewAnchor, section: { top: number; folded: boolean }): number {
  const foldedUnderReader = section.folded && !anchor.folded && anchor.offset > 0;
  return foldedUnderReader ? section.top : section.top + anchor.offset;
}

export function sectionMinHeight(drawn: { folded: boolean; loaded: boolean }, remembered: number | undefined): number | undefined {
  return drawn.folded || drawn.loaded ? undefined : remembered;
}

const HIDDEN_FILE_HEADER_LINES = 4;
const HUNK_FRAME_LINES = 7;
const UNTRACKED_ROWS_AT_LEAST = 2;

export type EstimatedBody = { kind: 'note' } | { kind: 'rows'; rows: number; cut: boolean };

export function estimatedBody(file: DiffFile): EstimatedBody {
  if (file.binary) return { kind: 'note' };
  if (file.change === 'untracked') return { kind: 'rows', rows: UNTRACKED_ROWS_AT_LEAST, cut: false };
  const patchLines = HIDDEN_FILE_HEADER_LINES + HUNK_FRAME_LINES + file.added + file.deleted;
  const cut = patchLines > DIFF_LINE_CAP;
  return { kind: 'rows', rows: Math.min(patchLines, DIFF_LINE_CAP) - HIDDEN_FILE_HEADER_LINES, cut };
}
