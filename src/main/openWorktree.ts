import path from 'node:path';
import type { WorktreeOpener } from '../shared/ipc.ts';
import { EDITOR_APP_NAMES, type EditorChoice } from '../shared/preferences.ts';
import { OPEN_BINARY } from './keelSetup.ts';

const OPENER_FLAGS: Record<Exclude<WorktreeOpener, 'editor'>, readonly string[]> = {
  terminal: ['-a', 'Terminal'],
  finder: ['-R'],
};

export function openWorktreeCommand(opener: WorktreeOpener, worktreePath: string, editor: EditorChoice = 'none'): string[] | null {
  if (!path.isAbsolute(worktreePath)) return null;
  if (opener !== 'editor') return [OPEN_BINARY, ...OPENER_FLAGS[opener], worktreePath];
  return editor === 'none' ? null : [OPEN_BINARY, '-a', EDITOR_APP_NAMES[editor], worktreePath];
}
