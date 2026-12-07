export type NoticeTarget = { kind: 'session'; worktreeId: string; sessionId: string } | { kind: 'gate'; worktreeId: string };

export interface Notice {
  text: string;
  target: NoticeTarget;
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
