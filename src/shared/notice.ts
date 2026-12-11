import { UNSHOWN_CHARS } from './singleLine.ts';
import { withStatusMarksEscaped } from './statusMarks.ts';

export type NoticeTarget = { kind: 'session'; worktreeId: string; sessionId: string } | { kind: 'gate'; worktreeId: string } | { kind: 'keel_setup' };

export interface Notice {
  text: string;
  target: NoticeTarget;
  goesWhenViewed?: true;
}

export const MAX_BANNERS_OF_A_KIND = 3;

export function bannersWith(shown: readonly Notice[], arriving: Notice, onScreenSessionId: string | null): Notice[] {
  if (isWaitingNoticeOf(arriving, onScreenSessionId)) return [...shown];
  const newestFirst = [arriving, ...shown.filter((notice) => noticeKey(notice) !== noticeKey(arriving))];
  const waiting = newestFirst.filter((notice) => notice.goesWhenViewed === true).slice(0, MAX_BANNERS_OF_A_KIND);
  const lasting = newestFirst.filter((notice) => notice.goesWhenViewed !== true).slice(0, MAX_BANNERS_OF_A_KIND);
  return newestFirst.filter((notice) => waiting.includes(notice) || lasting.includes(notice));
}

export function withoutViewedNotices(notices: readonly Notice[], viewedSessionId: string): Notice[] {
  return notices.filter((notice) => !isWaitingNoticeOf(notice, viewedSessionId));
}

export function noticeKey(notice: Notice): string {
  const session = notice.target.kind === 'session' ? notice.target.sessionId : notice.target.kind;
  return `${session} ${notice.text}`;
}

function isWaitingNoticeOf(notice: Notice, sessionId: string | null): boolean {
  return notice.goesWhenViewed === true && notice.target.kind === 'session' && notice.target.sessionId === sessionId;
}

const NOTICE_NAME_MAX_CHARS = 40;
const NOT_SHOWN_IN_NOTICE = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const UNNAMED_WORKTREE = 'worktree';

export function waitingNoticeName(worktreePath: string): string {
  const folder = worktreePath.split('/').filter((part) => part.length > 0).at(-1) ?? '';
  const shown = folder.normalize('NFC').replace(NOT_SHOWN_IN_NOTICE, '').replace(UNSHOWN_CHARS, '');
  const name = [...shown].slice(0, NOTICE_NAME_MAX_CHARS).join('').trim();
  return name === '' ? UNNAMED_WORKTREE : withStatusMarksEscaped(name);
}

export type WaitingKind = 'decision' | 'finished_turn' | 'waiting';

const WAITING_KIND_TEXT: Record<WaitingKind, string> = {
  decision: 'needs your decision',
  finished_turn: 'finished a turn',
  waiting: 'waiting for your input',
};

export function waitingNoticeText(worktreeName: string, kind: WaitingKind): string {
  return `${worktreeName}: ${WAITING_KIND_TEXT[kind]}`;
}

export function passNoticeText(repo: string, chainId: string): string {
  return `${repo} ${chainId}: review PASS. Still needs your approval in Terminal.app.`;
}

export function needsFixesNoticeText(repo: string, chainId: string): string {
  return `${repo} ${chainId}: review NEEDS_FIXES`;
}

const NOTICE_COMMIT_LENGTH = 10;

export function keelUpdateNoticeText(installedCommit: string, originCommit: string, updateButtonUsable: boolean): string {
  const shown = (commit: string) => commit.slice(0, NOTICE_COMMIT_LENGTH);
  const next = updateButtonUsable ? 'Open the keel sheet and press Update keel.' : 'Open the keel sheet for the command to run in Terminal.app.';
  return `keel was updated: origin is at ${shown(originCommit)}, installed is ${shown(installedCommit)}. ${next}`;
}

export function settingsChangedNoticeText(worktreeName: string, sessionLabel: string, file: string): string {
  const fileName = file.split('/').at(-1) ?? file;
  return `${worktreeName} ${sessionLabel}: settings changed: permissions/hooks in ${fileName}`;
}
