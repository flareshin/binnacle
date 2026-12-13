export const MAX_PROGRESS_NOTE_CHARS = 500;
export const MAX_PROGRESS_LINES = 500;
export const PROGRESS_FILE_ENV = 'BINNACLE_PROGRESS_FILE';
export const OWNER_AUTHOR = 'You';

export interface ProgressNote {
  at: string;
  who: string;
  text: string;
}

export interface ProgressView {
  notes: ProgressNote[];
  file: string;
}

export type ProgressList = ({ kind: 'read' } & ProgressView) | { kind: 'failed'; error: string };

export type ProgressAddResult = { ok: true } | { ok: false; error: string };

export function noteLine(note: ProgressNote): string {
  return `- ${note.at} · ${note.who} · ${note.text}`;
}
