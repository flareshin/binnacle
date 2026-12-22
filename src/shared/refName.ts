import { hasUnseenNameChars } from './singleLine.ts';

const REF_CHARACTERS = /^[A-Za-z0-9._\/-]+$/;
const BASE_REF_CHARACTERS = /^[\p{L}\p{M}\p{N}._\/-]+$/u;
const PUBLISHED_BRANCH_CHARACTERS = /^[\p{L}\p{M}\p{N}._\/#@+-]+$/u;
const MAX_REF_LENGTH = 200;

export const BRANCH_NAME_RULE = `Use letters, digits, ".", "_", "-" and "/", with no spaces, ${MAX_REF_LENGTH} characters at most. No part between slashes may be empty or start with "." or "-". The name cannot end with "." or ".lock", contain ".." or start with "refs/".`;

export const BASE_SOURCE_PREFIXES = { remote: 'refs/remotes/', local: 'refs/heads/' } as const;
export type BaseSource = keyof typeof BASE_SOURCE_PREFIXES;

export function longestBaseName(source: BaseSource): number {
  return MAX_REF_LENGTH - BASE_SOURCE_PREFIXES[source].length;
}

export function notListedBasesText(count: number, source: BaseSource): string {
  const subject = count === 1 ? '1 branch is' : `${count} branches are`;
  return `${subject} not listed: binnacle starts a worktree only from ${startableBaseRule(source)}.`;
}

export function unusableDiffBaseText(name: string, source: BaseSource): string {
  return `${name} is the base branch, and binnacle diffs only against ${startableBaseRule(source)}.`;
}

export const UNPUBLISHABLE_BRANCH_TEXT = `binnacle publishes only a branch whose name is made of letters, digits, ".", "_", "-", "/", "#", "@" and "+", with no part between slashes starting with "." or "-", ${MAX_REF_LENGTH} characters at most; push this one from Terminal`;

function startableBaseRule(source: BaseSource): string {
  return `a name made of letters, digits, ".", "_", "-" and "/", with no part between slashes starting with "." or "-", ${longestBaseName(source)} characters at most`;
}

export function isBranchName(value: string): boolean {
  return isRefName(value) && !value.startsWith('refs/');
}

export function isPublishableBranchName(value: string): boolean {
  return hasRefStructure(value) && PUBLISHED_BRANCH_CHARACTERS.test(value) && !hasUnseenNameChars(value) && !value.startsWith('refs/');
}

export function isRefName(value: string): boolean {
  return hasRefStructure(value) && REF_CHARACTERS.test(value);
}

export function isBaseRefName(value: string): boolean {
  return hasRefStructure(value) && BASE_REF_CHARACTERS.test(value);
}

function hasRefStructure(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_REF_LENGTH &&
    !value.startsWith('-') &&
    !value.startsWith('/') &&
    !value.endsWith('/') &&
    !value.endsWith('.') &&
    !value.endsWith('.lock') &&
    !value.includes('..') &&
    !value.includes('//') &&
    !value.split('/').some((part) => part.startsWith('.') || part.startsWith('-'))
  );
}
