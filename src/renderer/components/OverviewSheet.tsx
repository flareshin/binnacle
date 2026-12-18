import { useLayoutEffect, useRef, useState } from 'react';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { OverlapReport } from './OverlapReport.tsx';
import type { GateBadge } from '../../shared/types.ts';
import { FOLDER_GONE_ROW_TEXT } from '../../shared/worktreeFolder.ts';
import { stageWord, type DeliveryStage, type StageStrip } from '../state/deliveryView.ts';
import { CHECKING_TEXT, MERGE_READINESS_TOOLTIP } from '../state/gateText.ts';
import { OVERVIEW_GROUPS, OVERVIEW_GROUP_TITLES, overviewCounts, overviewResults, type OverviewFilter, type OverviewNeed, type OverviewRow } from '../state/overview.ts';
import { moveRowFocus, worktreeActivityMark } from '../state/viewModel.ts';
import { activityClass } from './Rails.tsx';
import { initialFocus, Sheet } from './Sheet.tsx';
import { describedTip } from './Tooltip.tsx';

interface OverviewSheetProps {
  api: BinnacleApi;
  rows: readonly OverviewRow[];
  keelLessBadge: GateBadge | null;
  approvalError: string | null;
  onOpenSession: (worktreeId: string, sessionId: string) => void;
  onOpenWorktree: (worktreeId: string) => void;
  onOpenApproval: (chainId: string) => void;
  onOpenKeelSetup: () => void;
  onDismiss: () => void;
}

export function OverviewSheet({ api, rows, keelLessBadge, approvalError, onOpenSession, onOpenWorktree, onOpenApproval, onOpenKeelSetup, onDismiss }: OverviewSheetProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<OverviewFilter>('all');
  const overviewListRef = useRef<HTMLDivElement>(null);
  const { matches, visible } = overviewResults(rows, query, filter);
  const firstRowId = visible[0]?.worktreeId;
  const openNeed = (row: OverviewRow, need: OverviewNeed) => (need.kind === 'approval' ? onOpenApproval(need.chainId) : onOpenSession(row.worktreeId, need.sessionId));
  useLayoutEffect(() => {
    if (approvalError !== null) overviewListRef.current?.querySelector('[data-focus-key]:focus')?.scrollIntoView({ block: 'nearest' });
  }, [approvalError]);

  function resetScroll() {
    overviewListRef.current?.scrollTo(0, 0);
  }
  return (
    <Sheet title="Overview" onDismiss={onDismiss}>
      <div className="overview">
        <label className="ov-search">
          <input
            type="search"
            placeholder="Search projects or worktrees"
            aria-label="Search projects or worktrees"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              resetScroll();
            }}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowDown' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              overviewListRef.current?.querySelector<HTMLElement>('[data-focus-key]')?.focus();
            }}
          />
        </label>
        <Filters
          matches={matches}
          selected={filter}
          onSelect={(group) => {
            setFilter(group);
            resetScroll();
          }}
        />
        {approvalError !== null && (
          <div className="inline-error" role="alert">
            {approvalError}
          </div>
        )}
        <div
          ref={overviewListRef}
          className="ov-list"
          onKeyDown={(event) => {
            if (moveRowFocus(overviewListRef.current, event)) event.preventDefault();
          }}
        >
          <OverlapReport api={api} rows={rows} onOpen={onOpenWorktree} />
          {keelLessBadge !== null && (
            <div className="ov-keel-less" role="note">
              <span>{keelLessBadge}: nothing checks pushes and merges on this Mac.</span>
              <button type="button" className="btn-ui" onClick={onOpenKeelSetup}>
                Open keel Setup…
              </button>
            </div>
          )}
          {OVERVIEW_GROUPS.map((group) => ({ group, inGroup: visible.filter((row) => row.group === group) }))
            .filter(({ inGroup }) => inGroup.length > 0)
            .map(({ group, inGroup }) => (
              <section key={group} aria-labelledby={`ov-${group}`}>
                <h2 id={`ov-${group}`} className="ov-heading">
                  <GroupIcon group={group} />
                  <span>{OVERVIEW_GROUP_TITLES[group]}{group === 'push-ready' && <ReadinessStar />}</span>
                  <span className="ov-total">{inGroup.length}</span>
                </h2>
                <ul className="ov-rows">
                  {inGroup.map((row) => (
                    <Row key={row.worktreeId} row={row} keelLess={keelLessBadge !== null} first={row.worktreeId === firstRowId} onOpenWorktree={() => onOpenWorktree(row.worktreeId)} onOpenNeed={(need) => openNeed(row, need)} />
                  ))}
                </ul>
              </section>
            ))}
          {visible.length === 0 && (
            <p className="ov-empty" role="status">
              {rows.length === 0 ? 'No worktrees yet. Add a project to see its worktrees here.' : 'No matching worktrees. Try another search or filter.'}
            </p>
          )}
        </div>
      </div>
      <div className="sheet-actions">
        <span className="sheet-actions-note"><kbd>↑</kbd><kbd>↓</kbd> Move <kbd>↵</kbd> Open <kbd>Esc</kbd> Close</span>
        <button type="button" className="btn-ui" {...initialFocus(rows.length === 0)} onClick={onDismiss}>
          Close
        </button>
      </div>
    </Sheet>
  );
}

