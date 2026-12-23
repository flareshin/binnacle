import type { AppMetrics, DataDirUse, LoginShellState, LoginShellView } from '../../shared/ipc.ts';
import { dataDirSource, dataDirsHeading, unsetDataDirText } from '../state/dataDirs.ts';
import { memoryHeading } from '../state/memory.ts';
import { KvRow } from './KvRow.tsx';

export const READING_LOGIN_SHELL = 'reading login shell…';
export const LOGIN_SHELL_NOTE = "Read from your login shell's startup files, which any program can edit. binnacle shows what it read and cannot check it.";

interface DiagnosticsProps {
  loginShell: LoginShellState | null;
  dataDirs: readonly DataDirUse[];
  metrics: AppMetrics | null;
}

export function Diagnostics({ loginShell, dataDirs, metrics }: DiagnosticsProps) {
  return (
    <>
      <h2 className="sheet-section">Diagnostics</h2>
      {loginShell === null || loginShell.status === 'reading' ? (
        <p className="sheet-text">{READING_LOGIN_SHELL}</p>
      ) : (
        <>
          <h3 className="diagnostics-heading">{dataDirsHeading(loginShell)}</h3>
          <DataDirRows loginShell={loginShell} dataDirs={dataDirs} />
        </>
      )}
      {metrics !== null && (
        <>
          <h3 className="diagnostics-heading">{memoryHeading(metrics)}</h3>
          <MemoryRows metrics={metrics} />
        </>
      )}
    </>
  );
}

export function DataDirRows({ loginShell, dataDirs }: { loginShell: LoginShellView; dataDirs: readonly DataDirUse[] }) {
  return (
    <>
      <p className="popover-note">{LOGIN_SHELL_NOTE}</p>
      {loginShell.status === 'failed' ? (
        <KvRow label="login shell read failed">
          {loginShell.error}
        </KvRow>
      ) : (
        dataDirs.map((use) => (
          <KvRow key={use.name} label={use.name} marked>
            {use.used === null ? unsetDataDirText(use.name, use.dropped) : `${use.used} (${dataDirSource(loginShell.values, use)})`}
            {use.dropped !== null && <span className="kv-dropped"> (dropped {use.dropped}: not an absolute path)</span>}
          </KvRow>
        ))
      )}
    </>
  );
}

export function MemoryRows({ metrics }: { metrics: AppMetrics }) {
  const agents = metrics.agents;
  return (
    <>
      {metrics.app.map((entry) => (
        <KvRow key={entry.pid} label={`${entry.label} (${entry.pid})`}>
          {entry.mb} MB
        </KvRow>
      ))}
      <div className="popover-title popover-subtitle">
        <span>
          Agent processes (PTY sessions, not in the budget){agents.kind === 'read' ? ` · ${agents.mb} MB` : ''}
        </span>
      </div>
      {agents.kind === 'unread' ? (
        <KvRow label="ps could not be read">
          {agents.error}
        </KvRow>
      ) : agents.processes.length === 0 ? (
        <div className="placeholder-note">No running sessions</div>
      ) : (
        agents.processes.map((entry) => (
          <KvRow key={entry.pid} label={`${entry.label} (${entry.pid})`}>
            {entry.mb} MB
          </KvRow>
        ))
      )}
    </>
  );
}
