import { memo, useMemo, type CSSProperties, type ReactNode } from 'react';
import { diffLimitText, patchRows, type DiffRow, type FileDiff } from '../../shared/diff.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';

export const READING_TEXT = 'reading diff…';

export const FileLines = memo(function FileLines({ diff, wrapped, onShowFull }: { diff: FileDiff | null; wrapped: boolean; onShowFull: (path: string) => void }) {
  const patch = useMemo(() => (diff?.kind === 'lines' ? patchRows(diff.lines) : null), [diff]);
  if (diff === null) return <div className="diff-note">{READING_TEXT}</div>;
  if (diff.kind === 'binary') return <div className="diff-note">binary file changed</div>;
  if (diff.kind === 'refused') return <div className="diff-note diff-failed">Not shown: {diff.reason}</div>;
  if (diff.kind === 'failed') return <div className="diff-note diff-failed">{diff.error}</div>;
  if (patch === null) return null;
  if (patch.rows.length === 0) return <div className="diff-note">empty file</div>;
  return (
    <div className={`diff-lines${wrapped ? ' wrapped' : ''}`} role="region" aria-label={`Diff of ${withUnseenEscaped(diff.path)}`} data-path={diff.path} tabIndex={0} style={lineNumberWidth(patch.rows)}>
      {patch.rows.map((row, index) => (
        <DiffLine key={index} row={row} />
      ))}
      {diff.limit !== null && (
        <div className="diff-truncated">
          <span>{diffLimitText({ ...diff, lines: patch.rows.map((row) => row.text), totalLines: diff.totalLines - patch.hidden })}</span>
          {diff.limit === 'preview' && (
            <>
              {' '}
              <button type="button" className="link-btn" onClick={() => onShowFull(diff.path)}>
                Show full file diff
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
});

function lineNumberWidth(rows: readonly DiffRow[]): CSSProperties {
  const largest = rows.reduce((most, row) => Math.max(most, row.oldNumber ?? 0, row.newNumber ?? 0), 0);
  return { '--line-number-chars': String(largest).length } as CSSProperties;
}

function DiffLine({ row }: { row: DiffRow }) {
  return (
    <div className={`diff-line line-${row.kind}`} data-old={row.oldNumber ?? ''} data-new={row.newNumber ?? ''}>
      <span className="diff-text">{lineText(row)}</span>
    </div>
  );
}

function lineText(row: DiffRow): ReactNode {
  if (row.changed === null) return row.text;
  const { start, end } = row.changed;
  return (
    <>
      {row.text.slice(0, start)}
      <span className="diff-changed">{row.text.slice(start, end)}</span>
      {row.text.slice(end)}
    </>
  );
}
