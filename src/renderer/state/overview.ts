import type { ChatItem } from '../../shared/chat.ts';
import { worktreeBadge, type GateView, type QueueEntry } from '../../shared/gate.ts';
import type { ProjectView, SessionView, WorktreeView } from '../../shared/ipc.ts';
import { isAwaitingOwner } from '../../shared/ownerAttention.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { singleLine } from '../../shared/singleLine.ts';
import { withStatusMarksEscaped } from '../../shared/statusMarks.ts';
import type { GateBadge } from '../../shared/types.ts';
import { shownWorktreeName } from '../../shared/worktreeName.ts';
import { needText, type NeedReason, type SessionNeedingYou } from './attention.ts';
import { deliveryStages, withCurrentStage, type StageStrip } from './deliveryView.ts';
import { isArchivedWorktree } from './viewModel.ts';

export const OVERVIEW_GROUPS = ['needs-you', 'sent-back', 'not-through', 'push-ready', 'unchecked'] as const;
export type OverviewGroup = (typeof OVERVIEW_GROUPS)[number];

export const OVERVIEW_GROUP_TITLES: Record<OverviewGroup, string> = {
  'needs-you': 'Needs you',
  'sent-back': 'Sent back by review',
  'not-through': 'Not through the gate yet',
  'push-ready': 'Ready to push, says keel',
  unchecked: 'Not checked by keel',
};

export type OverviewNeed =
  | { kind: 'session'; sessionId: string; sessionKind: SessionView['kind']; reason: NeedReason; text: string; asks: string | null }
  | { kind: 'approval'; chainId: string; text: string };

export interface OverviewRow {
  projectId: string;
  worktreeId: string;
  projectName: string;
  name: string;
  folderGone: boolean;
  group: OverviewGroup;
  needs: OverviewNeed[];
  steps: StageStrip;
  whyNotReady: string | null;
  denies: string | null;
  sessions: SessionView[];
}

export interface OverviewInput {
  projects: readonly ProjectView[];
  sessions: readonly SessionView[];
  chatItems: Readonly<Record<string, readonly ChatItem[]>>;
  needing: readonly SessionNeedingYou[];
  gates: ReadonlyMap<string, GateView>;
  queue: readonly QueueEntry[];
  archivedPaths: readonly string[];
  keelLessBadge: GateBadge | null;
}

export const APPROVE_TEXT = 'Review passed: approve in Terminal.app';
const DENIES_UNREAD_TEXT = 'recent denies could not be read';
const MAX_ASK_CHARS = 120;

export function overviewRows(input: OverviewInput): OverviewRow[] {
  const rows = input.projects.flatMap((project) =>
    project.worktrees.filter((worktree) => !isArchivedWorktree(worktree, project.root, input.archivedPaths) || needsIn(worktree.id, input).length > 0).map((worktree) => overviewRow(project, worktree, input)),
  );
  return OVERVIEW_GROUPS.flatMap((group) => {
    const inGroup = rows.filter((row) => row.group === group);
    return group === 'needs-you' ? inGroup.sort((first, second) => needRank(first.needs[0]!) - needRank(second.needs[0]!)) : inGroup;
  });
}

function overviewRow(project: ProjectView, worktree: WorktreeView, input: OverviewInput): OverviewRow {
  const view = input.gates.get(worktree.id) ?? null;
  const badge = worktreeBadge(view, input.keelLessBadge);
  const folderGone = worktree.folderGone === true;
  const needs = needsIn(worktree.id, input);
  return {
    worktreeId: worktree.id,
    projectId: project.id,
    projectName: project.name,
    name: shownWorktreeName(worktree),
    folderGone,
    group: needs.length > 0 ? 'needs-you' : gateGroup(badge, view, folderGone),
    needs,
    steps: gateSteps(view),
    whyNotReady: needs.length > 0 || folderGone || input.keelLessBadge !== null ? null : whyNotReady(view),
    denies: input.keelLessBadge !== null ? null : deniesText(view),
    sessions: input.sessions.filter((session) => session.worktreeId === worktree.id),
  };
}

