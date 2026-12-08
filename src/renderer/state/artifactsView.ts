import { MAX_LISTED_ARTIFACTS, type ArtifactType } from '../../shared/artifacts.ts';
import { markdownTree, type MdNode } from '../chat/markdown.ts';
import { clockTime } from './gateText.ts';

export const ARTIFACTS_POLL_MS = 15_000;
export const EMPTY_ARTIFACTS_TEXT = 'No result files yet. New or changed documents and images in this worktree show here.';
export const UNVERIFIED_FILE_TEXT = 'Unverified file from the worktree';
export const MORE_ARTIFACTS_TEXT = `Showing the ${MAX_LISTED_ARTIFACTS} newest files; older changed files are not listed.`;
export const CUT_TEXT = 'Showing the first 1 MB; the rest of the file is not shown.';
export const NO_LONGER_LISTED = 'This file is no longer among the new or changed files of this worktree.';
export const READING_TEXT = 'reading…';
export const PLAIN_MARKDOWN_TEXT = 'Shown as plain text: the markdown nests deeper than binnacle draws.';

const TYPE_WORDS: Record<ArtifactType, string> = { markdown: 'markdown', text: 'text', source: 'source', image: 'image' };
const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * 1024;
const NAME_TAIL_CHARS = 12;
const WHOLE_BASENAME_CHARS = 24;
const MAX_MARKDOWN_NESTING = 32;
const MAX_MARKDOWN_INDENT_COLUMNS = 128;
const TAB_COLUMNS = 4;
const BLOCK_LEAD = /^(?:[ \t]|>|[*+-](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$))*/;
const BLOCK_MARKER = />|[*+-]|\d{1,9}[.)]/g;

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

export function markdownNestsTooDeep(text: string): boolean {
  return text.split('\n').some((line) => {
    const lead = BLOCK_LEAD.exec(line)?.[0] ?? '';
    const markers = lead.match(BLOCK_MARKER)?.length ?? 0;
    const columns = lead.length + (lead.match(/\t/g)?.length ?? 0) * (TAB_COLUMNS - 1);
    return markers > MAX_MARKDOWN_NESTING || columns > MAX_MARKDOWN_INDENT_COLUMNS;
  });
}

export function artifactMarkdownTree(text: string): MdNode[] | null {
  if (markdownNestsTooDeep(text)) return null;
  try {
    return markdownTree(text);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
