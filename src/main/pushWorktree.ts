import type { PushWorktreeResult } from '../shared/ipc.ts';
import { isPublishableBranchName, UNPUBLISHABLE_BRANCH_TEXT } from '../shared/refName.ts';
import { singleLine } from '../shared/singleLine.ts';
import { FOLDER_GONE_TEXT } from '../shared/worktreeFolder.ts';
import { readKeelCheck, type KeelRunner } from './gateCheck.ts';
import { CONFIG_NO_MATCH_EXIT, repoScopedKeys, type GitResult, type GitRunner } from './git.ts';
import { keelCheckArgs, keelShowArgs } from './keelArgs.ts';
import { readKeelShow } from './keelShow.ts';
import type { Logger } from './log.ts';
import { CONFIRM_BUTTON, hideSecrets, type AskOwner } from './ownerConfirm.ts';
import { ownerWindowBlocks } from './ownerWindowPage.ts';
import { plainTerminalText } from './shellOutput.ts';
import type { SpawnEnv } from './spawnEnv.ts';
import { ORIGIN_PREFIX, originDefaultRef } from './worktreeOps.ts';

export const PUSH_BUTTONS = ['Cancel', 'Push'] as const;
const HOOK_NOTE = "The repo's pre-push hook, if it has one, runs as it does in Terminal. Nothing is forced: origin refuses a push that is not a fast-forward.";

export interface PushTarget {
  path: string;
  projectRoot: string;
  branch: string | null;
  folderGone: boolean;
  unlisted: boolean;
}

export interface PushDeps {
  locate(worktreeId: string): PushTarget | null;
  git: GitRunner;
  runKeel: KeelRunner;
  keelPath: string | null;
  env: SpawnEnv;
  askOwner: AskOwner;
  log: Logger;
}


export interface ApprovedHead {
  commit: string;
  chainId: string;
  repo: string;
}

export type Read<T> = { ok: true; value: T } | { ok: false; error: string };

export async function pushWorktree(deps: PushDeps, worktreeId: string): Promise<PushWorktreeResult> {
  const refuse = (error: string): PushWorktreeResult => {
    deps.log('push.refused', { worktreeId, error });
    return { ok: false, error: `Not pushed: ${error}` };
  };
  const publishable = await publishableBranch(deps, worktreeId);
  if (!publishable.ok) return refuse(publishable.error);
  const { target, branch } = publishable.value;

  const before = await approvedHead(deps, target);
  if (!before.ok) return refuse(before.error);
  const route = await pushRoute(deps.git, target.path);
  if (!route.ok) return refuse(route.error);
  const shownUrl = hideSecrets(route.value);
  const { commit, chainId, repo } = before.value;
  deps.log('push.asked', { worktreeId, repo, branch, commit, chainId, pushUrl: shownUrl });
  const pressed = await deps.askOwner({
    type: 'warning',
    message: `Push ${branch} to origin?`,
    blocks: ownerWindowBlocks({ key: 'repo', value: repo }, { key: 'branch', value: branch }, { key: 'commit', value: commit }, { key: 'push URL', value: shownUrl }, { key: 'approved chain', value: chainId }, HOOK_NOTE),
    buttons: [...PUSH_BUTTONS],
    defaultId: 0,
    cancelId: 0,
  });
  if (pressed !== CONFIRM_BUTTON) return refuse('cancelled');

  const after = await approvedHead(deps, target);
  if (!after.ok) return refuse(after.error);
  if (after.value.commit !== commit || after.value.chainId !== chainId) return refuse('HEAD moved or the approved chain changed while the window was open');
  const routeAfter = await pushRoute(deps.git, target.path);
  if (!routeAfter.ok) return refuse(routeAfter.error);
  if (routeAfter.value !== route.value) return refuse("origin's push URL changed while the window was open");
  const pushed = await deps.git('pushCommit', target.path, { commit, publishedBranch: branch });
  if (!pushed.ok) {
    const detail = pushFailureText(pushed, branch);
    deps.log('push.failed', { worktreeId, branch, commit, detail });
    return { ok: false, error: `Push failed: ${detail}` };
  }
  deps.log('push.done', { worktreeId, repo, branch, commit, chainId });
  return { ok: true, branch, commit };
}

