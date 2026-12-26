import type { ShownText } from './shownText.ts';

export const FILE_EDIT_PREVIEW_LINES = 200;

export type FileEditLineKind = 'context' | 'removed' | 'added';

export interface FileEditLine {
  kind: FileEditLineKind;
  text: ShownText;
  endsWithCarriageReturn?: true;
}

export interface FileEditHunk {
  title?: ShownText;
  replaceAll: boolean;
  lines: FileEditLine[];
}

export interface FileEdit {
  path: ShownText;
  notes: ShownText[];
  hunks: FileEditHunk[];
}
