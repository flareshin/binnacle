export type WorktreeTexts = ReadonlyMap<string, string>;

export function worktreeText(texts: WorktreeTexts, worktreeId: string | null): string {
  return worktreeId === null ? '' : (texts.get(worktreeId) ?? '');
}

export function withWorktreeText(texts: WorktreeTexts, worktreeId: string | null, text: string): WorktreeTexts {
  if (worktreeId === null) return texts;
  const next = new Map(texts);
  if (text === '') next.delete(worktreeId);
  else next.set(worktreeId, text);
  return next;
}
