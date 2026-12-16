import { isTranscriptKind, type SessionView } from '../../shared/ipc.ts';
import { isLiveSession } from './viewModel.ts';

export const DIFF_NOTE_MAX_LINES = 60;
export const ADD_TO_CHAT_LABEL = 'Add to chat';
export const NO_CHAT_FOR_NOTE_TIP = 'Open a chat in this worktree first.';
export const NO_LINES_SELECTED_TIP = 'Select lines in the diff first.';
const ADD_TO_CHAT_TIP = 'Put the selected diff lines in the chat box as a note. Nothing is sent until you press Send.';
const DIFF_LINES_SELECTOR = '.diff-lines[data-path]';
const DIFF_LINE_SELECTOR = '.diff-line';
export const OTHER_FILES_LEFT_OUT = '(the selection ran into other files; only this file is quoted)';

export interface DraftNote {
  sessionId: string;
  text: string;
  sequence: number;
}

export interface NotedLine {
  oldNumber: number | null;
  newNumber: number | null;
  text: string;
}

interface DrawnLine {
  dataset: { old?: string; new?: string };
  textContent: string | null;
}

export function notedLines(drawn: readonly DrawnLine[]): NotedLine[] {
  return drawn.map((line) => ({ oldNumber: shownNumber(line.dataset.old), newNumber: shownNumber(line.dataset.new), text: line.textContent ?? '' }));
}

function shownNumber(value: string | undefined): number | null {
  return value === undefined || value === '' ? null : Number(value);
}

export function diffNote(path: string, lines: readonly NotedLine[]): string | null {
  if (lines.length === 0) return null;
  const quoted = lines.slice(0, DIFF_NOTE_MAX_LINES);
  const leftOut = lines.length - quoted.length;
  const where = [lineRangeText(quoted), leftOut > 0 ? ` (${leftOut} more selected lines left out)` : ''].join('');
  const fence = fenceFor(quoted);
  return `In \`${path}\`${where}:\n${fence}diff\n${quoted.map((line) => line.text).join('\n')}\n${fence}\n`;
}

function lineRangeText(lines: readonly NotedLine[]): string {
  const fresh = lines.flatMap((line) => (line.newNumber === null ? [] : [line.newNumber]));
  if (fresh.length > 0) return `, ${rangeText('line', fresh)}`;
  const old = lines.flatMap((line) => (line.oldNumber === null ? [] : [line.oldNumber]));
  return old.length > 0 ? `, old ${rangeText('line', old)}` : '';
}

function rangeText(word: string, numbers: readonly number[]): string {
  const first = Math.min(...numbers);
  const last = Math.max(...numbers);
  return first === last ? `${word} ${first}` : `${word}s ${first}-${last}`;
}

function fenceFor(lines: readonly NotedLine[]): string {
  const longestRun = Math.max(0, ...lines.flatMap((line) => [...line.text.matchAll(/`+/g)].map((run) => run[0].length)));
  return '`'.repeat(Math.max(3, longestRun + 1));
}

export function draftWithNote(draft: string, note: string): string {
  const typed = draft.trimEnd();
  return typed === '' ? note : `${typed}\n\n${note}`;
}

export function chatForDiffNote(sessions: readonly SessionView[], worktreeId: string | null, activeSessionId: string | null): string | null {
  if (worktreeId === null) return null;
  const liveChats = sessions.filter((session) => isTranscriptKind(session.kind) && session.worktreeId === worktreeId && isLiveSession(session.state));
  return (liveChats.find((session) => session.id === activeSessionId) ?? liveChats.at(-1))?.id ?? null;
}

export function addToChatTip(hasChat: boolean, hasSelectedLines: boolean): string {
  if (!hasChat) return NO_CHAT_FOR_NOTE_TIP;
  return hasSelectedLines ? ADD_TO_CHAT_TIP : NO_LINES_SELECTED_TIP;
}

export function selectedDiffNote(selection: Selection | null, drawer: HTMLElement | null): string | null {
  const range = rangeInside(selection, drawer);
  if (range === null || drawer === null) return null;
  const files = selectedFiles(range, drawer);
  const file = files[0];
  if (file === undefined) return null;
  const selected = [...file.querySelectorAll<HTMLElement>(DIFF_LINE_SELECTOR)].filter((line) => range.intersectsNode(line));
  if (selected.length === 0) return null;
  const note = diffNote(file.dataset.path ?? '', notedLines(selected));
  return files.length > 1 ? `${note}${OTHER_FILES_LEFT_OUT}\n` : note;
}

export function hasSelectedDiffLines(selection: Selection | null, drawer: HTMLElement | null): boolean {
  const range = rangeInside(selection, drawer);
  return range !== null && drawer !== null && selectedFiles(range, drawer).length > 0;
}

function rangeInside(selection: Selection | null, drawer: HTMLElement | null): Range | null {
  if (selection === null || drawer === null || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  return drawer.contains(range.commonAncestorContainer) ? range : null;
}

function selectedFiles(range: Range, drawer: HTMLElement): HTMLElement[] {
  return [...drawer.querySelectorAll<HTMLElement>(DIFF_LINES_SELECTOR)].filter((file) => range.intersectsNode(file));
}
