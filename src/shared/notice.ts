export type NoticeTarget = { kind: 'session'; worktreeId: string; sessionId: string } | { kind: 'gate'; worktreeId: string } | { kind: 'keel_setup' };

export interface Notice {
  text: string;
  target: NoticeTarget;
}

const NOTICE_NAME_MAX_CHARS = 40;
const NOT_PRINTABLE_ASCII = /[^\x20-\x7e]/g;
const UNNAMED_WORKTREE = 'worktree';

export function waitingNoticeName(worktreePath: string): string {
  const folder = worktreePath.split('/').filter((part) => part.length > 0).at(-1) ?? '';
  const printable = folder.replace(NOT_PRINTABLE_ASCII, '').slice(0, NOTICE_NAME_MAX_CHARS).trim();
  return printable === '' ? UNNAMED_WORKTREE : printable;
}

export function waitingNoticeText(worktreeName: string): string {
  return `${worktreeName}: waiting for your input`;
}

export function passNoticeText(repo: string, chainId: string): string {
  return `${repo} ${chainId}: review PASS. Still needs your approval in Terminal.app.`;
}

export function needsFixesNoticeText(repo: string, chainId: string): string {
  return `${repo} ${chainId}: review NEEDS_FIXES`;
}

const NOTICE_COMMIT_LENGTH = 10;

export function keelUpdateNoticeText(installedCommit: string, originCommit: string): string {
  const shown = (commit: string) => commit.slice(0, NOTICE_COMMIT_LENGTH);
  return `keel was updated: origin is at ${shown(originCommit)}, installed is ${shown(installedCommit)}. Open the keel sheet and press Update keel.`;
}

export function settingsChangedNoticeText(worktreeName: string, sessionLabel: string, file: string): string {
  const fileName = file.split('/').at(-1) ?? file;
  return `${worktreeName} ${sessionLabel}: settings changed: permissions/hooks in ${fileName}`;
}
