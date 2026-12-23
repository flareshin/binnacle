import { createContext, useContext, type ReactNode } from 'react';
import { describedTip, tip } from './Tooltip.tsx';
import { gitChangesText, gitUpstreamText, type ChainReading, type CheckReading, type DenyReading, type GateView, type GitReading, type ReadinessReason } from '../../shared/gate.ts';
import type { SessionView } from '../../shared/ipc.ts';
import { FOLDER_GONE_TEXT } from '../../shared/worktreeFolder.ts';
import { heldWhile } from './Sheets.tsx';
import { PR_LABEL, PR_OPENING_LABEL, PR_TIP, PUSH_LABEL, PUSH_TIP, PUSHING_LABEL, pushStanding, type PushOutcome, type PushStanding } from '../state/pushText.ts';
import { registryChangeText, type RegistryRowChange } from '../../shared/registryRows.ts';
import {
  CHECKING_TEXT,
  clockTime,
  commitTip,
  GATE_TERM_TIPS,
  gateRowValue,
  MERGE_READINESS_TOOLTIP,
  REGISTRY_CHANGED_LABEL,
  REGISTRY_CHANGED_NOTE,
  REGISTRY_CHANGED_TITLE,
  REGISTRY_NOTE,
  REGISTRY_NOTE_TIP,
  UNGATED_MEANING,
  UNGATED_NOTE,
} from '../state/gateText.ts';
import { PanelTitle } from './PanelTitle.tsx';

const Checking = createContext(false);

interface GatePanelProps {
  worktreeName: string | null;
  folderGone?: boolean;
  view: GateView | null;
  openSessions: SessionView[];
  onJumpToSession: (sessionId: string) => void;
  onClose?: () => void;
  push?: PushControl;
}

export interface PushControl {
  busy: 'branch' | 'pull-request' | null;
  outcome: PushOutcome | null;
  onPush: () => void;
  onOpenPullRequest: () => void;
}

export function GatePanel({ worktreeName, folderGone = false, view, openSessions, onJumpToSession, onClose, push }: GatePanelProps) {
  return (
    <>
      <PanelTitle heading={worktreeName ? `GATE · ${worktreeName}` : 'GATE'} onClose={onClose} />
      {worktreeName === null ? (
        <div className="placeholder-note">Select a worktree</div>
      ) : folderGone ? (
        <div className="placeholder-note">{FOLDER_GONE_TEXT}</div>
      ) : view === null || view.check === null ? (
        <div className="placeholder-note">{CHECKING_TEXT}</div>
      ) : (
        <Checking value={view.checking}>
          <GateRows view={view} check={view.check} openSessions={openSessions} onJumpToSession={onJumpToSession} push={push} />
        </Checking>
      )}
    </>
  );
}

function PushRows({ standing, push }: { standing: PushStanding; push: PushControl }) {
  return (
    <div className="gp-group" role="group" aria-label="Push and pull request">
      {!standing.offered && <p className="gp-plain">{standing.whyNot}</p>}
      {standing.offered && (
        <div className="gp-push">
          <button type="button" className="btn-ui" {...describedTip(PUSH_TIP)} {...heldWhile(push.busy !== null, push.onPush)}>
            {push.busy === 'branch' ? PUSHING_LABEL : PUSH_LABEL}
          </button>
          <button type="button" className="btn-ui" {...describedTip(PR_TIP)} {...heldWhile(push.busy !== null, push.onOpenPullRequest)}>
            {push.busy === 'pull-request' ? PR_OPENING_LABEL : PR_LABEL}
          </button>
        </div>
      )}
      {push.outcome !== null && (
        <p className={push.outcome.ok ? 'gp-plain' : 'inline-error'} role={push.outcome.ok ? 'status' : 'alert'}>
          {push.outcome.text}
        </p>
      )}
    </div>
  );
}

interface GateRowsProps {
  view: GateView;
  check: CheckReading;
  openSessions: SessionView[];
  onJumpToSession: (id: string) => void;
  push?: PushControl;
}

function GateRows({ view, check, openSessions, onJumpToSession, push }: GateRowsProps) {
  return (
    <>
      {check.kind === 'unknown' ? (
        <div className="gp-group">
          <Row label="gate" value={<span className="gate-badge badge-dim">unknown</span>} />
          <div className="gp-detail">{check.detail}</div>
        </div>
      ) : (
        <div className="gp-group">
          <Row label="risk" value={check.risk ?? '—'} tip={GATE_TERM_TIPS.risk} />
          <Row label="gated" value={check.gated ? 'yes' : 'no'} tip={GATE_TERM_TIPS.gated} />
        </div>
      )}
      {view.registryChanges.length > 0 && <RegistryChanged changes={view.registryChanges} />}
      {check.kind === 'read' && !check.gated && (
        <div className="gp-note">
          {UNGATED_NOTE}
          <div className="gp-detail">{UNGATED_MEANING}</div>
        </div>
      )}
      {check.kind === 'read' && check.gated && (
        <>
          <EvidenceRows view={view} />
          {check.reasons.length > 0 && <WhyNotReady reasons={check.reasons} />}
        </>
      )}
      {push && <PushRows standing={pushStanding(check, view.show)} push={push} />}
      {view.git && <GitRows git={view.git} />}
      <Denies denies={view.denies} openSessions={openSessions} onJumpToSession={onJumpToSession} />
      <div className="gp-group gp-footer">
        {view.registryChanges.length === 0 && <div {...tip(REGISTRY_NOTE_TIP)}>{REGISTRY_NOTE}</div>}
        <div>{view.checking || view.checkedAt === null ? CHECKING_TEXT : `checked ${clockTime(view.checkedAt)}`}</div>
      </div>
    </>
  );
}

