import type { ArtifactType } from '../../shared/artifacts.ts';
import { clockTime } from './gateText.ts';

export const ARTIFACTS_POLL_MS = 15_000;
export const EMPTY_ARTIFACTS_TEXT = 'No result files yet. New or changed documents and images in this worktree show here until they are committed.';
export const UNVERIFIED_FILE_TEXT = 'Unverified file from the worktree';
export const CUT_TEXT = 'Showing the first 1 MB; the rest of the file is not shown.';
export const NO_LONGER_LISTED = 'This file is no longer among the new or changed files of this worktree.';
export const READING_TEXT = 'reading…';
export const PLAIN_MARKDOWN_TEXT = 'Shown as plain text: the markdown is longer, denser or more deeply nested than binnacle draws.';

const TYPE_WORDS: Record<ArtifactType, string> = { markdown: 'markdown', text: 'text', source: 'source', image: 'image' };
const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * 1024;
const NAME_TAIL_CHARS = 12;
const WHOLE_BASENAME_CHARS = 24;

export function moreArtifactsText(shown: number): string {
  return `Showing ${shown} of the changed files, newest first; the rest are not listed.`;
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
