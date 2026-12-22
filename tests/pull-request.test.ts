import assert from 'node:assert/strict';
import test from 'node:test';
import { gitArgv, type GitCommandName, type GitParams, type GitResult } from '../src/main/git.ts';
import type { KeelRun } from '../src/main/gateCheck.ts';
import { execGh, findGh, ghPrCreateArgs, hostedRepoOf, GH_CANDIDATES, GH_ENV, PR_BUTTONS, openPullRequest, pullRequestText, type PullRequestDeps } from '../src/main/pullRequest.ts';
import type { PushTarget } from '../src/main/pushWorktree.ts';
import { ownerWindowText } from '../src/main/ownerWindowPage.ts';

const HEAD = 'a'.repeat(40);
const CHAIN = 'rv-20261209T000000Z-abc123';
const TARGET: PushTarget = { path: '/repos/web-app-feat', projectRoot: '/repos/web-app', branch: 'feat/login', folderGone: false, unlisted: false };
const FAKE_TOKEN = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_');
const PR_URL = 'https://github.com/owner/web-app/pull/12';

interface World {
  head: string;
  chain: string;
  approved: boolean;
  remoteTip: string | null;
  pushedThisRun: string | null;
  subjects: string[];
  pushUrl: string;
  gh: { exitCode: number | null; stdout: string; stderr: string };
  ghPath: string | null;
  answer: number;
  afterAsk: () => void;
}

function world(overrides: Partial<World> = {}) {
  const state: World = { chain: CHAIN, pushUrl: 'git@github.com:owner/web-app.git', head: HEAD, approved: true, remoteTip: HEAD, pushedThisRun: null, subjects: ['Add the limiter test', 'Add rate limiting'], gh: { exitCode: 0, stdout: `${PR_URL}\n`, stderr: '' }, ghPath: '/opt/homebrew/bin/gh', answer: 1, afterAsk: () => {}, ...overrides };
  const gitCalls: Array<[GitCommandName, string, GitParams | undefined]> = [];
  const ghCalls: Array<{ file: string; args: string[]; cwd: string }> = [];
  const shown: Array<{ message: string; text: string; buttons: string[]; defaultId: number }> = [];
  const logged: Array<[string, unknown]> = [];
  const deps: PullRequestDeps = {
    locate: (worktreeId) => (worktreeId === 'w2' ? TARGET : worktreeId === 'w-main' ? { ...TARGET, branch: 'main' } : null),
    git: async (name, cwd, params): Promise<GitResult> => {
      gitCalls.push([name, cwd, params]);
      if (name === 'headCommit') return { ok: true, stdout: `${state.head}\n` };
      if (name === 'checkedOutBranch') return { ok: true, stdout: 'feat/login\n' };
      if (name === 'originPushUrl') return { ok: true, stdout: `${state.pushUrl}\n` };
      if (name === 'originHead') return { ok: true, stdout: 'origin/main\n' };
      if (name === 'originBranchTip') return state.remoteTip === null ? { ok: false, code: 1, stderr: '' } : { ok: true, stdout: `${state.remoteTip}\n` };
      if (name === 'branchCommits') return { ok: true, stdout: state.subjects.map((subject) => `${subject}\0`).join('') };
      return { ok: false, code: 128, stderr: 'unexpected' };
    },
    runKeel: async (_keelPath, args): Promise<KeelRun> =>
      args[1] === 'check'
        ? { exitCode: 0, stdout: JSON.stringify({ gated: true, ok: true, risk: 'standard', root_run_id: state.chain, reasons: [] }), stderr: '' }
        : { exitCode: 0, stdout: JSON.stringify({ repo: 'owner/web-app', tests: [], chains: [{ root_run_id: args.at(-1), head_evidence_id: 'review-1', verdict: 'PASS', approved: state.approved }] }), stderr: '' },
    keelPath: '/opt/keel/bin/keel',
    env: {},
    askOwner: async (options) => {
      shown.push({ message: options.message, text: ownerWindowText(options.blocks), buttons: options.buttons, defaultId: options.defaultId });
      state.afterAsk();
      return state.answer;
    },
    log: (event, fields) => void logged.push([event, fields]),
    ghPath: () => state.ghPath,
    pushedThisRun: (projectRoot, branch) => (projectRoot === TARGET.projectRoot && branch === 'feat/login' ? state.pushedThisRun : null),
    runGh: async (file, args, cwd) => {
      ghCalls.push({ file, args: [...args], cwd });
      return state.gh;
    },
  };
  return { deps, state, gitCalls, ghCalls, shown, logged };
}