function gateGroup(badge: GateBadge | null, view: GateView | null, folderGone: boolean): Exclude<OverviewGroup, 'needs-you'> {
  if (folderGone || badge === 'unknown' || badge?.startsWith('ungated')) return 'unchecked';
  if (badge === 'NEEDS_FIXES') return 'sent-back';
  return view?.check?.kind === 'read' && view.check.ok ? 'push-ready' : 'not-through';
}

function needsIn(worktreeId: string, { needing, queue, chatItems }: OverviewInput): OverviewNeed[] {
  const sessionNeeds = needing
    .filter((need) => need.session.worktreeId === worktreeId)
    .map((need): OverviewNeed => ({ kind: 'session', sessionId: need.session.id, sessionKind: need.session.kind, reason: need.reason, text: `${need.session.label}: ${needText(need)}`, asks: need.reason === 'decision' ? openAsk(chatItems[need.session.id] ?? []) : null }));
  const approvals = queue.filter((entry) => entry.worktreeIds.includes(worktreeId)).map((entry): OverviewNeed => ({ kind: 'approval', chainId: entry.chainId, text: APPROVE_TEXT }));
  return [...sessionNeeds, ...approvals].sort((first, second) => needRank(first) - needRank(second));
}

const NEED_RANKS: Record<NeedReason | 'approval', number> = { decision: 0, approval: 1, unseen: 2, refused: 3 };

function needRank(need: OverviewNeed): number {
  return NEED_RANKS[need.kind === 'approval' ? 'approval' : need.reason];
}

function openAsk(items: readonly ChatItem[]): string | null {
  const open = items.find(isAwaitingOwner);
  if (open?.kind === 'permission') return shownAsk([open.tool, open.target].filter(Boolean).join(' '));
  if (open?.kind === 'question') return shownAsk(open.questions[0]?.question ?? '');
  return null;
}

function shownAsk(text: string): string {
  return singleLine(withStatusMarksEscaped(withUnseenEscaped(text)), MAX_ASK_CHARS);
}

export function gateSteps(view: GateView | null): StageStrip {
  const strip = deliveryStages(view);
  if (strip.kind !== 'stages') return strip;
  return { kind: 'stages', stages: withCurrentStage(strip.stages.filter((stage) => stage.name !== 'Tests')) };
}

function whyNotReady(view: GateView | null): string | null {
  if (view?.check?.kind === 'unknown') return view.check.detail;
  if (view?.check?.kind !== 'read' || !view.check.gated || view.check.ok) return null;
  const [first, ...more] = view.check.reasons;
  if (first === undefined) return null;
  return `${first.ruleId} ${first.text}${more.length === 0 ? '' : `, and ${more.length} more`}`;
}

function deniesText(view: GateView | null): string | null {
  if (view === null) return null;
  if (view.denies.kind !== 'read') return DENIES_UNREAD_TEXT;
  const [latest] = view.denies.rows;
  if (latest === undefined) return null;
  const count = view.denies.rows.length;
  return `${count} recent ${count === 1 ? 'deny' : 'denies'} · ${count === 1 ? '' : 'latest '}${latest.ruleId}`;
}

export type OverviewFilter = 'all' | OverviewGroup;

export function overviewResults(rows: readonly OverviewRow[], query: string, filter: OverviewFilter) {
  const term = query.trim().toLowerCase();
  const matches = rows.filter((row) => row.projectName.toLowerCase().includes(term) || row.name.toLowerCase().includes(term));
  const visible = filter === 'all' ? matches : matches.filter((row) => row.group === filter);
  return { matches, visible };
}

export function overviewCounts(rows: readonly OverviewRow[]): Array<{ group: OverviewGroup; title: string; count: number }> {
  return OVERVIEW_GROUPS.map((group) => ({ group, title: OVERVIEW_GROUP_TITLES[group], count: rows.filter((row) => row.group === group).length }));
}

export function overviewButtonText(needing: number): string {
  return needing === 0 ? 'Overview' : `Overview · ${needing} ${needing === 1 ? 'needs' : 'need'} you`;
}
