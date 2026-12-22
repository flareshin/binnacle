import { execFile } from 'node:child_process';
import type { PullRequestResult } from '../shared/ipc.ts';
import { CONFIRM_BUTTON, hideSecrets } from './ownerConfirm.ts';
import { ownerWindowBlocks } from './ownerWindowPage.ts';
import { approvedHead, publishableBranch, type PushDeps, type PushTarget } from './pushWorktree.ts';
import type { SpawnEnv } from './spawnEnv.ts';
import { fullBaseRef } from './worktreeOps.ts';

export const PR_BUTTONS = ['Cancel', 'Open pull request'] as const;
export const GH_CANDIDATES = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh'] as const;
export const GH_ENV = { GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null' } as const;
export function findGh(exists: (file: string) => boolean): string | null {
  return GH_CANDIDATES.find((file) => exists(file)) ?? null;
}

const GH_TIMEOUT_MS = 60_000;
const GH_MAX_OUTPUT_BYTES = 1024 * 1024;
const PR_URL = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pull\/[0-9]+$/;
const MAX_TITLE_CHARS = 200;
const MAX_LISTED_COMMITS = 50;
export const GH_LOGIN_HINT = 'gh used its own saved login; run `gh auth status` in a terminal to see which account that is.';
const GH_NOTE = 'gh signs in with its own saved login, on the repository origin names. binnacle adds nothing to the title or body.';

export interface GhRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export type GhRunner = (file: string, args: readonly string[], cwd: string) => Promise<GhRun>;

export interface PullRequestDeps extends PushDeps {
  ghPath(): string | null;
  runGh: GhRunner;
  pushedThisRun(projectRoot: string, branch: string): string | null;
}

export interface PullRequestText {
  title: string;
  body: string;
}

export function pullRequestText(subjectsNewestFirst: readonly string[]): PullRequestText {
  const listed = subjectsNewestFirst.slice(0, MAX_LISTED_COMMITS).toReversed();
  const unlisted = subjectsNewestFirst.length - listed.length;
  const lines = listed.map((subject) => `- ${subject}`);
  if (unlisted > 0) lines.push(`(${unlisted} older commits not listed)`);
  return { title: (subjectsNewestFirst.at(-1) ?? '').slice(0, MAX_TITLE_CHARS), body: `${lines.join('\n')}\n` };
}

const REMOTE_URL = /^(?:https:\/\/(?:[^@/\s]+@)?|ssh:\/\/git@|git@)([A-Za-z0-9.-]+)[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

export function hostedRepoOf(remoteUrl: string): string | null {
  const match = REMOTE_URL.exec(remoteUrl.trim());
  return match ? `${match[1]}/${match[2]}/${match[3]}` : null;
}

export function ghPrCreateArgs(request: { repo: string; head: string; base: string; title: string; body: string }): string[] {
  return ['pr', 'create', '--repo', request.repo, '--head', request.head, '--base', request.base, '--title', request.title, '--body', request.body];
}

export async function openPullRequest(deps: PullRequestDeps, worktreeId: string): Promise<PullRequestResult> {
  const refuse = (error: string): PullRequestResult => {
    deps.log('pull_request.refused', { worktreeId, error });
    return { ok: false, error: `No pull request opened: ${error}` };
  };
  const publishable = await publishableBranch(deps, worktreeId);
  if (!publishable.ok) return refuse(publishable.error);
  const { target, branch, defaultBranch } = publishable.value;
  const before = await approvedHead(deps, target);
  if (!before.ok) return refuse(before.error);
  const { commit, chainId, repo } = before.value;
  const notPushed = await pushedAtCommit(deps, target, branch, commit);
  if (notPushed !== null) return refuse(notPushed);
  const commits = await deps.git('branchCommits', target.path, { base: fullBaseRef('remote', `origin/${defaultBranch}`), commit });
  if (!commits.ok) return refuse('the commits of this branch could not be listed');
  const subjects = commits.stdout.split('\0').filter((subject) => subject !== '');
  if (subjects.length === 0) return refuse(`this branch has no commit that origin/${defaultBranch} lacks`);
  const gh = deps.ghPath();
  if (gh === null) return refuse(`gh was not found in ${GH_CANDIDATES.join(' or ')}`);
  const pushUrl = await deps.git('originPushUrl', target.path);
  const hostedRepo = pushUrl.ok ? hostedRepoOf(pushUrl.stdout) : null;
  if (hostedRepo === null) return refuse("origin's URL does not name a host, owner and repository");
  const text = pullRequestText(subjects);

  const pressed = await deps.askOwner({
    type: 'warning',
    message: `Open a pull request for ${branch}?`,
    blocks: ownerWindowBlocks(
      { key: 'repo', value: repo },
      { key: 'opened on', value: hostedRepo },
      { key: 'from', value: branch },
      { key: 'into', value: defaultBranch },
      { key: 'commit', value: commit },
      { key: 'approved chain', value: chainId },
      { kind: 'value', label: 'title', text: text.title },
      { kind: 'value', label: 'body', text: text.body },
      GH_NOTE,
    ),
    buttons: [...PR_BUTTONS],
    defaultId: 0,
    cancelId: 0,
  });
  if (pressed !== CONFIRM_BUTTON) return refuse('cancelled');

  const after = await approvedHead(deps, target);
  if (!after.ok) return refuse(after.error);
  const stillPushed = after.value.commit === commit && after.value.chainId === chainId ? await pushedAtCommit(deps, target, branch, commit) : 'HEAD or the approved chain';
  if (stillPushed !== null) return refuse('HEAD, the approved chain or the branch on origin changed while the window was open');
  const run = await deps.runGh(gh, ghPrCreateArgs({ repo: hostedRepo, head: branch, base: defaultBranch, ...text }), target.path);
  if (run.exitCode !== 0) {
    const firstLine = hideSecrets(run.stderr.trim().split('\n')[0] ?? '') || `gh exited with ${String(run.exitCode)}`;
    deps.log('pull_request.failed', { worktreeId, branch, detail: firstLine });
    return { ok: false, error: `gh failed: ${firstLine.replace(/[.:]$/, '')}. ${GH_LOGIN_HINT}` };
  }
  const url = run.stdout.trim().split('\n').at(-1) ?? '';
  if (!PR_URL.test(url)) return { ok: false, error: 'gh exited 0 but printed no pull request URL; check the repo on GitHub' };
  deps.log('pull_request.opened', { worktreeId, repo, branch, base: defaultBranch, commit, chainId, url });
  return { ok: true, url };
}

async function pushedAtCommit(deps: Pick<PullRequestDeps, 'git' | 'pushedThisRun'>, target: PushTarget, branch: string, commit: string): Promise<string | null> {
  const tip = await deps.git('originBranchTip', target.path, { publishedBranch: branch });
  const onOrigin = tip.ok ? tip.stdout.trim() : deps.pushedThisRun(target.projectRoot, branch);
  if (onOrigin === null) return `${branch} is not on origin yet; push it first`;
  return onOrigin === commit ? null : `origin has another commit for ${branch}; push the approved commit first`;
}

export function execGh(env: SpawnEnv): GhRunner {
  return (file, args, cwd) =>
    new Promise((resolve) => {
      execFile(file, [...args], { cwd, env: { ...env, ...GH_ENV }, timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : null;
        resolve({ exitCode: code, stdout: String(stdout), stderr: error !== null && String(stderr).trim() === '' ? error.message : String(stderr) });
      });
    });
}
