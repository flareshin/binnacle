import { useRef } from 'react';
import type { GateBadge } from '../../shared/types.ts';
import { FOLDER_GONE_ROW_TEXT } from '../../shared/worktreeFolder.ts';
import { stageWord, type DeliveryStage, type StageStrip } from '../state/deliveryView.ts';
import { CHECKING_TEXT, MERGE_READINESS_TOOLTIP } from '../state/gateText.ts';
import { OVERVIEW_GROUPS, OVERVIEW_GROUP_TITLES, overviewCounts, type OverviewNeed, type OverviewRow } from '../state/overview.ts';
import { moveRowFocus, worktreeActivityMark } from '../state/viewModel.ts';
import { activityClass } from './Rails.tsx';
import { initialFocus, Sheet } from './Sheet.tsx';
import { describedTip } from './Tooltip.tsx';

interface OverviewSheetProps {
  rows: readonly OverviewRow[];
  keelLessBadge: GateBadge | null;
  approvalError: string | null;
  onOpenSession: (worktreeId: string, sessionId: string) => void;
  onOpenWorktree: (worktreeId: string) => void;
  onOpenApproval: (chainId: string) => void;
  onOpenKeelSetup: () => void;
  onDismiss: () => void;
}

export function OverviewSheet({ rows, keelLessBadge, approvalError, onOpenSession, onOpenWorktree, onOpenApproval, onOpenKeelSetup, onDismiss }: OverviewSheetProps) {
  const overviewListRef = useRef<HTMLDivElement>(null);
  const firstRowId = rows[0]?.worktreeId;
  const openNeed = (row: OverviewRow, need: OverviewNeed) => (need.kind === 'approval' ? onOpenApproval(need.chainId) : onOpenSession(row.worktreeId, need.sessionId));
  return (
    <Sheet title="Overview" onDismiss={onDismiss}>
      <div className="overview">
        <ul className="ov-counts" aria-label="Worktrees by what comes next">
          {overviewCounts(rows).map(({ group, title, count }) => (
            <li key={group} className={`ov-count${group === 'needs-you' && count > 0 ? ' ov-count-you' : ''}`}>
              <span className="ov-number">{count}</span> {title}
              {group === 'push-ready' && <ReadinessStar />}
            </li>
          ))}
        </ul>
        {keelLessBadge !== null && (
          <div className="ov-keel-less" role="note">
            <span>{keelLessBadge}: nothing checks pushes and merges on this Mac.</span>
            <button type="button" className="btn-ui" onClick={onOpenKeelSetup}>
              Open keel Setup…
            </button>
          </div>
        )}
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
          {OVERVIEW_GROUPS.map((group) => ({ group, inGroup: rows.filter((row) => row.group === group) }))
            .filter(({ inGroup }) => inGroup.length > 0)
            .map(({ group, inGroup }) => (
              <section key={group} aria-labelledby={`ov-${group}`}>
                <h2 id={`ov-${group}`} className="gp-section-title">
                  {OVERVIEW_GROUP_TITLES[group]}
                  {group === 'push-ready' && <ReadinessStar />}
                </h2>
                <ul className="ov-rows">
                  {inGroup.map((row) => (
                    <Row key={row.worktreeId} row={row} keelLess={keelLessBadge !== null} first={row.worktreeId === firstRowId} onOpenWorktree={() => onOpenWorktree(row.worktreeId)} onOpenNeed={(need) => openNeed(row, need)} />
                  ))}
                </ul>
              </section>
            ))}
          {rows.length === 0 && <p className="sheet-text">No worktrees yet. Add a project to see its worktrees here.</p>}
        </div>
      </div>
      <div className="sheet-actions">
        <span className="sheet-actions-note">↑ ↓ move · ↵ open · Esc close</span>
        <button type="button" className="btn-ui" {...initialFocus(rows.length === 0)} onClick={onDismiss}>
          Close
        </button>
      </div>
    </Sheet>
  );
}

function Row({ row, keelLess, first, onOpenWorktree, onOpenNeed }: { row: OverviewRow; keelLess: boolean; first: boolean; onOpenWorktree: () => void; onOpenNeed: (need: OverviewNeed) => void }) {
  const activity = worktreeActivityMark(row.sessions.map((session) => session.state));
  return (
    <li className="ov-row">
      <div className="ov-who">
        <button type="button" className="text-row ov-name" data-focus-key={`worktree:${row.worktreeId}`} {...initialFocus(first)} onClick={onOpenWorktree}>
          {row.name}
        </button>
        <div className="gp-detail">
          {row.projectName} · <span className={`act-mark act-${activityClass(activity.mark)}`} aria-hidden="true">{activity.mark}</span> {activity.label}
        </div>
      </div>
      <div className="ov-gate">{row.folderGone ? <span className="gp-detail">{FOLDER_GONE_ROW_TEXT}</span> : <Steps strip={row.steps} keelLess={keelLess} />}</div>
      <div className="ov-next">
        {row.needs.map((need) => (
          <button key={need.kind === 'approval' ? need.chainId : need.sessionId} type="button" className="ov-need" data-focus-key={need.kind === 'approval' ? `approval:${row.worktreeId}:${need.chainId}` : `session:${need.sessionId}`} onClick={() => onOpenNeed(need)}>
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
