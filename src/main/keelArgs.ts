export function keelCheckArgs(worktree: string): string[] {
  return ['evidence', 'check', '--repo', worktree];
}

export function keelShowArgs(repo: string, rootRunId: string | null): string[] {
  const args = ['evidence', 'show', '--repo', repo];
  return rootRunId === null ? args : [...args, '--root', rootRunId];
}
