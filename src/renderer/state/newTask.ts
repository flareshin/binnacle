import type { BinnacleApi, CreateSessionResult, SessionKind, SessionView } from '../../shared/ipc.ts';
import { isBranchName } from '../../shared/refName.ts';
import { newSessionRefusal, pendingConfirmationNote, type PendingConfirmations } from './viewModel.ts';

export const FIRST_MESSAGE_LABEL = 'First message for claude (optional)';
export const FIRST_MESSAGE_NOTE = 'Opens a chat in the new worktree and sends this. Leave empty for a worktree only. Command-Return creates it.';

const MAX_SUGGESTED_WORDS = 6;
const MAX_SUGGESTED_CHARS = 40;

export function taskBranchName(message: string): string {
  const words = message.normalize('NFC').toLowerCase().match(/[a-z0-9]+|[가-힣]+/g) ?? [];
  let name = '';
  for (const token of words.slice(0, MAX_SUGGESTED_WORDS)) {
    const word = token.slice(0, MAX_SUGGESTED_CHARS).replace(/[가-힣]/g, romanizeSyllable).slice(0, MAX_SUGGESTED_CHARS);
    const longer = name === '' ? word : `${name}-${word}`;
    if (longer.length > MAX_SUGGESTED_CHARS) break;
    name = longer;
  }
  return /[a-z]/.test(name) ? name : '';
}

const INITIALS = 'g kk n d tt r m b pp s ss - j jj ch k t p h'.split(' ');
const VOWELS = 'a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i'.split(' ');
const FINALS = '- k k k n n n t l k m p l l p l m p p t t ng t t k t p t'.split(' ');

function romanizeSyllable(syllable: string): string {
  const index = syllable.charCodeAt(0) - '가'.charCodeAt(0);
  const syllableStem = Math.floor(index / FINALS.length);
  const initial = INITIALS[Math.floor(syllableStem / VOWELS.length)];
  const vowel = VOWELS[syllableStem % VOWELS.length];
  const final = FINALS[index % FINALS.length];
  return [initial, vowel, final].filter((part) => part !== '-').join('');
}

export function newWorktreeBlocked(branchName: string, base: string, chatRefusal: string | null): boolean {
  return !isBranchName(branchName) || base === '' || chatRefusal !== null;
}

export function newWorktreeBranchName(message: string, openedAt: Date, taken: ReadonlySet<string>): string {
  const fromMessage = taskBranchName(message);
  return freeBranchName(fromMessage === '' ? datedBranchName(openedAt) : fromMessage, taken);
}

export function datedBranchName(openedAt: Date): string {
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  return `task-${twoDigits(openedAt.getMonth() + 1)}${twoDigits(openedAt.getDate())}-${twoDigits(openedAt.getHours())}${twoDigits(openedAt.getMinutes())}`;
}

export function freeBranchName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  let suffix = 2;
  while (taken.has(`${name}-${suffix}`)) suffix += 1;
  return `${name}-${suffix}`;
}

export function takenBranchNames(worktreeBranches: readonly (string | null)[], bases: readonly string[]): Set<string> {
  const taken = new Set<string>();
  for (const branch of worktreeBranches) if (branch !== null) taken.add(branch);
  for (const base of bases) {
    taken.add(base);
    taken.add(base.slice(base.indexOf('/') + 1));
  }
  return taken;
}

export function firstMessageRefusal(message: string, runningSessions: number, sessionCap: number, pending: PendingConfirmations): string | null {
  if (message.trim() === '') return null;
  return newSessionRefusal(runningSessions, sessionCap, false) ?? pendingConfirmationNote(pending);
}

export function worktreeNotListedError(message: string): string {
  return `The new worktree is not listed yet, so no chat was opened. Your message was: ${message.trim()}`;
}

export interface FirstChat {
  session: SessionView | null;
  draft: string | null;
  error: string | null;
}

export async function startFirstChat(api: Pick<BinnacleApi, 'createChat' | 'chatSend'>, worktreeId: string, message: string): Promise<FirstChat> {
  const text = message.trim();
  const created = await api.createChat(worktreeId);
  if (!created.ok) return { session: null, draft: null, error: `Chat not opened: ${created.error}. Your message was: ${text}` };
  const sent = created.session.state.phase !== 'refused' && (await api.chatSend(created.session.id, text, []).catch(() => false));
  return { session: created.session, draft: sent ? null : text, error: null };
}

export function startSessionOfKind(api: Pick<BinnacleApi, 'createChat' | 'createCodexChat' | 'createSession'>, worktreeId: string, kind: SessionKind, size: { cols: number; rows: number }): Promise<CreateSessionResult> {
  if (kind === 'chat') return api.createChat(worktreeId);
  if (kind === 'codex') return api.createCodexChat(worktreeId);
  return api.createSession(worktreeId, size.cols, size.rows, kind);
}
