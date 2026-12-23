import { EMPTY_DELIVERY, type AgentRun, type PlanStep, type SessionDelivery } from '../../shared/delivery.ts';
import type { GateView, QueueEntry } from '../../shared/gate.ts';
import type { SessionView } from '../../shared/ipc.ts';
import { FOLDER_GONE_TEXT } from '../../shared/worktreeFolder.ts';
import {
  agentCostume,
  agentDetail,
  agentSummary,
  deliveryStages,
  modelFamily,
  needsYou,
  newestLiveFirst,
  PLAN_STEP_WORDS,
  planSummary,
  stageWord,
  type NeedsRow,
  type StageStrip,
} from '../state/deliveryView.ts';
import { CHECKING_TEXT, MERGE_READINESS_TOOLTIP, UNGATED_NOTE } from '../state/gateText.ts';
import type { SessionNeedingYou } from '../state/attention.ts';
import { AgentCrab } from './AgentCrab.tsx';
import { describedTip } from './Tooltip.tsx';
import { sessionTabMark, tabPhaseClass } from '../state/viewModel.ts';
import { PanelTitle } from './PanelTitle.tsx';

const TESTS_ARE_REPO_LEVEL = 'Tests are repo-level: keel evidence show lists tests evidence for this repo, not for this worktree’s HEAD';
const CHAT_ONLY_NOTE = 'Plan and agents are read from chat sessions only.';

interface DeliveryPanelProps {
  needing: SessionNeedingYou[];
  worktreeId: string | null;
  worktreeName: string | null;
  folderGone?: boolean;
  view: GateView | null;
  sessions: SessionView[];
  activeSessionId: string | null;
  deliveries: Readonly<Record<string, SessionDelivery>>;
  queue: QueueEntry[];
  onJumpToSession: (sessionId: string) => void;
  onOpenApproval: (chainId: string) => void;
  onClose?: () => void;
}

export function DeliveryPanel(props: DeliveryPanelProps) {
  const { worktreeId, worktreeName, sessions, activeSessionId, deliveries } = props;
  const activeSession = sessions.find((session) => session.id === activeSessionId) ?? null;
  return (
    <>
      <PanelTitle heading={worktreeName ? `DELIVERY · ${worktreeName}` : 'DELIVERY'} onClose={props.onClose} />
      {worktreeId === null ? (
        <div className="placeholder-note">Select a worktree</div>
      ) : (
        <>
          {props.folderGone ? <div className="placeholder-note">{FOLDER_GONE_TEXT}</div> : <Stages strip={deliveryStages(props.view)} />}
          <NeedsYou rows={needsYou(worktreeId, props.needing, props.queue)} onJumpToSession={props.onJumpToSession} onOpenApproval={props.onOpenApproval} />
          <Sessions sessions={sessions} deliveries={deliveries} onJumpToSession={props.onJumpToSession} />
          {activeSession !== null && <SessionWork session={activeSession} delivery={deliveries[activeSession.id] ?? EMPTY_DELIVERY} />}
        </>
      )}
    </>
  );
}

function Stages({ strip }: { strip: StageStrip }) {
  return (
    <div className="gp-group" aria-label="Stages, keel's judgment">
      <div className="gp-section-title">STAGES</div>
      {strip.kind === 'checking' && <div className="gp-detail">{CHECKING_TEXT}</div>}
      {strip.kind === 'unknown' && <div className="gp-detail">unknown: {strip.detail}</div>}
      {strip.kind === 'ungated' && <div className="gp-detail">{UNGATED_NOTE}</div>}
      {strip.kind === 'stages' && (
        <>
          <ol className="gp-list">
            {strip.stages.map((stage) => (
              <li key={stage.name} className={`dv-stage${stage.isCurrent ? ' current' : ''}`} aria-current={stage.isCurrent ? 'step' : undefined}>
                <span className="dv-status">{stageWord(stage)}</span>
                <span className="dv-name">{stage.name}</span>
                <span className={`dv-detail${stage.status === 'failed' ? ' dv-failed' : ''}`}>
                  {stage.detail}
                  {stage.readinessOnly && (
                    <sup className="star" {...describedTip(MERGE_READINESS_TOOLTIP)}>
                      *
                    </sup>
                  )}
                </span>
              </li>
            ))}
          </ol>
          <div className="gp-detail">{TESTS_ARE_REPO_LEVEL}</div>
        </>
      )}
    </div>
  );
}

