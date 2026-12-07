import path from 'node:path';
import type { WorktreeOpener } from '../shared/ipc.ts';
import { OPEN_BINARY } from './keelSetup.ts';

const OPENER_FLAGS: Record<WorktreeOpener, readonly string[]> = {
  terminal: ['-a', 'Terminal'],
  finder: ['-R'],
};

export function openWorktreeCommand(opener: WorktreeOpener, worktreePath: string): string[] | null {
  if (!path.isAbsolute(worktreePath)) return null;
  return [OPEN_BINARY, ...OPENER_FLAGS[opener], worktreePath];
}
