import { useEffect, useState } from 'react';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { withStatusMarksEscaped } from '../../shared/statusMarks.ts';
import { scanOverlaps, type Report, type Target } from '../state/overlaps.ts';

interface Props {
  api: BinnacleApi;
  rows: readonly Target[];
  onOpen: (id: string) => void;
}

export function OverlapReport({ api, rows, onOpen }: Props) {
  const scope = JSON.stringify(rows.map(({ projectId, projectName, worktreeId, name, folderGone }) =>
    ({ projectId, projectName, worktreeId, name, folderGone })).sort((a, b) => a.worktreeId.localeCompare(b.worktreeId)));
  return <Scan key={scope} api={api} rows={rows} onOpen={onOpen} />;
}

function Scan({ api, rows, onOpen }: Props) {
  const [targets] = useState(() => [...rows]);
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState<Report | null>(null);
  useEffect(() => {
    let closed = false;
    void scanOverlaps(targets, api, () => closed).then(report => {
      if (!closed) setReport(report);
    });
    return () => { closed = true; };
  }, [api, targets, revision]);

  const [shown, setShown] = useState(50);
  const risks = report?.overlaps.filter(item => item.risk).length ?? 0;
  return (
    <div className="overlap-report">
      <button type="button" className="btn-ui overlap-refresh" disabled={!report} onClick={() => {
        setReport(null);
        setRevision(value => value + 1);
      }}>Refresh</button>
      <details>
        <summary>
          <span aria-live="polite">
            {report ? `Shared files · ${report.overlaps.length}` : 'Checking shared files…'}
            {risks > 0 && <strong>Likely conflicts · {risks}</strong>}
            {report && (report.unavailable.length > 0 || report.overlaps.some(item => item.partial)) && <strong>Incomplete scan</strong>}
          </span>
        </summary>
        <p>Snapshot of all Overview worktrees, grouped by project. Refresh after edits. Estimates only.</p>
        {report?.unavailable.map(row => <p key={row.worktreeId}>Could not check {row.projectName} / {row.name}</p>)}
        {report?.overlaps.slice(0, shown).map(({ rows: targets, path, risk, partial }) => (
          <div className="overlap-file" key={JSON.stringify([targets[0]!.projectId, path])}>
            <div>{risk ? <strong>Likely conflict · {risk}</strong> : 'Same file'}{partial && ' · Limited comparison'}</div>
            <code>{targets[0]!.projectName} / {withStatusMarksEscaped(withUnseenEscaped(path))}</code>
            <div className="task-buttons">
              {targets.map(row => <button type="button" className="link-btn" key={row.worktreeId} onClick={() => onOpen(row.worktreeId)}>{row.name}</button>)}
            </div>
          </div>
        ))}
        {report && report.overlaps.length > shown && <button type="button" className="btn-ui" onClick={() => setShown(count => count + 50)}>Show more files</button>}
      </details>
    </div>
  );
}
