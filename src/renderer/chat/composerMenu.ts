import type { ChatCommand } from '../../shared/chat.ts';
import type { WorktreeFiles } from '../../shared/worktreeFiles.ts';

export const MENU_ROWS = 8;

export interface ComposerTrigger {
  kind: 'command' | 'file';
  query: string;
  start: number;
  end: number;
}

const COMMAND_TRIGGER = /^\/([^\s]*)$/;
const FILE_TRIGGER = /(?:^|\s)@([^\s"]*)$/;

export function composerTrigger(draft: string, caret: number): ComposerTrigger | null {
  const before = draft.slice(0, caret);
  const command = COMMAND_TRIGGER.exec(before);
  if (command) return { kind: 'command', query: command[1]!, start: 0, end: caret };
  const file = FILE_TRIGGER.exec(before);
  if (!file) return null;
  const query = file[1]!;
  return { kind: 'file', query, start: caret - query.length - 1, end: caret };
}

export function matchingCommands(commands: readonly ChatCommand[], query: string, limit: number = MENU_ROWS): ChatCommand[] {
  const wanted = query.toLowerCase();
  const exact = commands.filter((command) => command.name.toLowerCase() === wanted);
  const starting = commands.filter((command) => !exact.includes(command) && command.name.toLowerCase().startsWith(wanted));
  const containing = commands.filter((command) => !exact.includes(command) && !starting.includes(command) && command.name.toLowerCase().includes(wanted));
  return [...exact, ...starting, ...containing].slice(0, limit);
}

export function matchingFiles(files: readonly string[], query: string, limit: number = MENU_ROWS): string[] {
  const wanted = query.toLowerCase();
  const nameStarts: string[] = [];
  const pathContains: string[] = [];
  for (const file of files) {
    const lowered = file.toLowerCase();
    if (baseName(lowered).startsWith(wanted)) nameStarts.push(file);
    else if (lowered.includes(wanted)) pathContains.push(file);
    if (nameStarts.length === limit) break;
  }
  return [...nameStarts, ...pathContains].slice(0, limit);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function isWholeCommandTyped(draft: string, activeCommandLabel: string | undefined): boolean {
  return activeCommandLabel !== undefined && draft.trim() === activeCommandLabel;
}

export function commandInsert(name: string): string {
  return `/${name} `;
}

export function fileInsert(path: string): string {
  return /\s/.test(path) && !path.includes('"') ? `@"${path}" ` : `@${path} `;
}

export interface ComposerEdit {
  draft: string;
  caret: number;
}

export function applyPick(draft: string, trigger: ComposerTrigger, insert: string): ComposerEdit {
  const before = draft.slice(0, trigger.start);
  return { draft: before + insert + draft.slice(trigger.end), caret: before.length + insert.length };
}

export function fileMenuNote(files: WorktreeFiles | null, shown: number): string | null {
  if (files === null) return 'Listing files…';
  if (files.kind === 'failed') return `Files not listed: ${files.error}`;
  const searched = `Only ${files.files.length.toLocaleString('en-US')} of this worktree's files are searched`;
  if (shown === 0) return files.truncated ? `No file matches. ${searched}` : 'No file matches';
  return files.truncated ? searched : null;
}

export function commandDetail(command: ChatCommand): string {
  return [command.argumentHint, command.description].filter((part) => part !== '').join(' · ');
}
