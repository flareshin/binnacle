import { PERMISSION_INPUT_PREVIEW_CHARS } from '../../shared/chat.ts';
import type { CreateSessionResult, TranscriptSessionKind } from '../../shared/ipc.ts';
import { shownText } from '../../shared/shownText.ts';
import { refusalText } from '../../shared/startRefusal.ts';
import type { ReadTarget } from './sessionReport.ts';

export const STARTABLE_KINDS = ['claude', 'codex'] as const;
export type StartableKind = (typeof STARTABLE_KINDS)[number];
export const MAX_SENT_MESSAGE_CHARS = 4000;

export const SLASH_MESSAGE_REFUSED = 'Not sent: a message that starts with /, also after spaces or line breaks, is refused for every tab, because a claude chat would run it as a command. Start the message with something else.';
export const SEND_NOT_ALLOWED = 'The owner did not allow this message in binnacle, so nothing was sent.';
export const START_NOT_ALLOWED = 'The owner did not allow this in binnacle, so no tab was started.';

export interface SendTarget {
  id: string;
  label: string;
  kind: TranscriptSessionKind;
}

export type StartOutcome = { ok: true; label: string } | { ok: false; error: string };
export type SendOutcome = { ok: true } | { ok: false; error: string };

export interface SessionCoordination {
  start(kind: StartableKind): Promise<StartOutcome>;
  target(tab: string): ReadTarget<SendTarget>;
  send(target: SendTarget, message: string): SendOutcome;
}

export interface OwnerConfirmation {
  takeApproval(tool: string, input: Record<string, unknown>): boolean;
  ask(tool: string, input: Record<string, unknown>, detail: string): Promise<boolean>;
}

export interface CoordinationAccess {
  sessions: SessionCoordination;
  owner: OwnerConfirmation;
}

export interface TargetNow {
  worktreeId: string;
  label: string;
  running: boolean;
  answering: boolean;
}

const SENT_FIRST_LINE = /^\[Sent by the tab "([^"\n]+)", a claude chat in this worktree, through binnacle with the owner's approval\. It is not typed by the owner\.\]\n\n/;

export function senderOfSentText(text: string): string | null {
  return SENT_FIRST_LINE.exec(text)?.[1] ?? null;
}

export function unseenCharRefusal(input: { tab: string; message: string }): string | null {
  const withoutLineBreaks = `${input.tab}${input.message}`.replaceAll('\n', '');
  const unseen = shownText(withoutLineBreaks).find((part) => part.kind === 'unseen');
  if (unseen === undefined) return null;
  return `Not sent: the input holds a character the owner's card would not show as itself (${unseen.codePoint}). Send it without such characters; line breaks are allowed.`;
}

export function sentMessageText(sender: string, message: string): string {
  return `[Sent by the tab "${sender}", a claude chat in this worktree, through binnacle with the owner's approval. It is not typed by the owner.]\n\n${message}`;
}

export function sentResultText({ kind, label }: SendTarget): string {
  if (kind === 'codex') return `Sent the message to "${label}".`;
  return `Handed the message to "${label}". If that chat is still answering, the message waits in its queue, and it may never be sent if the owner withdraws it, that turn is stopped or that chat ends.`;
}

export function startsWithSlash(message: string): boolean {
  return message.trimStart().startsWith('/');
}

export function cardCutRefusal(input: Record<string, unknown>): string | null {
  const length = JSON.stringify(input, null, 2).length;
  if (length <= PERMISSION_INPUT_PREVIEW_CHARS) return null;
  return `Not sent: binnacle's card shows at most ${PERMISSION_INPUT_PREVIEW_CHARS.toLocaleString('en-US')} characters of a call's input, and this input has ${length.toLocaleString('en-US')} as JSON, so the owner could not see it whole. Send a shorter message.`;
}

export function codexAnsweringRefusal(tab: string): string {
  return `Not sent: Codex is still answering in "${tab}". Send again after its turn has ended.`;
}

export function unreachableTarget(target: SendTarget, now: TargetNow | null, worktreeId: string): string | null {
  if (now === null) return `Not sent: "${target.label}" was closed.`;
  if (now.worktreeId !== worktreeId) return `Not sent: "${target.label}" is no longer in this worktree.`;
  if (now.label !== target.label) return `Not sent: the tab "${target.label}" is now named "${now.label}".`;
  if (!now.running) return `Not sent: "${target.label}" is not running.`;
  if (now.answering) return codexAnsweringRefusal(target.label);
  return null;
}

export function startOutcome(result: CreateSessionResult): StartOutcome {
  if (!result.ok) return { ok: false, error: result.error };
  const { label, state } = result.session;
  if (state.phase === 'refused') {
    const { title, detail } = refusalText(state.refusal);
    return { ok: false, error: `binnacle refused to start the tab "${label}"; the owner sees why in that tab. ${title} (${detail})` };
  }
  if (state.phase === 'error') return { ok: false, error: `The tab "${label}" failed to start: ${state.message}` };
  return { ok: true, label };
}
