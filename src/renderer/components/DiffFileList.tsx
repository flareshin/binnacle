import type { KeyboardEvent } from 'react';
import { isMissingOnDisk, listedFileKey, type DiffFile, type FileDiff, type ListedFile } from '../../shared/diff.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { fileCountText, fileGroups, filterCountText, groupCountText, showInFinderLabel, stageMarkText, type FileGroupView } from '../state/diffList.ts';
import { FileLines } from './DiffFileLines.tsx';

export interface FinderNote {
  path: string;
  error: string;
}

export interface ExpandedFile extends ListedFile {
  full: boolean;
  diff: FileDiff | null;
}

interface DiffFileListProps {
  files: readonly DiffFile[];
  expanded: ExpandedFile | null;
  wrapped: boolean;
  finderNote: FinderNote | null;
  rowRefs: Map<string, HTMLButtonElement>;
  onToggleFile: (file: DiffFile) => void;
  onShowFull: (file: ListedFile) => void;
  onShowInFinder: (path: string) => void;
}

export function DiffFileList({ files, expanded, wrapped, finderNote, rowRefs, onToggleFile, onShowFull, onShowInFinder }: DiffFileListProps) {
  const rememberRow = (key: string) => (row: HTMLButtonElement | null) => {
    if (row === null) rowRefs.delete(key);
    else rowRefs.set(key, row);
  };
  return (
    <div className="diff-body diff-files">
      {fileGroups(files).map((group) => (
        <section key={group.group} className="diff-group" aria-label={group.heading}>
          <GroupHeading group={group} />
          <ul>
            {group.files.map((file) => {
              const key = listedFileKey(file);
              const isOpen = expanded !== null && listedFileKey(expanded) === key;
              return (
                <li key={key}>
                  <div className="diff-file-head">
                    <button ref={rememberRow(key)} type="button" className="diff-file-row" aria-expanded={isOpen} onClick={() => onToggleFile(file)}>
                      <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                      <FileFacts file={file} />
                    </button>
                    {isOpen && <FileActions file={file} finderError={finderErrorFor(finderNote, file.path)} onShowInFinder={onShowInFinder} />}
                  </div>
                  {isOpen && <FileLines diff={expanded.diff} wrapped={wrapped} onShowFull={() => onShowFull(file)} />}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function GroupHeading({ group }: { group: FileGroupView }) {
  return (
    <h3 className="diff-group-heading">
      {group.heading} <span className="diff-group-count">{groupCountText(group)}</span>
    </h3>
  );
}

export function FileFacts({ file }: { file: DiffFile }) {
  const mark = stageMarkText(file);
  const path = withUnseenEscaped(file.path);
  const fileStart = path.lastIndexOf('/') + 1;
  return (
    <>
      <span className="diff-file-path">
        {fileStart > 0 && <span className="diff-directory">{path.slice(0, fileStart)}</span>}
        {path.slice(fileStart)}
      </span>
      {mark !== null && <span className="diff-file-mark">{mark}</span>}
      <span className="diff-file-count">{fileCountText(file)}</span>
    </>
  );
}

export function finderErrorFor(note: FinderNote | null, path: string): string | null {
  return note?.path === path ? note.error : null;
}

export function ShowInFinderButton({ file, onShowInFinder }: { file: DiffFile; onShowInFinder: (path: string) => void }) {
  return isMissingOnDisk(file) ? null : (
    <button type="button" className="link-btn" aria-label={showInFinderLabel(file.path)} onClick={() => onShowInFinder(file.path)}>
      Show in Finder
    </button>
  );
}

export function FinderError({ error }: { error: string | null }) {
  if (error === null) return null;
  return (
    <span className="diff-failed" role="alert">
      {error}
    </span>
  );
}

function FileActions({ file, finderError, onShowInFinder }: { file: DiffFile; finderError: string | null; onShowInFinder: (path: string) => void }) {
  return (
    <div className="diff-file-actions">
      <ShowInFinderButton file={file} onShowInFinder={onShowInFinder} />
      <FinderError error={finderError} />
    </div>
  );
}

export function DiffFileFilter({ query, shown, listed, onQuery }: { query: string; shown: number; listed: number; onQuery: (query: string) => void }) {
  const clearOnEscape = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || query === '') return;
    event.preventDefault();
    event.stopPropagation();
    onQuery('');
  };
  return (
    <div className="diff-filter">
      <input type="search" className="diff-filter-input" aria-label="Filter files by path" placeholder="Filter files by path" spellCheck={false} value={query} onChange={(event) => onQuery(event.target.value)} onKeyDown={clearOnEscape} />
      <span className="diff-filter-count" aria-live="polite">
        {filterCountText(shown, listed)}
      </span>
    </div>
  );
}
