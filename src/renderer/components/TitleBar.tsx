import { useId, useState } from 'react';
import type { ChatAuth } from '../../shared/auth.ts';
import type { AppMetrics, DataDirChange, DataDirUse, LoginShellState, MemoryLevel } from '../../shared/ipc.ts';
import { keelChipText, type KeelSetupView } from '../../shared/keelSetup.ts';
import { AuthChip } from './AuthChip.tsx';
import { ChipPopover, PopoverTitle } from './ChipPopover.tsx';
import { DataDirRows, LOGIN_SHELL_NOTE, MemoryRows, READING_LOGIN_SHELL } from './Diagnostics.tsx';
import { tip } from './Tooltip.tsx';
import { memoryHeading } from '../state/memory.ts';
import { dataDirsHeading, unsetDataDirText } from '../state/dataDirs.ts';
import { KvRow } from './KvRow.tsx';
import { MENU_ITEMS, shortcutText } from '../../shared/menu.ts';
import { overviewButtonText } from '../state/overview.ts';

const OVERVIEW_TIP = `Every worktree by what comes next (${shortcutText(MENU_ITEMS['show-overview'].accelerator)})`;

interface TitleBarProps {
  isDevBuild: boolean;
  loginShell: LoginShellState | null;
  dataDirs: DataDirUse[];
  dataDirChanges: DataDirChange[];
  metrics: AppMetrics | null;
  auth: ChatAuth | null;
  keelSetup: KeelSetupView | null;
  onOpenKeelSetup: () => void;
  overview: { needing: number; onOpen: () => void } | null;
}

export function TitleBar({ isDevBuild, loginShell, dataDirs, dataDirChanges, metrics, auth, keelSetup, onOpenKeelSetup, overview }: TitleBarProps) {
  const dataId = useId();
  const changesId = useId();
  const memoryId = useId();
  const [dataOpen, setDataOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const keelChip = keelChipText(keelSetup ?? undefined);

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <span className="app-name">binnacle</span>
        {isDevBuild && <span className="dev-pill">DEV BUILD</span>}
      </div>
      <div className="titlebar-right">
        {overview !== null && (
          <button type="button" className={`tb-chip overview-chip${overview.needing > 0 ? ' waiting' : ''}`} aria-haspopup="dialog" {...tip(OVERVIEW_TIP)} onClick={overview.onOpen}>
            {overviewButtonText(overview.needing)}
          </button>
        )}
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
        {loginShell?.status === 'failed' && (
          <>
            <button type="button" className="tb-chip warn" aria-expanded={dataOpen} popoverTarget={dataId}>
              data ! login shell unread
            </button>
            <ChipPopover id={dataId} label="Data directories from the login shell" onOpenChange={setDataOpen}>
              <PopoverTitle popoverId={dataId}>{dataDirsHeading(loginShell)}</PopoverTitle>
              <DataDirRows loginShell={loginShell} dataDirs={dataDirs} />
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
                <KvRow key={change.name} label={change.name}>
                  {change.previous ?? unsetDataDirText(change.name)} → {change.current ?? unsetDataDirText(change.name)}
                </KvRow>
              ))}
            </ChipPopover>
          </>
        )}
        {metrics !== null && metrics.level !== 'normal' && (
          <>
            <button
              type="button"
              className="tb-chip memory-chip warn"
              aria-expanded={memoryOpen}
              {...tip(MEMORY_CHIP_TIP)}
              aria-label={`binnacle memory ${metrics.totalMb} MB${MEMORY_LEVEL_LABEL[metrics.level]}`}
              popoverTarget={memoryId}
            >
              {metrics.totalMb} MB
            </button>
            <ChipPopover id={memoryId} label="Memory per process" onOpenChange={setMemoryOpen}>
              <PopoverTitle popoverId={memoryId}>{memoryHeading(metrics)}</PopoverTitle>
              <MemoryRows metrics={metrics} />
            </ChipPopover>
          </>
        )}
      </div>
    </header>
  );
}

const MEMORY_CHIP_TIP = "Memory used by binnacle's own processes. Click for each one, and for what agent sessions use on top.";
const MEMORY_LEVEL_LABEL: Record<Exclude<MemoryLevel, 'normal'>, string> = { warning: ', near the budget', over: ', over budget' };
