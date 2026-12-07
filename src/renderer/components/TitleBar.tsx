import { useState } from 'react';
import { DATA_DIR_NAMES, type DataDirChange, type LoginShellView } from '../../shared/ipc.ts';

export const KEEL_DEFAULT = 'keel default';

interface TitleBarProps {
  isDevBuild: boolean;
  loginShell: LoginShellView | null;
  dataDirChanges: DataDirChange[];
  totalMb: number | null;
}

export function TitleBar({ isDevBuild, loginShell, dataDirChanges, totalMb }: TitleBarProps) {
  const [dataOpen, setDataOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <span className="app-name">binnacle</span>
        {isDevBuild && <span className="dev-pill">DEV BUILD</span>}
      </div>
      <div className="titlebar-right">
        {loginShell && (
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
        {totalMb !== null && <span className="tb-chip static">{totalMb} MB</span>}
      </div>
      {dataOpen && loginShell && (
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
