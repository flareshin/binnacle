import { MAX_ARTIFACT_FILTER_CHARS, type ArtifactMeta, type ArtifactPicture, type ArtifactType } from '../../shared/artifacts.ts';
import { clockTime } from './gateText.ts';

export const ARTIFACTS_POLL_MS = 15_000;
export const ARTIFACT_FILTER_DELAY_MS = 250;
export const ARTIFACTS_LISTED_TEXT = 'New or changed documents and images in this worktree show here until they are committed.';
export const NO_ARTIFACTS_TEXT = 'No result files yet';
export const UNVERIFIED_FILE_NOTE = 'An agent may have written it. binnacle shows it and decides nothing from it.';
export const UNVERIFIED_FILE_TEXT = 'Unverified file from the worktree';
export const CUT_TEXT = 'Showing the first 1 MB; the rest of the file is not shown.';
export const NO_LONGER_LISTED = 'This file is no longer among the new or changed files of this worktree.';
export const READING_TEXT = 'reading…';
export const PLAIN_MARKDOWN_TEXT = 'Shown as plain text: this markdown is past a limit binnacle sets for drawing it.';
export const SOURCE_CUT_BESIDE_PICTURE = 'The picture is drawn from the whole file; Source shows only its first 1 MB.';
export const RENDERED_NOTE = 'Drawn with scripts off and every request refused, so a page that needs them can look bare. To select, search or hear the text with VoiceOver, use Source.';
export const PICTURE_CUT_TEXT = 'The picture stops at the size binnacle draws, so the bottom or the right side of the page is not in it; Source shows the text, up to its first 1 MB.';
export const CHANGED_BETWEEN_READS = 'The file changed between reading its source and drawing it; Refresh shows both from one version.';
export const RENDERING_TEXT = 'drawing…';
export const LARGER_VIEW_LABEL = 'Larger view';
export const MAX_CACHED_PICTURES = 6;

export type ArtifactView = 'rendered' | 'source';
export type RenderedState = { status: 'drawing' } | { status: 'shown'; picture: ArtifactPicture };

const CONTENT_BORDER_PX = 2;
const LARGER_VIEW_SHARE = 0.9;
const LARGER_VIEW_CHROME_PX = 26;

const TYPE_WORDS: Record<ArtifactType, string> = { markdown: 'markdown', text: 'text', source: 'source', image: 'image' };
const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * 1024;
const NAME_TAIL_CHARS = 12;
const WHOLE_BASENAME_CHARS = 24;

export function notRenderedText(picture: Exclude<ArtifactPicture, { kind: 'picture' }>, withSource: boolean): string {
  const reason = `Not rendered: ${picture.kind === 'refused' ? picture.reason : picture.error}`;
  return withSource ? `${reason} Showing the source.` : reason;
}

export function isRendered(item: ArtifactMeta | null): item is ArtifactMeta {
  return item?.type === 'source';
}

export function panelPictureWidth(detailWidth: number): number {
  return Math.max(0, Math.floor(detailWidth) - CONTENT_BORDER_PX);
}

export function largerPictureWidth(windowWidth: number): number {
  return Math.max(0, Math.floor(windowWidth * LARGER_VIEW_SHARE) - LARGER_VIEW_CHROME_PX);
}

export function pictureKey(item: ArtifactMeta, width: number, dark: boolean): string {
  return [item.id, item.modifiedAt, width, dark ? 'dark' : 'light'].join('|');
}

export class PictureCache {
  readonly #pictures = new Map<string, ArtifactPicture>();

  get(key: string): ArtifactPicture | undefined {
    const picture = this.#pictures.get(key);
    if (picture === undefined) return undefined;
    this.#pictures.delete(key);
    this.#pictures.set(key, picture);
    return picture;
  }

