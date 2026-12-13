import { useId, useState, type ReactNode } from 'react';
import type { ChatAuth } from '../../shared/auth.ts';
import type { AppMetrics, DataDirChange, DataDirUse, LoginShellState, MemoryLevel } from '../../shared/ipc.ts';
import { keelChipText, type KeelSetupView } from '../../shared/keelSetup.ts';
import { AuthChip } from './AuthChip.tsx';
import { tip } from './Tooltip.tsx';
import { formatGb } from '../state/memory.ts';
import { dataChipText, unsetDataDirText } from '../state/dataDirs.ts';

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
  const dataId = useId();
  const changesId = useId();
  const memoryId = useId();
  const [dataOpen, setDataOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const keelChip = keelChipText(keelSetup ?? undefined);
  const dataChip = loginShell && loginShell.status !== 'reading' ? dataChipText(loginShell, dataDirs) : null;

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <span className="app-name">binnacle</span>
        {isDevBuild && <span className="dev-pill">DEV BUILD</span>}
      </div>
      <div className="titlebar-right">
        {keelChip !== null && (
          <button type="button" className="tb-chip warn" aria-haspopup="dialog" onClick={onOpenKeelSetup}>
            {keelChip}
          </button>
        )}
        {auth !== null && <AuthChip auth={auth} />}
        {loginShell?.status === 'reading' && (
          <span className="tb-chip static" role="status">
            {READING_LOGIN_SHELL}
          </span>
        )}
        {loginShell && loginShell.status !== 'reading' && dataChip !== null && (
          <>
            <button type="button" className={`tb-chip ${loginShell.status === 'failed' ? 'warn' : ''}`} aria-expanded={dataOpen} popoverTarget={dataId} {...tip(dataChip)}>
              {dataChip}
            </button>
            <ChipPopover id={dataId} label="Data directories from the login shell" onOpenChange={setDataOpen}>
              <PopoverTitle popoverId={dataId}>
                Data directories · login shell {loginShell.shell}
                {loginShell.status === 'read' ? ` (${loginShell.startupFiles})` : ''}
              </PopoverTitle>
              <p className="popover-note">{LOGIN_SHELL_NOTE}</p>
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
                      {use.used ?? unsetDataDirText(use.name, use.dropped)}
                      {use.dropped !== null && <span className="kv-dropped"> (dropped {use.dropped}: not an absolute path)</span>}
                    </span>
                  </div>
                ))
              )}
            </ChipPopover>
          </>
        )}
        {dataDirChanges.length > 0 && (
          <>
            <button type="button" className="tb-chip warn" aria-expanded={changesOpen} popoverTarget={changesId}>
              data ! changed
            </button>
            <ChipPopover id={changesId} label="Data directories changed since the last launch" onOpenChange={setChangesOpen}>
              <PopoverTitle popoverId={changesId}>Changed since the last launch · login shell</PopoverTitle>
              <p className="popover-note">{LOGIN_SHELL_NOTE}</p>
              {dataDirChanges.map((change) => (
                <div className="kv-row" key={change.name}>
                  <span className="kv-k">{change.name}</span>
                  <span className="kv-v">
                    {change.previous ?? unsetDataDirText(change.name)} → {change.current ?? unsetDataDirText(change.name)}
                  </span>
                </div>
              ))}
            </ChipPopover>
          </>
        )}
        {metrics !== null && (
          <>
            <button
              type="button"
              className={`tb-chip memory-chip${metrics.level === 'normal' ? '' : ' warn'}`}
              aria-expanded={memoryOpen}
              {...tip(MEMORY_CHIP_TIP)}
              aria-label={`binnacle memory ${metrics.totalMb} MB${MEMORY_LEVEL_LABEL[metrics.level]}`}
              popoverTarget={memoryId}
            >
              {metrics.totalMb} MB
            </button>
            <ChipPopover id={memoryId} label="Memory per process" onOpenChange={setMemoryOpen}>
              <MemoryRows metrics={metrics} popoverId={memoryId} />
            </ChipPopover>
          </>
        )}
      </div>
    </header>
  );
}

function ChipPopover({ id, label, onOpenChange, children }: { id: string; label: string; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  return (
    <section
      id={id}
      popover="auto"
      className="popover"
      role="dialog"
      aria-label={label}
      onToggle={(event) => {
        const open = event.newState === 'open';
        onOpenChange(open);
        if (open) event.currentTarget.querySelector<HTMLElement>('button')?.focus();
      }}
    >
      {children}
    </section>
  );
}

function PopoverTitle({ popoverId, children }: { popoverId: string; children: ReactNode }) {
  return (
    <div className="popover-title">
      <span>{children}</span>
      <button type="button" className="link-btn" popoverTarget={popoverId} popoverTargetAction="hide">
        Close
      </button>
    </div>
  );
}

function MemoryRows({ metrics, popoverId }: { metrics: AppMetrics; popoverId: string }) {
  const agents = metrics.agents;
  return (
    <>
      <PopoverTitle popoverId={popoverId}>
        binnacle processes · {metrics.totalMb} MB of the {formatGb(metrics.budgetMb)} budget
      </PopoverTitle>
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
    </>
  );
}

export const LOGIN_SHELL_NOTE = "Read from your login shell's startup files, which any program can edit. binnacle shows what it read and cannot check it.";
const MEMORY_CHIP_TIP = "Memory used by binnacle's own processes. Click for each one, and for what agent sessions use on top.";
const MEMORY_LEVEL_LABEL: Record<MemoryLevel, string> = { normal: '', warning: ', near the budget', over: ', over budget' };