const GENERIC_PUSH_ERROR = 'error: failed to push some refs to ';
const GIT_ERROR_LINE = /^(?:error|fatal): /;
const REMOTE_LINE_PREFIX = 'remote:';
const PORCELAIN_REFUSAL = /^!\t[^\t]+\t(.+)$/m;
const ORIGIN_IS_AHEAD = /\((?:fetch first|non-fast-forward)\)$/;
const PORCELAIN_FRAME = /^(?:To .*|Done)$/;
const HOOK_LINES_SHOWN = 3;
const HOOK_LINE_SHOWN_CHARS = 200;
const HOOK_LINE_READ_CHARS = 2000;

function pushFailureText(result: Extract<GitResult, { ok: false }>, branch: string): string {
  if (result.stoppedAfterMs !== undefined) return `stopped after ${result.stoppedAfterMs / 1000} s; the pre-push hook or the network took too long`;
  const stdout = result.stdoutSoFar ?? '';
  const firstError = hideSecrets(firstErrorLine(result.stderr));
  const refusal = PORCELAIN_REFUSAL.exec(stdout)?.[1];
  if (refusal !== undefined) {
    const originIsAhead = ORIGIN_IS_AHEAD.exec(refusal);
    if (originIsAhead !== null) return `origin's ${branch} has commits this worktree does not have ${originIsAhead[0]}`;
    const originSays = hideSecrets(firstErrorLine(result.stderr, (line) => line.startsWith(REMOTE_LINE_PREFIX)));
    return `origin answered ${hideSecrets(refusal)}${originSays === '' ? '' : `: ${originSays}`}`;
  }
  const hookLines = mayBeHookOutput(result.stderr, firstError) ? [...lastHookLines(result.stderr), ...lastHookLines(stdout)] : [];
  if (hookLines.length > 0) return `the pre-push hook printed: ${hookLines.join(' / ')}`;
  return firstError || `git exited with ${String(result.code)}`;
}

function mayBeHookOutput(stderr: string, firstError: string): boolean {
  if (firstError === '' || firstError.startsWith(GENERIC_PUSH_ERROR)) return true;
  return !GIT_ERROR_LINE.test(firstError) && stderr.split('\n').some((line) => line.startsWith(GENERIC_PUSH_ERROR));
}

function firstErrorLine(stderr: string, isWanted: (line: string) => boolean = () => true): string {
  const lines = stderr.split('\n').map((line) => line.trim());
  return lines.find((line) => line !== '' && line !== REMOTE_LINE_PREFIX && isWanted(line)) ?? '';
}

function lastHookLines(printed: string): string[] {
  return plainTerminalText(printed)
    .split('\n')
    .filter((line) => line.trim() !== '' && !PORCELAIN_FRAME.test(line) && !line.startsWith(GENERIC_PUSH_ERROR))
    .slice(-HOOK_LINES_SHOWN)
    .map((line) => singleLine(hideSecrets(line.slice(0, HOOK_LINE_READ_CHARS)), HOOK_LINE_SHOWN_CHARS));
}

async function pushRoute(git: GitRunner, worktreePath: string): Promise<Read<string>> {
  const repoKeys = await git('pushConfigKeys', worktreePath);
  if (!repoKeys.ok && repoKeys.code !== CONFIG_NO_MATCH_EXIT) return { ok: false, error: 'the git config could not be listed' };
  const named = repoScopedKeys(repoKeys.ok ? repoKeys.stdout : '');
  if (named.length > 0) return { ok: false, error: `this repo's own git config sets ${named[0]}, which names a credential helper or proxy a push would use; push from Terminal after checking it` };
  const pushUrls = await git('originPushUrl', worktreePath);
  const urls = pushUrls.ok ? pushUrls.stdout.split('\n').filter((url) => url !== '') : [];
  if (urls.length === 0) return { ok: false, error: 'origin has no push URL' };
  if (urls.length > 1) return { ok: false, error: 'origin has more than one push URL, and binnacle pushes to one place only' };
  return { ok: true, value: urls[0]! };
}