  keep(key: string, picture: ArtifactPicture): void {
    if (picture.kind !== 'picture') return;
    this.#pictures.delete(key);
    this.#pictures.set(key, picture);
    for (const oldest of this.#pictures.keys()) {
      if (this.#pictures.size <= MAX_CACHED_PICTURES) break;
      this.#pictures.delete(oldest);
    }
  }
}

export function moreArtifactsText(shown: number, filter: string): string {
  if (filter === '') return `Showing ${shown} of the changed files, newest first; the rest are not listed. Type part of a name in the filter to find an older one.`;
  return `Showing the ${shown} newest files whose path contains "${filter}"; the rest are not listed. Type more of the name to narrow it.`;
}

export function matchingFilesText(listed: number, more: boolean): string {
  if (more) return `${listed} or more files match`;
  return listed === 1 ? '1 file matches' : `${listed} files match`;
}

export type ArtifactFilters = ReadonlyMap<string, string>;

export function filterOf(filters: ArtifactFilters, worktreeId: string | null): string {
  return worktreeId === null ? '' : (filters.get(worktreeId) ?? '');
}

export function withFilter(filters: ArtifactFilters, worktreeId: string | null, text: string): ArtifactFilters {
  if (worktreeId === null) return filters;
  const next = new Map(filters);
  if (text === '') next.delete(worktreeId);
  else next.set(worktreeId, text);
  return next;
}

export function filterFindingFile(name: string): string {
  const kept: string[] = [];
  let units = 0;
  for (const character of [...name].reverse()) {
    if (units + character.length > MAX_ARTIFACT_FILTER_CHARS) break;
    kept.unshift(character);
    units += character.length;
  }
  return kept.join('');
}

export function listFilterFor(reopen: string | null, typed: string): string {
  return reopen === null ? typed : filterFindingFile(reopen);
}

export function noMatchingArtifactsText(filter: string): string {
  return `No result file path contains "${filter}".`;
}

export function artifactTypeWord(type: ArtifactType): string {
  return TYPE_WORDS[type];
}

export function sizeText(bytes: number): string {
  if (bytes < BYTES_PER_KB) return `${bytes} B`;
  if (bytes < BYTES_PER_MB) return `${(bytes / BYTES_PER_KB).toFixed(1)} KB`;
  return `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
}

export function modifiedText(iso: string, now: Date): string {
  const moment = new Date(iso);
  if (Number.isNaN(moment.getTime())) return '--:--';
  return sameLocalDay(moment, now) ? clockTime(iso) : localDate(moment);
}

export function modifiedTip(iso: string): string {
  const moment = new Date(iso);
  if (Number.isNaN(moment.getTime())) return 'modified at an unknown time';
  return `modified ${localDate(moment)} ${clockTime(iso)}`;
}

export function artifactMetaText(type: ArtifactType, bytes: number, modifiedAt: string, now: Date): string {
  return `${artifactTypeWord(type)} · ${sizeText(bytes)} · ${modifiedText(modifiedAt, now)}`;
}

export function leftListWithFocus(listed: readonly string[], heldName: string | null, focusOnBody: boolean): boolean {
  return heldName !== null && focusOnBody && !listed.includes(heldName);
}

export function folderAndStem(head: string): { folder: string; stem: string } {
  const stemStart = head.lastIndexOf('/') + 1;
  return { folder: head.slice(0, stemStart), stem: head.slice(stemStart) };
}

export function nameParts(name: string): { head: string; tail: string } {
  const characters = [...name];
  const basename = [...name.slice(name.lastIndexOf('/') + 1)];
  const tailLength = basename.length <= WHOLE_BASENAME_CHARS ? basename.length : NAME_TAIL_CHARS;
  const cut = Math.max(0, characters.length - tailLength);
  return { head: characters.slice(0, cut).join(''), tail: characters.slice(cut).join('') };
}

export interface RequestTicket {
  serial: number;
  worktreeId: string;
}

export class LatestRequest {
  #serial = 0;

  start(worktreeId: string): RequestTicket {
    this.#serial += 1;
    return { serial: this.#serial, worktreeId };
  }

  accepts(ticket: RequestTicket, selectedWorktreeId: string | null): boolean {
    return ticket.serial === this.#serial && ticket.worktreeId === selectedWorktreeId;
  }
}

function sameLocalDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate();
}

function localDate(moment: Date): string {
  return `${moment.getFullYear()}-${String(moment.getMonth() + 1).padStart(2, '0')}-${String(moment.getDate()).padStart(2, '0')}`;
}
