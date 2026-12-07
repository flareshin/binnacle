import type { KeelUpdateResult } from '../shared/keelSetup.ts';
import type { GitResult, GitRunner } from './git.ts';

export const KEEL_UPDATE_RECHECK_MS = 6 * 60 * 60 * 1000;

const LS_REMOTE_NO_MATCH_EXIT = 2;
const REV_PARSE_ABSENT_EXIT = 1;
const NOT_AN_ANCESTOR_EXIT = 1;
const LS_REMOTE_HEAD_LINE = /^([0-9a-f]{40}|[0-9a-f]{64})\tHEAD$/;

export async function checkKeelUpdate(git: GitRunner, checkout: string): Promise<KeelUpdateResult> {
  const local = await git('headCommit', checkout);
  if (!local.ok) return { kind: 'unknown', detail: `no commit read in ${checkout}: ${failureLine(local)}` };
  const head = local.stdout.trim();

  const remote = await git('originHeadCommit', checkout);
  if (!remote.ok && remote.code === LS_REMOTE_NO_MATCH_EXIT) return { kind: 'unknown', detail: 'origin reported no HEAD commit' };
  if (!remote.ok) return { kind: 'unknown', detail: `origin not reached: ${failureLine(remote)}` };
  const latest = LS_REMOTE_HEAD_LINE.exec(remote.stdout.split('\n')[0] ?? '')?.[1];
  if (latest === undefined) return { kind: 'unknown', detail: 'origin reported no HEAD commit' };
  if (latest === head) return { kind: 'current', head };

  const present = await git('commitPresent', checkout, { commit: latest });
  if (!present.ok && present.code === REV_PARSE_ABSENT_EXIT) return { kind: 'available', head, latest };
  if (!present.ok) return { kind: 'unknown', detail: `origin's commit not looked up: ${failureLine(present)}` };

  const contained = await git('headContains', checkout, { commit: latest });
  if (contained.ok) return { kind: 'current', head };
  if (contained.code === NOT_AN_ANCESTOR_EXIT) return { kind: 'available', head, latest };
  return { kind: 'unknown', detail: `origin's commit not compared: ${failureLine(contained)}` };
}

function failureLine(result: Extract<GitResult, { ok: false }>): string {
  const lines = result.stderr.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  return lines.find((line) => line.startsWith('fatal:')) ?? lines[0] ?? `git exit ${String(result.code)}`;
}