test('a pull request is opened for an approved, already pushed branch: gh gets the head branch, origin\'s default branch as base, and the title and body the owner saw', async () => {
  const { deps, ghCalls, shown, gitCalls } = world();
  assert.deepEqual(await openPullRequest(deps, 'w2'), { ok: true, url: PR_URL });
  assert.deepEqual(ghCalls, [{ file: '/opt/homebrew/bin/gh', cwd: '/repos/web-app-feat', args: ['pr', 'create', '--repo', 'github.com/owner/web-app', '--head', 'feat/login', '--base', 'main', '--title', 'Add rate limiting', '--body', '- Add rate limiting\n- Add the limiter test\n'] }]);
  assert.equal(shown[0]!.message, 'Open a pull request for feat/login?');
  assert.deepEqual([shown[0]!.buttons, shown[0]!.defaultId], [[...PR_BUTTONS], 0]);
  for (const part of ['github.com/owner/web-app', 'feat/login', 'main', HEAD, CHAIN, 'Add rate limiting', '- Add the limiter test']) assert.ok(shown[0]!.text.includes(part), part);
  assert.deepEqual(gitCalls.find(([name]) => name === 'branchCommits'), ['branchCommits', '/repos/web-app-feat', { base: 'refs/remotes/origin/main', commit: HEAD }]);
  assert.deepEqual(gitCalls.find(([name]) => name === 'originBranchTip'), ['originBranchTip', '/repos/web-app-feat', { publishedBranch: 'feat/login' }]);
});

