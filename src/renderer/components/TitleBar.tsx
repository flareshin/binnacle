import { useState } from 'react';
import { DATA_DIR_NAMES, type AppMetrics, type DataDirChange, type LoginShellState, type LoginShellView } from '../../shared/ipc.ts';

export const KEEL_DEFAULT = 'keel default';
const READING_LOGIN_SHELL = 'reading login shell…';

interface TitleBarProps {
  isDevBuild: boolean;
  loginShell: LoginShellState | null;
  dataDirChanges: DataDirChange[];
  metrics: AppMetrics | null;
}

export function TitleBar({ isDevBuild, loginShell, dataDirChanges, metrics }: TitleBarProps) {
  const [dataOpen, setDataOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <span className="app-name">binnacle</span>
        {isDevBuild && <span className="dev-pill">DEV BUILD</span>}
      </div>
      <div className="titlebar-right">
        {loginShell?.status === 'reading' && (
          <span className="tb-chip static" role="status">
            {READING_LOGIN_SHELL}
          </span>
        )}
        {loginShell && loginShell.status !== 'reading' && (
          <button
            type="button"
            className={`tb-chip ${loginShell.status === 'failed' ? 'warn' : ''}`}
            aria-expanded={dataOpen}
            onClick={() => setDataOpen(!dataOpen)}
          >
            {dataChipText(loginShell)}
          </button>
        )}
        {dataDirChanges.length > 0 && (
          <button type="button" className="tb-chip warn" aria-expanded={changesOpen} onClick={() => setChangesOpen(!changesOpen)}>
            data ! changed
          </button>
        )}
        {metrics !== null && (
          <button
            type="button"
            className={`tb-chip ${metrics.overBudget ? 'warn' : ''}`}
            aria-expanded={memoryOpen}
            aria-label={`binnacle memory ${metrics.totalMb} MB${metrics.overBudget ? ', over budget' : ''}`}
            onClick={() => setMemoryOpen(!memoryOpen)}
          >
            {metrics.totalMb} MB
          </button>
        )}
      </div>
      {dataOpen && loginShell && loginShell.status !== 'reading' && (
        <div className="popover" role="dialog" aria-label="Data directories from the login shell">
          <div className="popover-title">
            <span>
              Data directories · login shell {loginShell.shell}
              {loginShell.status === 'read' ? ` (${loginShell.startupFiles})` : ''} · untrusted
            </span>
            <button type="button" className="link-btn" onClick={() => setDataOpen(false)}>
              Close
            </button>
          </div>
          {loginShell.status === 'failed' ? (
            <div className="kv-row">
              <span className="kv-k">login shell read failed</span>
              <span className="kv-v">{loginShell.error}</span>
            </div>
          ) : (
            DATA_DIR_NAMES.map((name) => (
              <div className="kv-row" key={name}>
                <span className="kv-k">
                  <span className="neutral-mark" aria-hidden="true">◇</span> {name}
                </span>
                <span className="kv-v">{loginShell.values[name] ?? KEEL_DEFAULT}</span>
              </div>
            ))
          )}
        </div>
      )}
      {memoryOpen && metrics !== null && <MemoryPopover metrics={metrics} onClose={() => setMemoryOpen(false)} />}
      {changesOpen && (
        <div className="popover" role="dialog" aria-label="Data directories changed since the last launch">
          <div className="popover-title">
            <span>Changed since the last launch · login shell · untrusted</span>
            <button type="button" className="link-btn" onClick={() => setChangesOpen(false)}>
              Close
            </button>
          </div>
          {dataDirChanges.map((change) => (
            <div className="kv-row" key={change.name}>
              <span className="kv-k">{change.name}</span>
              <span className="kv-v">
                {change.previous ?? KEEL_DEFAULT} → {change.current ?? KEEL_DEFAULT}
              </span>
            </div>
          ))}
        </div>
      )}
    </header>
  );
}

function dataChipText(loginShell: LoginShellView): string {
  if (loginShell.status === 'failed') return 'data ! login shell unread';
  return `◇ data: ${loginShell.values.KEEL_DATA_DIR ?? KEEL_DEFAULT} (login shell)`;
}

function MemoryPopover({ metrics, onClose }: { metrics: AppMetrics; onClose: () => void }) {
  const agents = metrics.agents;
  return (
    <div className="popover" role="dialog" aria-label="Memory per process">
      <div className="popover-title">
        <span>
          binnacle processes · {metrics.totalMb} MB of the {formatGb(metrics.budgetMb)} budget
        </span>
        <button type="button" className="link-btn" onClick={onClose}>
          Close
        </button>
      </div>
      {metrics.app.map((entry) => (
        <div className="kv-row" key={entry.pid}>
          <span className="kv-k">
            {entry.label} ({entry.pid})
          </span>
          <span className="kv-v">{entry.mb} MB</span>
        </div>
      ))}
      <div className="popover-title popover-subtitle">
        <span>
          Agent processes (PTY sessions, not in the budget){agents.kind === 'read' ? ` · ${agents.mb} MB` : ''}
        </span>
      </div>
      {agents.kind === 'unread' ? (
        <div className="kv-row">
          <span className="kv-k">ps could not be read</span>
          <span className="kv-v">{agents.error}</span>
        </div>
      ) : agents.processes.length === 0 ? (
        <div className="placeholder-note">No running sessions</div>
      ) : (
        agents.processes.map((entry) => (
          <div className="kv-row" key={entry.pid}>
            <span className="kv-k">
              {entry.label} ({entry.pid})
            </span>
            <span className="kv-v">{entry.mb} MB</span>
          </div>
        ))
      )}
    </div>
  );
}

export function formatGb(mb: number): string {
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function memoryWarningText(metrics: AppMetrics): string {
  return `Memory high: ${formatGb(metrics.totalMb)} / ${formatGb(metrics.budgetMb)} budget`;
}