function NeedsYou({ rows, onJumpToSession, onOpenApproval }: { rows: NeedsRow[]; onJumpToSession: (id: string) => void; onOpenApproval: (chainId: string) => void }) {
  return (
    <div className="gp-group">
      <div className="gp-section-title">NEEDS YOU</div>
      {rows.length === 0 ? (
        <div className="gp-detail">nothing waits for you here</div>
      ) : (
        <ul className="gp-list">
          {rows.map((row) => (
            <li key={row.kind === 'session' ? row.sessionId : row.chainId}>
              {row.kind === 'session' ? (
                <button type="button" className="text-row" onClick={() => onJumpToSession(row.sessionId)}>
                  {row.text}
                </button>
              ) : (
                <button type="button" className="text-row" aria-label={`${row.ask} ${row.chainId}`} onClick={() => onOpenApproval(row.chainId)}>
                  <span className="dv-need">
                    {row.ask}
                    <span className="dv-chain">{row.chainId}</span>
                  </span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Sessions({ sessions, deliveries, onJumpToSession }: { sessions: SessionView[]; deliveries: Readonly<Record<string, SessionDelivery>>; onJumpToSession: (id: string) => void }) {
  return (
    <div className="gp-group">
      <div className="gp-section-title">SESSIONS ({sessions.length})</div>
      {sessions.length === 0 ? (
        <div className="gp-detail">no sessions in this worktree</div>
      ) : (
        <ul className="gp-list">
          {sessions.map((session) => {
            const { mark, label } = sessionTabMark(session.state);
            const delivery = deliveries[session.id] ?? EMPTY_DELIVERY;
            const plan = planSummary(delivery.plan);
            const agents = agentSummary(delivery.agents);
            return (
              <li key={session.id} className={`dv-session ${tabPhaseClass(session.state)}`}>
                <button type="button" className="text-row" onClick={() => onJumpToSession(session.id)}>
                  <span className="tab-mark" aria-hidden="true">
                    {mark}
                  </span>
                  <span>
                    {session.label} · {label}
                  </span>
                </button>
                {plan !== null && <div className="gp-unverified">plan {plan}</div>}
                {agents !== null && <div className="gp-unverified">agents {agents}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SessionWork({ session, delivery }: { session: SessionView; delivery: SessionDelivery }) {
  if (session.kind !== 'chat') {
    return (
      <div className="gp-group">
        <div className="gp-section-title">PLAN AND AGENTS · {session.label}</div>
        <div className="gp-detail">{CHAT_ONLY_NOTE}</div>
      </div>
    );
  }
  return (
    <>
      <Plan sessionLabel={session.label} steps={delivery.plan} />
      <Agents sessionLabel={session.label} agents={newestLiveFirst(delivery.agents)} />
    </>
  );
}

function Plan({ sessionLabel, steps }: { sessionLabel: string; steps: PlanStep[] }) {
  return (
    <div className="gp-group" aria-label="Plan, unverified">
      <UnverifiedTitle text={`PLAN · ${sessionLabel}`} />
      {steps.length === 0 ? (
        <div className="gp-detail">no task list yet</div>
      ) : (
        <ol className="gp-list">
          {steps.map((step) => (
            <li key={step.id} className={`dv-step${step.status === 'in_progress' ? ' current' : ''}`} aria-current={step.status === 'in_progress' ? 'step' : undefined}>
              <span className="dv-status">{PLAN_STEP_WORDS[step.status]}</span>
              <span className="dv-text">{step.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Agents({ sessionLabel, agents }: { sessionLabel: string; agents: AgentRun[] }) {
  return (
    <div className="gp-group" aria-label="Agents, unverified">
      <UnverifiedTitle text={`AGENTS (${agents.length}) · ${sessionLabel}`} />
      {agents.length === 0 ? (
        <div className="gp-detail">no subagents yet</div>
      ) : (
        <ul className="gp-list">
          {agents.map((agent) => (
            <li key={agent.taskId} className="dv-agent">
              <AgentCrab costume={agentCostume(agent)} modelFamily={modelFamily(agent.model)} status={agent.status} />
              <div className="dv-agent-text">
                <div className="dv-text">{agent.description}</div>
                <div className={`gp-detail${agent.status === 'failed' ? ' dv-failed' : ''}`}>{agentDetail(agent)}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function UnverifiedTitle({ text }: { text: string }) {
  return (
    <div className="gp-section-title">
      {text} <span className="unverified-tag">unverified</span>
    </div>
  );
}