const FILTER_LABELS: Record<OverviewFilter, string> = {
  all: 'All worktrees',
  'needs-you': 'Needs you',
  'sent-back': 'Sent back',
  'not-through': 'Gate pending',
  'push-ready': 'Ready to push',
  unchecked: 'Unchecked',
};

function Filters({ matches, selected, onSelect }: { matches: readonly OverviewRow[]; selected: OverviewFilter; onSelect: (group: OverviewFilter) => void }) {
  const counts = [{ group: 'all' as const, count: matches.length }, ...overviewCounts(matches)];
  return (
    <div className="ov-filters" role="group" aria-label="Filter worktrees by what comes next">
      {counts.map(({ group, count }) => (
        <button key={group} type="button" className="ov-option" {...(group === 'push-ready' ? describedTip(MERGE_READINESS_TOOLTIP) : {})} aria-pressed={selected === group} onClick={() => onSelect(group)}>
          <GroupIcon group={group} />
          <span>{FILTER_LABELS[group]}{group === 'push-ready' && <ReadinessStar />}</span>
          <span className={group === 'needs-you' && count > 0 ? 'ov-total ov-count-you' : 'ov-total'}>{count}</span>
        </button>
      ))}
    </div>
  );
}

const GROUP_PATHS: Record<OverviewFilter, string> = {
  all: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  'needs-you': 'M3 13l3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5',
  'sent-back': 'M9 5l-6 6 6 6M3 11h11a6 6 0 0 1 6 6v2',
  'not-through': 'M21 12a9 9 0 1 1-9-9M16 4l1 .5M20 8l.5 1M12 7v5l3 2',
  'push-ready': 'M12 16V3M6 9l6-6 6 6M4 15v5h16v-5',
  unchecked: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12h8',
};

function GroupIcon({ group }: { group: OverviewFilter }) {
  return (
    <svg className="ov-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={GROUP_PATHS[group]} />
    </svg>
  );
}

function Row({ row, keelLess, first, onOpenWorktree, onOpenNeed }: { row: OverviewRow; keelLess: boolean; first: boolean; onOpenWorktree: () => void; onOpenNeed: (need: OverviewNeed) => void }) {
  const activity = worktreeActivityMark(row.sessions.map((session) => session.state));
  return (
    <li className="ov-row">
      <div className="ov-who">
        <button type="button" className="text-row ov-name" data-focus-key={`worktree:${row.worktreeId}`} data-initial-focus={first ? '' : undefined} onClick={onOpenWorktree}>
          {row.name}
        </button>
        <div className="gp-detail">
          <span className="ov-project">{row.projectName}</span> <span className="ov-activity"><span className={`act-mark act-${activityClass(activity.mark)}`} aria-hidden="true">{activity.mark}</span> {activity.label}</span>
        </div>
      </div>
      <div className="ov-gate">{row.folderGone ? <span className="gp-detail">{FOLDER_GONE_ROW_TEXT}</span> : <Steps strip={row.steps} keelLess={keelLess} />}</div>
      <div className="ov-next">
        {row.needs.map((need) => (
          <button key={need.kind === 'approval' ? need.chainId : need.sessionId} type="button" className="ov-need" data-kind={need.kind} data-session-kind={need.kind === 'session' ? need.sessionKind : undefined} data-focus-key={need.kind === 'approval' ? `approval:${row.worktreeId}:${need.chainId}` : `session:${need.sessionId}`} onClick={() => onOpenNeed(need)}>
            <span>{need.text}</span>
            {need.kind === 'session' && need.asks !== null && <span className="ov-asks">{need.asks}</span>}
          </button>
        ))}
        {row.whyNotReady !== null && <span className="gp-detail">{row.whyNotReady}</span>}
        {row.denies !== null && <span className="gp-detail">{row.denies}</span>}
      </div>
    </li>
  );
}

function Steps({ strip, keelLess }: { strip: StageStrip; keelLess: boolean }) {
  if (keelLess || strip.kind === 'ungated') return <span className="gp-detail">ungated</span>;
  if (strip.kind === 'checking') return <span className="gp-detail">{CHECKING_TEXT}</span>;
  if (strip.kind === 'unknown') return <span className="gp-detail">unknown</span>;
  return (
    <ol className="ov-steps" aria-label="Gate, keel's judgment">
      {strip.stages.map((stage) => (
        <li key={stage.name} className={stepClass(stage)} aria-current={stage.isCurrent ? 'step' : undefined}>
          <span className="ov-step-name">{stage.name}</span>
          <span className="ov-step-detail">
            {stage.detail}
            {stage.readinessOnly && <ReadinessStar />}
          </span>
          <span className="visually-hidden">{stageWord(stage)}</span>
        </li>
      ))}
    </ol>
  );
}

function ReadinessStar() {
  return (
    <sup className="star" {...describedTip(MERGE_READINESS_TOOLTIP)}>
      *
    </sup>
  );
}

function stepClass(stage: DeliveryStage): string {
  return `ov-step ov-step-${stage.status}${stage.isCurrent ? ' current' : ''}`;
}
