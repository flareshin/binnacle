export const MAX_WORKTREE_FILES = 20000;

export type WorktreeFiles = { kind: 'read'; files: string[]; truncated: boolean } | { kind: 'failed'; error: string };