function RegistryChanged({ changes }: { changes: RegistryRowChange[] }) {
  return (
    <div className="gp-group gp-registry-changed" role="group" aria-label={REGISTRY_CHANGED_LABEL}>
      <div className="gp-section-title">{REGISTRY_CHANGED_TITLE}</div>
      <div className="gp-detail">{REGISTRY_CHANGED_NOTE}</div>
      <ul className="gp-list">
        {changes.map((change, index) => (
          <li key={`${change.seenAt}-${index}`}>
            {clockTime(change.seenAt)} {registryChangeText(change)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function GitRows({ git }: { git: GitReading }) {
  if (git.kind === 'unknown') {
    return (
      <div className="gp-group" aria-label="Git">
        <GitTitle />
        <div className="gp-detail">{git.detail}</div>
      </div>
    );
  }
  return (
    <div className="gp-group gp-git" aria-label="Git">
      <GitTitle />
      <Row label="branch" value={git.branch ?? 'detached HEAD'} mono />
      <Row label="upstream" value={gitUpstreamText(git)} />
      <Row label="changes" value={gitChangesText(git)} />
      {git.commits.length > 0 && (
        <ul className="gp-list gp-commits" aria-label="Recent commits">
          {git.commits.map((commit) => (
            <li key={commit.hash} {...tip(commitTip(commit))} aria-description={commit.committedAt}>
              <span className="mono">{commit.hash}</span> {commit.subject}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GitTitle() {
  return (
    <div className="gp-section-title" {...describedTip('Read from the repo. Branch names and commit subjects are written by whoever committed, agents included.')}>
      GIT <span className="unverified-tag">names unverified</span>
    </div>
  );
}

function EvidenceRows({ view }: { view: GateView }) {
  const show = view.show;
  if (show.kind !== 'read') {
    return (
      <div className="gp-group gp-tier">
        <Row label="approval" value="unknown" />
        <Row label="review" value="unknown" />
        {show.kind === 'unknown' && <div className="gp-detail">{show.detail}</div>}
      </div>
    );
  }
  return (
    <>
      <div className="gp-group gp-tier" aria-label="Owner approval" {...describedTip(GATE_TERM_TIPS.signed)}>
        <div className="gp-row">
          <span className="gp-label">approval</span>
          <SignedRow chain={show.chain} />
        </div>
      </div>
      <div className="gp-group gp-tier" aria-label="keel's judgment">
        <Row label="review" value={show.chain?.verdict ?? 'none'} tone={show.chain?.verdict === 'NEEDS_FIXES' ? 'rose' : undefined} tip={GATE_TERM_TIPS.review} />
        {show.chain && <Row label="chain" value={show.chain.id} mono tip={GATE_TERM_TIPS.chain} />}
        <Row
          label="tests"
          value={show.testsRecorded ? 'recorded' : 'none'}
          tip="Repo-level: keel evidence show lists tests evidence for this repo, not for this worktree's HEAD"
        />
      </div>
      {view.score !== null && (
        <div className="gp-group gp-tier" aria-label="Unverified">
          <div className="gp-row gp-unverified">
            <span className="gp-label">score</span>
            <span>
              {view.score} <span className="unverified-tag">unverified</span>
            </span>
          </div>
        </div>
      )}
    </>
  );
}

function SignedRow({ chain }: { chain: ChainReading | null }) {
  if (useContext(Checking)) return <div className="gp-plain">{CHECKING_TEXT}</div>;
  if (chain?.approved) {
    return (
      <div className="signed-approved">
        <span aria-hidden="true">⚿</span> approval recorded
      </div>
    );
  }
  return <div className="gp-plain">no approval recorded</div>;
}

function WhyNotReady({ reasons }: { reasons: ReadinessReason[] }) {
  return (
    <div className="gp-group">
      <div className="gp-section-title">WHY NOT READY</div>
      <ul className="gp-list">
        {reasons.map((reason, index) => (
          <li key={index}>
            · {reason.ruleId} {reason.text}
            <sup className="star" {...describedTip(MERGE_READINESS_TOOLTIP)}>
              *
            </sup>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Denies({ denies, openSessions, onJumpToSession }: { denies: DenyReading; openSessions: SessionView[]; onJumpToSession: (id: string) => void }) {
  return (
    <div className="gp-group">
      <div className="gp-section-title">RECENT DENIES</div>
      {denies.kind === 'unavailable' ? (
        <div className="gp-detail" {...describedTip(denies.reason)}>
          denies not available yet
        </div>
      ) : denies.rows.length === 0 ? (
        <div className="gp-detail">no denies</div>
      ) : (
        <ul className="gp-list">
          {denies.rows.map((row, index) => {
            const tab = openSessions.find((session) => session.id === row.sessionId);
            const text = `${clockTime(row.at)} ${row.ruleId} · ${row.hook}`;
            return (
              <li key={`${row.at}-${index}`}>
                {tab ? (
                  <button type="button" className="text-row" onClick={() => onJumpToSession(tab.id)}>
                    {text} → {tab.label}
                  </button>
                ) : (
                  <span>{text} (session closed)</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Row({ label, value, tip, mono, tone }: { label: string; value: ReactNode; tip?: string; mono?: boolean; tone?: 'rose' }) {
  const checking = useContext(Checking);
  return (
    <div className="gp-row" {...(tip === undefined ? {} : describedTip(tip))}>
      <span className="gp-label">{label}</span>
      <span className={`gp-value${mono && !checking ? ' mono' : ''}${tone && !checking ? ` tone-${tone}` : ''}`}>{gateRowValue(value, checking)}</span>
    </div>
  );
}