test('gh is never run for a branch that is not approved, not pushed at the approved commit, on the default branch, with no commits of its own, without gh, or when the owner cancels', async () => {
  const cases: Array<[Partial<World>, string, RegExp]> = [
    [{ approved: false }, 'w2', /not approved/],
    [{ remoteTip: null }, 'w2', /is not on origin yet; push it first/],
    [{ remoteTip: 'b'.repeat(40) }, 'w2', /origin has another commit for feat\/login; push the approved commit first/],
    [{}, 'w-main', /origin's default branch/],
    [{ subjects: [] }, 'w2', /no commit that origin\/main lacks/],
    [{ ghPath: null }, 'w2', /gh was not found/],
    [{ pushUrl: '/srv/git/web-app.git' }, 'w2', /origin's URL does not name a host, owner and repository/],
    [{ answer: 0 }, 'w2', /cancelled/],
  ];
  for (const [overrides, id, error] of cases) {
    const { deps, ghCalls } = world(overrides);
    const result = await openPullRequest(deps, id);
    assert.match(result.ok ? '' : result.error, error);
    assert.match(result.ok ? '' : result.error, /^No pull request opened: /);
    assert.equal(ghCalls.length, 0, String(error));
  }
  const lost = world();
  lost.state.afterAsk = () => {
    lost.state.remoteTip = 'c'.repeat(40);
  };
  assert.match(((await openPullRequest(lost.deps, 'w2')) as { error: string }).error, /changed while the window was open/);
  assert.equal(lost.ghCalls.length, 0);
});

test('in a clone that keeps no ref for the pushed branch, the commit binnacle pushed in this run stands in for it; a ref that is there still decides', async () => {
  const other = 'b'.repeat(40);
  const narrow = world({ remoteTip: null, pushedThisRun: HEAD });
  assert.deepEqual(await openPullRequest(narrow.deps, 'w2'), { ok: true, url: PR_URL });
  assert.deepEqual([narrow.shown.length, narrow.ghCalls.length], [1, 1]);

  for (const overrides of [{ remoteTip: null, pushedThisRun: other }, { remoteTip: other, pushedThisRun: HEAD }]) {
    const refused = world(overrides);
    assert.deepEqual(await openPullRequest(refused.deps, 'w2'), { ok: false, error: 'No pull request opened: origin has another commit for feat/login; push the approved commit first' });
    assert.deepEqual([refused.shown.length, refused.ghCalls.length], [0, 0]);
  }
});

test('a pushed branch named in Korean reaches gh as the head branch', async () => {
  const { deps, ghCalls, gitCalls } = world();
  const git: PullRequestDeps['git'] = async (name, cwd, params) => {
    if (params !== undefined) gitArgv(name, params);
    return name === 'checkedOutBranch' ? { ok: true, stdout: '기능/로그인\n' } : deps.git(name, cwd, params);
  };
  assert.deepEqual(await openPullRequest({ ...deps, git, locate: () => ({ ...TARGET, branch: '기능/로그인' }) }, 'w2'), { ok: true, url: PR_URL });
  assert.deepEqual(ghCalls[0]!.args.slice(4, 6), ['--head', '기능/로그인']);
  assert.deepEqual(gitCalls.find(([name]) => name === 'originBranchTip')?.[2], { publishedBranch: '기능/로그인' });
});

test('a gh failure reports its first line with secrets hidden, and an answer that is not a pull request URL is not shown as one', async () => {
  const failed = world({ gh: { exitCode: 1, stdout: '', stderr: 'a pull request for branch "feat/login" into branch "main" already exists:\nhttps://github.com/owner/web-app/pull/9\n' } });
  assert.deepEqual(await openPullRequest(failed.deps, 'w2'), { ok: false, error: 'gh failed: a pull request for branch "feat/login" into branch "main" already exists. gh used its own saved login; run `gh auth status` in a terminal to see which account that is.' });
  const odd = world({ gh: { exitCode: 0, stdout: 'done\n', stderr: '' } });
  assert.deepEqual(await openPullRequest(odd.deps, 'w2'), { ok: false, error: 'gh exited 0 but printed no pull request URL; check the repo on GitHub' });
  const leaked = world({ gh: { exitCode: 1, stdout: '', stderr: `failed with Bearer ${FAKE_TOKEN}\n` } });
  assert.doesNotMatch(((await openPullRequest(leaked.deps, 'w2')) as { error: string }).error, new RegExp(FAKE_TOKEN));
});

test('gh is not run when HEAD alone or the chain alone changed while the window was open, though origin still holds the commit the owner saw', async () => {
  const committed = world();
  committed.state.afterAsk = () => {
    committed.state.head = 'b'.repeat(40);
  };
  assert.deepEqual(await openPullRequest(committed.deps, 'w2'), { ok: false, error: 'No pull request opened: HEAD, the approved chain or the branch on origin changed while the window was open' });
  assert.equal(committed.ghCalls.length, 0);

  const rechained = world();
  rechained.state.afterAsk = () => {
    rechained.state.chain = 'rv-20261210T000000Z-def456';
  };
  assert.deepEqual(await openPullRequest(rechained.deps, 'w2'), { ok: false, error: 'No pull request opened: HEAD, the approved chain or the branch on origin changed while the window was open' });
  assert.equal(rechained.ghCalls.length, 0);
});

test('a gh failure with no words reports the exit code, and every refusal, failure and opened pull request is logged', async () => {
  const silent = world({ gh: { exitCode: 4, stdout: '', stderr: '' } });
  assert.deepEqual(await openPullRequest(silent.deps, 'w2'), { ok: false, error: 'gh failed: gh exited with 4. gh used its own saved login; run `gh auth status` in a terminal to see which account that is.' });
  assert.deepEqual(silent.logged, [['pull_request.failed', { worktreeId: 'w2', branch: 'feat/login', detail: 'gh exited with 4' }]]);

  const refused = world({ remoteTip: null });
  await openPullRequest(refused.deps, 'w2');
  assert.deepEqual(refused.logged, [['pull_request.refused', { worktreeId: 'w2', error: 'feat/login is not on origin yet; push it first' }]]);

  const opened = world();
  await openPullRequest(opened.deps, 'w2');
  assert.deepEqual(opened.logged, [['pull_request.opened', { worktreeId: 'w2', repo: 'owner/web-app', branch: 'feat/login', base: 'main', commit: HEAD, chainId: CHAIN, url: PR_URL }]]);
});

test('the gh runner reports the exit code, both outputs and the fixed environment of a real process, and a program that cannot start as no exit code with the reason', async () => {
  const run = execGh({ PATH: '/usr/bin:/bin' });
  assert.deepEqual(await run('/bin/sh', ['-c', 'echo "$GH_PROMPT_DISABLED $GIT_TERMINAL_PROMPT $PWD"; echo warned >&2'], '/usr'), { exitCode: 0, stdout: '1 0 /usr\n', stderr: 'warned\n' });
  assert.deepEqual(await run('/bin/sh', ['-c', 'echo partial; echo denied >&2; exit 3'], '/usr'), { exitCode: 3, stdout: 'partial\n', stderr: 'denied\n' });
  assert.deepEqual(await run('/bin/sh', ['-c', 'echo quiet'], '/usr'), { exitCode: 0, stdout: 'quiet\n', stderr: '' });
  const silent = await run('/bin/sh', ['-c', 'exit 5'], '/usr');
  assert.equal(silent.exitCode, 5);
  assert.match(silent.stderr, /Command failed/);
  const missing = await run('/nonexistent/gh', ['pr', 'create'], '/usr');
  assert.equal(missing.exitCode, null);
  assert.match(missing.stderr, /ENOENT/);
});

test('the title is the branch\'s first commit subject and the body lists the branch\'s commit subjects oldest first, cut to what fits; nothing else is added', () => {
  assert.deepEqual(pullRequestText(['third', 'second', 'first']), { title: 'first', body: '- first\n- second\n- third\n' });
  assert.deepEqual(pullRequestText(['only']), { title: 'only', body: '- only\n' });
  const many = pullRequestText(Array.from({ length: 80 }, (_unused, index) => `commit ${80 - index}`));
  assert.equal(many.body.split('\n').filter((line) => line.startsWith('- ')).length, 50);
  assert.match(many.body, /\n\(30 older commits not listed\)\n$/);
  assert.equal(pullRequestText(['x'.repeat(400)]).title.length, 200);
});

test('gh runs from a fixed argv with prompts off, is looked for only in two fixed places, and the two git entries it leans on are read-only', () => {
  for (const url of ['https://github.com/owner/web-app.git', 'https://x-access-token@github.com/owner/web-app', 'git@github.com:owner/web-app.git', 'ssh://git@github.com/owner/web-app.git/']) assert.equal(hostedRepoOf(url), 'github.com/owner/web-app', url);
  for (const url of ['/srv/git/web-app.git', 'https://github.com/owner', 'https://github.com/owner/web-app --web', 'file:///x/y/z']) assert.equal(hostedRepoOf(url), null, url);
  assert.deepEqual(ghPrCreateArgs({ repo: 'github.com/o/r', head: 'feat/login', base: 'main', title: 't', body: 'b' }), ['pr', 'create', '--repo', 'github.com/o/r', '--head', 'feat/login', '--base', 'main', '--title', 't', '--body', 'b']);
  assert.deepEqual(GH_CANDIDATES, ['/opt/homebrew/bin/gh', '/usr/local/bin/gh']);
  assert.deepEqual(GH_ENV, { GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null' });
  assert.equal(findGh((file) => file === '/usr/local/bin/gh'), '/usr/local/bin/gh');
  assert.equal(findGh(() => false), null);
  assert.deepEqual(gitArgv('originBranchTip', { publishedBranch: 'feat/login' }).slice(2), ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/feat/login^{commit}']);
  assert.deepEqual(gitArgv('branchCommits', { base: 'refs/remotes/origin/main', commit: HEAD }).slice(2), [
    'log', '--no-ext-diff', '--no-textconv', '--no-color', '--no-show-signature', '-n', '200', '-z', '--format=%s', '--end-of-options', `refs/remotes/origin/main..${HEAD}`,
  ]);
});