export interface PublishableBranch {
  target: PushTarget;
  branch: string;
  defaultBranch: string;
}

export async function publishableBranch(deps: Pick<PushDeps, 'locate' | 'git'>, worktreeId: string): Promise<Read<PublishableBranch>> {
  const target = deps.locate(worktreeId);
  if (target === null) return { ok: false, error: 'Unknown worktree' };
  if (target.folderGone) return { ok: false, error: FOLDER_GONE_TEXT };
  if (target.unlisted) return { ok: false, error: 'git no longer lists this worktree' };
  const branch = target.branch;
  if (branch === null) return { ok: false, error: 'this worktree has no branch checked out' };
  if (!isPublishableBranchName(branch)) return { ok: false, error: UNPUBLISHABLE_BRANCH_TEXT };
  const defaultRef = await originDefaultRef(deps.git, target.projectRoot);
  if (defaultRef === null) return { ok: false, error: "origin's default branch could not be read, so binnacle cannot tell this branch from it" };
  const defaultBranch = defaultRef.slice(ORIGIN_PREFIX.length);
  if (branch === defaultBranch) return { ok: false, error: `${branch} is origin's default branch; publishing it is a merge, which binnacle does not do` };
  return { ok: true, value: { target, branch, defaultBranch } };
}

export async function approvedHead(deps: Pick<PushDeps, 'git' | 'runKeel' | 'keelPath' | 'env'>, target: PushTarget): Promise<Read<ApprovedHead>> {
  const keelPath = deps.keelPath;
  if (keelPath === null) return { ok: false, error: 'keel not found' };
  const before = await headCommit(deps.git, target.path);
  if (before === null) return { ok: false, error: 'HEAD could not be read' };
  const check = readKeelCheck(await deps.runKeel(keelPath, keelCheckArgs(target.path), deps.env));
  if (check.kind === 'unknown') return { ok: false, error: `keel check could not be read (${check.detail})` };
  if (!check.gated) return { ok: false, error: 'this repo is not gated by keel, and binnacle publishes only a worktree whose keel chain is approved' };
  if (!check.ok) return { ok: false, error: `keel says this push is not ready: ${check.reasons.map((reason) => reason.text).join('; ') || 'no reason given'}` };
  const chainId = check.rootRunId;
  if (chainId === null) return { ok: false, error: 'keel check names no review chain for this worktree' };
  const show = readKeelShow(await deps.runKeel(keelPath, keelShowArgs(target.projectRoot, chainId), deps.env), chainId).reading;
  if (show.kind === 'unknown') return { ok: false, error: `keel show could not be read (${show.detail})` };
  if (show.chain === null || !show.chain.approved) return { ok: false, error: `review chain ${chainId} is not approved; approve it from the queue under the sidebar first` };
  if ((await headCommit(deps.git, target.path)) !== before) return { ok: false, error: 'HEAD moved while keel was reading' };
  const checkedOut = await deps.git('checkedOutBranch', target.path);
  const nowOn = checkedOut.ok ? checkedOut.stdout.trim() : '';
  if (nowOn !== target.branch) return { ok: false, error: `this worktree has ${nowOn || 'no branch'} checked out now, not ${String(target.branch)}; try again once the sidebar shows that branch` };
  return { ok: true, value: { commit: before, chainId, repo: show.repo } };
}

async function headCommit(git: GitRunner, worktreePath: string): Promise<string | null> {
  const head = await git('headCommit', worktreePath);
  return head.ok ? head.stdout.trim() : null;
}
