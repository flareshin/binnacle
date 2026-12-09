import type { WorktreeView } from './ipc.ts';
import { shownText, withUnseenEscaped } from './shownText.ts';
import { STATUS_MARK_PATTERN, withStatusMarksEscaped } from './statusMarks.ts';

export function shownWorktreeName(worktree: Pick<WorktreeView, 'branch' | 'head'>): string {
  return withStatusMarksEscaped(withUnseenEscaped(worktreeName(worktree)));
}

export function worktreeName(worktree: Pick<WorktreeView, 'branch' | 'head'>): string {
  if (worktree.branch) return worktree.branch;
  return worktree.head ? `detached ${worktree.head.slice(0, 8)}` : 'detached';
}

export const RAIL_NAME_CELLS = 6;
const RAIL_NAME_END_CELLS = 2;
const FIRST_WIDE_CODE_POINT = 0x2e80;
const TYPED_MARK_IN_RAIL = '?';
const NAME_SEPARATORS = '/-_.';
const CHARACTERS = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

type NamedWorktree = Pick<WorktreeView, 'branch' | 'head'>;

export function worktreeRailName(worktree: NamedWorktree): string {
  return railCut(lastSegment(worktreeName(worktree)));
}

export function worktreeRailNames(worktrees: readonly NamedWorktree[]): string[] {
  const names = worktrees.map(worktreeName);
  const shown = worktrees.map(worktreeRailName);
  const byDifference = shown.map((railName, index) => {
    const readingTheSame = names.filter((_, other) => shown[other] === railName);
    const differing = differingPart(names[index]!, readingTheSame);
    return differing === '' ? railName : railCut(differing);
  });
  return byDifference.map((railName, index) => {
    const takenByAnotherName = byDifference.some((other, otherIndex) => other === railName && names[otherIndex] !== names[index]);
    return takenByAnotherName ? railCut(names[index]!) : railName;
  });
}

function differingPart(name: string, group: readonly string[]): string {
  if (group.length < 2) return '';
  const points = group.map((other) => [...other]);
  const own = [...name];
  const sharedAtStart = sharedLength(points);
  const sharedAtEnd = sharedLength(points.map((other) => other.toReversed()));
  const from = own.slice(0, sharedAtStart).findLastIndex(isSeparator) + 1;
  const endStart = own.length - sharedAtEnd;
  const separatorInEnd = own.slice(endStart).findIndex(isSeparator);
  const until = separatorInEnd === -1 ? own.length : endStart + separatorInEnd;
  return own.slice(from, Math.max(from, until)).join('');
}

function sharedLength(names: readonly (readonly string[])[]): number {
  const first = names[0]!;
  let length = 0;
  while (length < first.length && names.every((name) => name[length] === first[length])) length += 1;
  return length;
}

function isSeparator(character: string): boolean {
  return NAME_SEPARATORS.includes(character);
}

function lastSegment(name: string): string {
  const segment = name.slice(name.lastIndexOf('/') + 1);
  return segment === '' ? name : segment;
}

function railCut(text: string): string {
  const characters = Array.from(CHARACTERS.segment(railText(text)), (part) => part.segment);
  if (cellsOf(characters) <= RAIL_NAME_CELLS) return characters.join('');
  const start = fitting(characters, RAIL_NAME_END_CELLS);
  const end = fitting(characters.toReversed(), RAIL_NAME_END_CELLS).toReversed();
  return `${start.join('')}…${end.join('')}`;
}

function railText(text: string): string {
  const unseenMarked = shownText(text).map((part) => (part.kind === 'text' ? part.text : TYPED_MARK_IN_RAIL));
  return unseenMarked.join('').replace(STATUS_MARK_PATTERN, TYPED_MARK_IN_RAIL);
}

function fitting(characters: readonly string[], cells: number): string[] {
  const kept: string[] = [];
  for (const character of characters) {
    if (cellsOf(kept) + cellsOf([character]) > cells) break;
    kept.push(character);
  }
  return kept;
}

function cellsOf(characters: readonly string[]): number {
  return characters.reduce((cells, character) => cells + (character.codePointAt(0)! >= FIRST_WIDE_CODE_POINT ? 2 : 1), 0);
}
