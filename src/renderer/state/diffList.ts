import { FILE_GROUP_HEADINGS, fileGroup, type DiffFile, type DiffMode, type FileGroup, type FileStage } from '../../shared/diff.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';

export const DIFF_FILTER_MIN_FILES = 12;

export interface FileGroupView {
  group: FileGroup;
  heading: string;
  files: DiffFile[];
}

export function fileGroups(files: readonly DiffFile[]): FileGroupView[] {
  return [...FILE_GROUP_HEADINGS].flatMap(([group, heading]) => {
    const grouped = files.filter((file) => fileGroup(file.stage) === group);
    return grouped.length === 0 ? [] : [{ group, heading, files: grouped }];
  });
}

export function groupCountText(group: FileGroupView): string {
  const partlyStaged = group.files.filter((file) => file.stage === 'partly-staged').length;
  return partlyStaged === 0 ? `${group.files.length}` : `${group.files.length} · ${partlyStaged} partly staged`;
}

export function filterShown(listedCount: number): boolean {
  return listedCount > DIFF_FILTER_MIN_FILES;
}

export function shownFiles(files: readonly DiffFile[], query: string): readonly DiffFile[] {
  if (!filterShown(files.length) || query === '') return files;
  const wanted = query.toLowerCase();
  return files.filter((file) => [file.path, withUnseenEscaped(file.path)].some((text) => text.toLowerCase().includes(wanted)));
}

export function filterCountText(shown: number, listed: number): string {
  return `${shown} of ${listed} files`;
}

export function noMatchText(query: string): string {
  return `No listed file path contains “${query}”`;
}

const STAGE_MARKS: ReadonlyMap<FileStage, string> = new Map([
  ['partly-staged', 'partly staged'],
  ['conflicted', 'conflicted'],
]);

const MODE_MARKS: Record<DiffMode, string> = {
  symlink: 'symlink',
  'was-symlink': 'was symlink',
  'executable-added': 'mode +x',
  'executable-removed': 'mode −x',
};

const DELETION_MARK = 'deleted';

export function stageMarkText(file: DiffFile): string | null {
  const marks = [STAGE_MARKS.get(file.stage), file.deletion ? DELETION_MARK : undefined, file.mode && MODE_MARKS[file.mode]].filter((mark) => mark !== undefined);
  return marks.length === 0 ? null : marks.join(' · ');
}

export function fileCountText(file: DiffFile): string {
  if (file.change === 'untracked') return 'untracked';
  if (file.binary) return 'binary';
  return `+${file.added} −${file.deleted}`;
}

export function showInFinderLabel(path: string): string {
  return `Show in Finder: ${withUnseenEscaped(path)}`;
}
