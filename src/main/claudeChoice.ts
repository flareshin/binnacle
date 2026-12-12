import path from 'node:path';
import type { ChooseClaudeResult } from '../shared/ipc.ts';

export const CLAUDE_FILE_NAME = 'claude';
export const CLAUDE_CHOICE_UNSIGNED = 'binnacle could not sign this choice so that it holds after a restart: its Keychain item is unavailable, or this is a development build, which keeps no signing key. Nothing was saved.';

export const CLAUDE_CHOICE_NOT_WRITTEN = 'binnacle could not write this choice to its state file. Nothing was saved.';
export const CLAUDE_CLEAR_NOT_WRITTEN = 'binnacle could not write its state file, so the chosen claude stays. Nothing was changed.';
export type ClaudeChoiceSave = 'saved' | 'unsigned' | 'not_written';

export interface PickedFileFacts {
  isFile: boolean;
  isExecutable: boolean;
}

export function claudeChoiceRefusal(file: string, facts: PickedFileFacts): string | null {
  if (!path.isAbsolute(file)) return 'The chosen path is not absolute.';
  if (path.basename(file) !== CLAUDE_FILE_NAME) return `binnacle runs only a file named ${CLAUDE_FILE_NAME}. The chosen file is named ${path.basename(file)}.`;
  if (!facts.isFile) return 'The chosen path is not a file.';
  if (!facts.isExecutable) return 'The chosen file has no execute permission.';
  return null;
}

export interface ClaudeChoiceDeps {
  facts(file: string): Promise<PickedFileFacts>;
  save(file: string): ClaudeChoiceSave;
}

export async function chooseClaudeAt(file: string, deps: ClaudeChoiceDeps): Promise<ChooseClaudeResult> {
  const refusal = claudeChoiceRefusal(file, await deps.facts(file));
  if (refusal !== null) return { status: 'refused', reason: refusal };
  const save = deps.save(file);
  if (save === 'saved') return { status: 'chosen', path: file };
  return { status: 'refused', reason: save === 'unsigned' ? CLAUDE_CHOICE_UNSIGNED : CLAUDE_CHOICE_NOT_WRITTEN };
}

export interface FilePick {
  canceled: boolean;
  filePaths: readonly string[];
}

export function pickedClaudeFile(picked: FilePick): string | null {
  const file = picked.filePaths[0];
  return picked.canceled || file === undefined ? null : file;
}

export interface FileReads {
  isFile(file: string): Promise<boolean>;
  isExecutable(file: string): Promise<boolean>;
}

export async function readClaudeFileFacts(file: string, reads: FileReads): Promise<PickedFileFacts> {
  try {
    return { isFile: await reads.isFile(file), isExecutable: await reads.isExecutable(file) };
  } catch {
    return { isFile: false, isExecutable: false };
  }
}
