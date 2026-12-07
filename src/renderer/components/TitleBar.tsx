import { useState } from 'react';
import type { ChatAuth } from '../../shared/auth.ts';
import type { AppMetrics, DataDirChange, DataDirUse, LoginShellState, MemoryLevel } from '../../shared/ipc.ts';
import { KEEL_NOT_INSTALLED_CHIP, type KeelSetupView } from '../../shared/keelSetup.ts';
import { AuthChip } from './AuthChip.tsx';
import { formatGb } from '../state/memory.ts';
import { dataChipText, KEEL_DEFAULT } from '../state/dataDirs.ts';

const READING_LOGIN_SHELL = 'reading login shell…';

interface TitleBarProps {
  isDevBuild: boolean;
  loginShell: LoginShellState | null;
  dataDirs: DataDirUse[];
  dataDirChanges: DataDirChange[];
  metrics: AppMetrics | null;
  auth: ChatAuth | null;
  keelSetup: KeelSetupView | null;
  onOpenKeelSetup: () => void;
}

export function TitleBar({ isDevBuild, loginShell, dataDirs, dataDirChanges, metrics, auth, keelSetup, onOpenKeelSetup }: TitleBarProps) {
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
        {keelSetup?.state === 'read' && keelSetup.missing && (
          <button type="button" className="tb-chip warn" aria-haspopup="dialog" onClick={onOpenKeelSetup}>
            {KEEL_NOT_INSTALLED_CHIP}
          </button>
        )}
        {auth !== null && <AuthChip auth={auth} />}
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
            {dataChipText(loginShell, dataDirs)}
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
            className={`tb-chip ${metrics.level === 'normal' ? '' : 'warn'}`}
            aria-expanded={memoryOpen}
            aria-label={`binnacle memory ${metrics.totalMb} MB${MEMORY_LEVEL_LABEL[metrics.level]}`}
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
            dataDirs.map((use) => (
              <div className="kv-row" key={use.name}>
                <span className="kv-k">
                  <span className="neutral-mark" aria-hidden="true">◇</span> {use.name}
                </span>
                <span className="kv-v">
                  {use.used ?? KEEL_DEFAULT}
                  {use.dropped !== null && <span className="kv-dropped"> (dropped {use.dropped}: not an absolute path)</span>}
                </span>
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

const MEMORY_LEVEL_LABEL: Record<MemoryLevel, string> = { normal: '', warning: ', near the budget', over: ', over budget' };
