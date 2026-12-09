import type { ShownText } from './shownText.ts';

export type FileEditLineKind = 'context' | 'removed' | 'added';

export interface FileEditLine {
  kind: FileEditLineKind;
  text: ShownText;
  endsWithCarriageReturn?: true;
}

export interface FileEditHunk {
  replaceAll: boolean;
  lines: FileEditLine[];
}

export interface FileEdit {
  path: ShownText;
  notes: ShownText[];
  hunks: FileEditHunk[];
}
