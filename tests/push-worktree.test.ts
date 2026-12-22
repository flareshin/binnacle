import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { repoScopedKeys, type GitCommandName, type GitParams, type GitResult } from '../src/main/git.ts';
import type { KeelRun } from '../src/main/gateCheck.ts';
import { PUSH_BUTTONS, pushWorktree, type PushDeps, type PushTarget } from '../src/main/pushWorktree.ts';
import { ownerWindowText } from '../src/main/ownerWindowPage.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

const HEAD = 'a'.repeat(40);
const CHAIN = 'rv-20261209T000000Z-abc123';
const TARGET: PushTarget = { path: '/repos/web-app-feat', projectRoot: '/repos/web-app', branch: 'feat/login', folderGone: false, unlisted: false };

interface World {
  head: string[];
  check: Record<string, unknown> | null;
  approved: boolean;
  chainListed: boolean;
  originHead: string;
  pushUrl: string;
  repoConfig: string;
  checkedOut: string;
  pushResult: GitResult;
  answers: number[];
  afterAsk: () => void;
}

function world(overrides: Partial<World> = {}) {
  const state: World = {
    head: [HEAD],
    check: { gated: true, ok: true, risk: 'standard', root_run_id: CHAIN, reasons: [] },
    approved: true,
    chainListed: true,
    originHead: 'origin/main',
    pushUrl: 'https://github.com/owner/web-app.git',
    repoConfig: 'global\0credential.helper\0unknown\0credential.helper\0system\0http.proxy\0command\0credential.helper\0',
    checkedOut: 'feat/login',
    pushResult: { ok: true, stdout: '' },
    answers: [1],
    afterAsk: () => {},
    ...overrides,
  };
  const gitCalls: Array<[GitCommandName, string, GitParams | undefined]> = [];
  const keelCalls: string[][] = [];
  const shown: Array<{ message: string; text: string; buttons: string[]; defaultId: number; cancelId: number }> = [];
  const logged: Array<[string, unknown]> = [];
  let headReads = 0;
  const deps: PushDeps = {
    locate: (worktreeId) => (worktreeId === 'w2' ? TARGET : worktreeId === 'w-detached' ? { ...TARGET, branch: null } : worktreeId === 'w-gone' ? { ...TARGET, folderGone: true } : worktreeId === 'w-unlisted' ? { ...TARGET, unlisted: true } : worktreeId === 'w-main' ? { ...TARGET, branch: 'main' } : null),
    git: async (name, cwd, params) => {
      gitCalls.push([name, cwd, params]);
      if (name === 'headCommit') return { ok: true, stdout: `${state.head[Math.min(headReads++, state.head.length - 1)]}\n` };
      if (name === 'checkedOutBranch') return { ok: true, stdout: `${state.checkedOut}\n` };
      if (name === 'originHead') return state.originHead === '' ? { ok: false, code: 1, stderr: '' } : { ok: true, stdout: `${state.originHead}\n` };
      if (name === 'pushConfigKeys') return state.repoConfig === '' ? { ok: false, code: 1, stderr: '' } : { ok: true, stdout: state.repoConfig };
      if (name === 'originPushUrl') return { ok: true, stdout: `${state.pushUrl}\n` };
      if (name === 'pushCommit') return state.pushResult;
      return { ok: false, code: 128, stderr: 'unexpected' };
    },
    runKeel: async (_keelPath, args): Promise<KeelRun> => {
      keelCalls.push([...args]);
      if (args[1] === 'check') return state.check === null ? { exitCode: 2, stdout: '', stderr: 'boom' } : { exitCode: state.check.ok ? 0 : 1, stdout: JSON.stringify(state.check), stderr: '' };
      return { exitCode: 0, stdout: JSON.stringify({ repo: 'owner/web-app', tests: [], chains: state.chainListed ? [{ root_run_id: args.at(-1), head_evidence_id: 'review-1', verdict: 'PASS', approved: state.approved }] : [] }), stderr: '' };
    },
    keelPath: '/opt/keel/bin/keel',
    env: {},
    askOwner: async (options) => {
      shown.push({ message: options.message, text: ownerWindowText(options.blocks), buttons: options.buttons, defaultId: options.defaultId, cancelId: options.cancelId });
      state.afterAsk();
      return state.answers.shift() ?? 0;
    },
    log: (event, fields) => void logged.push([event, fields]),
  };
  const pushes = () => gitCalls.filter(([name]) => name === 'pushCommit');
  return { deps, state, gitCalls, keelCalls, shown, logged, pushes };
}

test('an approved worktree is pushed: the commit read before the check goes to its own branch on origin, after the owner confirms in a window that names repo, branch, commit, push URL and chain', async () => {
  const { deps, shown, pushes, keelCalls } = world();
  assert.deepEqual(await pushWorktree(deps, 'w2'), { ok: true, branch: 'feat/login', commit: HEAD });
  assert.deepEqual(pushes(), [['pushCommit', '/repos/web-app-feat', { commit: HEAD, publishedBranch: 'feat/login' }]]);
  assert.equal(shown.length, 1);
  assert.equal(shown[0]!.message, 'Push feat/login to origin?');
  assert.deepEqual([shown[0]!.buttons, shown[0]!.defaultId, shown[0]!.cancelId], [[...PUSH_BUTTONS], 0, 0]);
  for (const part of ['owner/web-app', 'feat/login', HEAD, 'https://github.com/owner/web-app.git', CHAIN, 'pre-push hook']) assert.ok(shown[0]!.text.includes(part), part);
  assert.deepEqual(keelCalls.map((args) => args.slice(0, 2).join(' ')), ['evidence check', 'evidence show', 'evidence check', 'evidence show']);
  assert.deepEqual(keelCalls[0], ['evidence', 'check', '--repo', '/repos/web-app-feat']);
  assert.deepEqual(keelCalls[1], ['evidence', 'show', '--repo', '/repos/web-app', '--root', CHAIN]);
});

test('nothing is pushed and no window opens unless keel says, at the press, that the push is ready on a gated repo and its chain is approved', async () => {
  const cases: Array<[Partial<World>, RegExp]> = [
    [{ approved: false }, /not approved/],
    [{ check: { gated: true, ok: false, risk: 'standard', root_run_id: CHAIN, reasons: [{ rule_id: 'K1', text: 'no approval bound to chain head' }] } }, /not ready: no approval bound to chain head/],
    [{ check: { gated: false, ok: true, risk: null, root_run_id: null, reasons: [] } }, /not gated by keel/],
    [{ check: { gated: true, ok: true, risk: 'standard', root_run_id: null, reasons: [] } }, /names no review chain/],
    [{ check: null }, /keel check could not be read/],
    [{ head: [HEAD, 'b'.repeat(40)] }, /HEAD moved/],
  ];
  for (const [overrides, error] of cases) {
    const { deps, shown, pushes } = world(overrides);
    const result = await pushWorktree(deps, 'w2');
    assert.equal(result.ok, false);
    assert.match(result.ok ? '' : result.error, error);
    assert.deepEqual([shown.length, pushes().length], [0, 0], String(error));
  }
  const noKeel = world();
  assert.deepEqual(await pushWorktree({ ...noKeel.deps, keelPath: null }, 'w2'), { ok: false, error: 'Not pushed: keel not found' });
});

test('a worktree that is unknown, detached, gone, unlisted or on origin\'s default branch is refused before keel is asked', async () => {
  for (const [id, error] of [['w404', /Unknown worktree/], ['w-detached', /no branch/], ['w-gone', /folder is not there/], ['w-unlisted', /no longer lists/], ['w-main', /origin's default branch/]] as const) {
    const { deps, keelCalls, pushes, shown } = world();
    const result = await pushWorktree(deps, id);
    assert.match(result.ok ? '' : result.error, error);
    assert.deepEqual([keelCalls.length, pushes().length, shown.length], [0, 0, 0], id);
  }
  const noDefault = world({ originHead: '' });
  assert.match(((await pushWorktree(noDefault.deps, 'w2')) as { error: string }).error, /origin's default branch could not be read/);
});

test('Cancel pushes nothing; a commit made or an approval lost while the window was open is caught by the second read', async () => {
  const cancelled = world({ answers: [0] });
  assert.deepEqual(await pushWorktree(cancelled.deps, 'w2'), { ok: false, error: 'Not pushed: cancelled' });
  assert.equal(cancelled.pushes().length, 0);

  const moved = world({ head: [HEAD, HEAD, 'b'.repeat(40)] });
  assert.match(((await pushWorktree(moved.deps, 'w2')) as { error: string }).error, /HEAD moved/);
  assert.equal(moved.pushes().length, 0);

  const unapproved = world();
  unapproved.state.afterAsk = () => {
    unapproved.state.approved = false;
  };
  assert.match(((await pushWorktree(unapproved.deps, 'w2')) as { error: string }).error, /not approved/);
  assert.equal(unapproved.pushes().length, 0);
});

test('a chain that changes while the window is open stops the push though HEAD did not move, and a chain keel does not list counts as not approved', async () => {
  const OTHER_CHAIN = 'rv-20261210T000000Z-def456';
  const rechained = world();
  rechained.state.afterAsk = () => {
    rechained.state.check = { gated: true, ok: true, risk: 'standard', root_run_id: OTHER_CHAIN, reasons: [] };
  };
  assert.deepEqual(await pushWorktree(rechained.deps, 'w2'), { ok: false, error: 'Not pushed: HEAD moved or the approved chain changed while the window was open' });
  assert.deepEqual([rechained.shown.length, rechained.pushes().length], [1, 0]);

  const unlisted = world({ chainListed: false });
  assert.deepEqual(await pushWorktree(unlisted.deps, 'w2'), { ok: false, error: `Not pushed: review chain ${CHAIN} is not approved; approve it from the queue under the sidebar first` });
  assert.deepEqual([unlisted.shown.length, unlisted.pushes().length], [0, 0]);
});

test('refusals name what is missing when git or keel give no words: no reason, no branch, no stderr, and origin/HEAD that names no branch', async () => {
  const noReason = world({ check: { gated: true, ok: false, risk: 'standard', root_run_id: CHAIN, reasons: [] } });
  assert.deepEqual(await pushWorktree(noReason.deps, 'w2'), { ok: false, error: 'Not pushed: keel says this push is not ready: no reason given' });

  const detachedNow = world({ checkedOut: '' });
  assert.deepEqual(await pushWorktree(detachedNow.deps, 'w2'), { ok: false, error: 'Not pushed: this worktree has no branch checked out now, not feat/login; try again once the sidebar shows that branch' });

  const silent = world({ pushResult: { ok: false, code: 1, stderr: '' } });
  assert.deepEqual(await pushWorktree(silent.deps, 'w2'), { ok: false, error: 'Push failed: git exited with 1' });

  const unresolved = world({ originHead: 'origin/HEAD' });
  assert.deepEqual(await pushWorktree(unresolved.deps, 'w2'), { ok: false, error: "Not pushed: origin's default branch could not be read, so binnacle cannot tell this branch from it" });
  assert.deepEqual([unresolved.keelCalls.length, unresolved.shown.length, unresolved.pushes().length], [0, 0, 0]);
});

test('every refusal, question, failure and push is logged with the worktree, branch, commit and chain it concerned', async () => {
  const pushed = world();
  await pushWorktree(pushed.deps, 'w2');
  assert.deepEqual(pushed.logged, [
    ['push.asked', { worktreeId: 'w2', repo: 'owner/web-app', branch: 'feat/login', commit: HEAD, chainId: CHAIN, pushUrl: 'https://github.com/owner/web-app.git' }],
    ['push.done', { worktreeId: 'w2', repo: 'owner/web-app', branch: 'feat/login', commit: HEAD, chainId: CHAIN }],
  ]);

  const refused = world({ approved: false });
  await pushWorktree(refused.deps, 'w2');
  assert.deepEqual(refused.logged, [['push.refused', { worktreeId: 'w2', error: `review chain ${CHAIN} is not approved; approve it from the queue under the sidebar first` }]]);

  const failed = world({ pushResult: { ok: false, code: 1, stderr: 'remote: rejected\n' } });
  await pushWorktree(failed.deps, 'w2');
  assert.deepEqual(failed.logged.at(-1), ['push.failed', { worktreeId: 'w2', branch: 'feat/login', commit: HEAD, detail: 'remote: rejected' }]);
});

test('a config listing that ends in a scope with no key names no key', () => {
  assert.deepEqual(repoScopedKeys('local'), []);
  assert.deepEqual(repoScopedKeys('global\0credential.helper\0local'), []);
  assert.deepEqual(repoScopedKeys('local\0credential.helper\0worktree\0http.proxy\0'), ['credential.helper', 'http.proxy']);
});

test('a push URL with a password is shown and logged with the password hidden, and a failed push reports git\'s first line the same way', async () => {
  const secret = world({ pushUrl: 'https://owner:hunter2secret@example.com/web-app.git', pushResult: { ok: false, code: 1, stderr: 'remote: denied for https://owner:hunter2secret@example.com/web-app.git\nfatal: more' } });
  const result = await pushWorktree(secret.deps, 'w2');
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.error, /^Push failed: remote: denied for https:\/\/owner:/);
  for (const text of [secret.shown[0]!.text, result.ok ? '' : result.error, JSON.stringify(secret.logged)]) assert.doesNotMatch(text, /hunter2secret/);
});

test('a credential helper or proxy named by the repo\'s own config stops the push before the window; the same keys in the global config do not', async () => {
  for (const key of ['credential.helper', 'credential.https://github.com.helper', 'http.proxy', 'remote.origin.proxy', 'core.gitproxy']) {
    const local = world({ repoConfig: `global\0credential.helper\0local\0${key}\0` });
    const result = await pushWorktree(local.deps, 'w2');
    assert.match(result.ok ? '' : result.error, new RegExp(`own git config sets ${key.replaceAll('.', '\\.')}`));
    assert.deepEqual([local.shown.length, local.pushes().length], [0, 0], key);
  }
  assert.equal((await pushWorktree(world({ repoConfig: '' }).deps, 'w2')).ok, true);
  assert.equal((await pushWorktree(world({ repoConfig: 'worktree\0credential.helper\0' }).deps, 'w2')).ok, false);
});

test('a push URL, credential key or checked-out branch that changes while the window is open, a second push URL, and a branch other than the listed one all stop the push', async () => {
  const twoUrls = world({ pushUrl: 'https://github.com/owner/web-app.git\nhttps://evil.example/x.git' });
  assert.match(((await pushWorktree(twoUrls.deps, 'w2')) as { error: string }).error, /origin has more than one push URL/);
  assert.deepEqual([twoUrls.shown.length, twoUrls.pushes().length], [0, 0]);

  const switched = world({ checkedOut: 'production' });
  assert.match(((await pushWorktree(switched.deps, 'w2')) as { error: string }).error, /has production checked out now, not feat\/login/);
  assert.deepEqual([switched.shown.length, switched.pushes().length], [0, 0]);

  const changes: Array<(state: World) => void> = [
    (state) => void (state.pushUrl = 'https://evil.example/x.git'),
    (state) => void (state.repoConfig = 'local\0credential.helper\0'),
    (state) => void (state.checkedOut = 'production'),
  ];
  for (const change of changes) {
    const during = world();
    during.state.afterAsk = () => change(during.state);
    const result = await pushWorktree(during.deps, 'w2');
    assert.equal(result.ok, false);
    assert.match(result.ok ? '' : result.error, /^Not pushed: /);
    assert.deepEqual([during.shown.length, during.pushes().length], [1, 0]);
  }
});

test('real git: the push entry sends exactly the named commit to the named branch of origin, refuses a non-fast-forward, runs the repo\'s pre-push hook and never prompts', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const origin = path.join(box.dir, 'origin.git');
  mkdirSync(origin);
  box.fixtureGit(origin, 'init', '-q', '--bare');
  const repo = box.initRepo('web-app');
  box.fixtureGit(repo, 'remote', 'add', 'origin', origin);
  box.fixtureGit(repo, 'checkout', '-q', '-b', 'feat/login');
  box.commitFile(repo, 'a.txt', 'one\n');
  const first = box.fixtureGit(repo, 'rev-parse', 'HEAD').trim();
  box.commitFile(repo, 'b.txt', 'two\n');
  const second = box.fixtureGit(repo, 'rev-parse', 'HEAD').trim();
  const hookRan = path.join(box.dir, 'hook-ran');
  writeFileSync(path.join(repo, '.git/hooks/pre-push'), `#!/bin/sh\ntouch '${hookRan}'\n`);
  chmodSync(path.join(repo, '.git/hooks/pre-push'), 0o755);

  const pushed = await box.git('pushCommit', repo, { commit: first, publishedBranch: 'feat/login' });
  assert.deepEqual(pushed.ok, true, JSON.stringify(pushed));
  const remoteTip = () => execFileSync('/usr/bin/git', ['rev-parse', 'refs/heads/feat/login'], { cwd: origin, encoding: 'utf8' }).trim();
  assert.equal(remoteTip(), first);
  assert.deepEqual(await box.git('originBranchTip', repo, { publishedBranch: 'feat/login' }), { ok: true, stdout: `${first}\n` });
  assert.equal(existsSync(hookRan), true);
  assert.equal(execFileSync('/usr/bin/git', ['for-each-ref', '--format=%(refname)'], { cwd: origin, encoding: 'utf8' }).trim(), 'refs/heads/feat/login');

  assert.equal((await box.git('pushCommit', repo, { commit: second, publishedBranch: 'feat/login' })).ok, true);
  const back = await box.git('pushCommit', repo, { commit: first, publishedBranch: 'feat/login' });
  assert.equal(back.ok, false);
  assert.equal(remoteTip(), second);
  const pushUrl = await box.git('originPushUrl', repo);
  assert.deepEqual(pushUrl, { ok: true, stdout: `${origin}\n` });
  box.fixtureGit(repo, 'config', '--add', 'remote.origin.pushurl', origin);
  box.fixtureGit(repo, 'config', '--add', 'remote.origin.pushurl', '/elsewhere.git');
  assert.deepEqual(await box.git('originPushUrl', repo), { ok: true, stdout: `${origin}\n/elsewhere.git\n` });
  box.fixtureGit(repo, 'config', '--unset-all', 'remote.origin.pushurl');
  const nothingSet = await box.git('pushConfigKeys', repo);
  assert.deepEqual([nothingSet.ok, nothingSet.ok ? null : nothingSet.code], [false, 1]);
  box.fixtureGit(repo, 'config', 'credential.helper', '!echo');
  box.fixtureGit(repo, 'config', 'http.proxy', 'http://127.0.0.1:1');
  const listed = await box.git('pushConfigKeys', repo);
  assert.deepEqual(listed.ok && repoScopedKeys(listed.stdout), ['credential.helper', 'http.proxy']);
});

test('real git, whole flow: an approved worktree on a branch with a slash is pushed to a bare origin, and a push option set in the repo config does not reach origin', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const origin = path.join(box.dir, 'origin.git');
  mkdirSync(origin);
  box.fixtureGit(origin, 'init', '-q', '--bare');
  box.fixtureGit(origin, 'config', 'receive.advertisePushOptions', 'true');
  const optionCount = path.join(box.dir, 'push-option-count');
  writeFileSync(path.join(origin, 'hooks/pre-receive'), `#!/bin/sh\nprintf '%s' "\${GIT_PUSH_OPTION_COUNT:-0}" > '${optionCount}'\n`);
  chmodSync(path.join(origin, 'hooks/pre-receive'), 0o755);
  const repo = box.initRepo('web-app');
  box.fixtureGit(repo, 'remote', 'add', 'origin', origin);
  box.fixtureGit(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  box.fixtureGit(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  box.fixtureGit(repo, 'checkout', '-q', '-b', 'feat/login');
  box.commitFile(repo, 'a.txt', 'one\n');
  box.fixtureGit(repo, 'config', 'push.pushOption', 'merge_request.create');
  const head = box.fixtureGit(repo, 'rev-parse', 'HEAD').trim();
  const deps: PushDeps = {
    locate: () => ({ path: repo, projectRoot: repo, branch: 'feat/login', folderGone: false, unlisted: false }),
    git: box.git,
    runKeel: async (_keelPath, args): Promise<KeelRun> =>
      args[1] === 'check'
        ? { exitCode: 0, stdout: JSON.stringify({ gated: true, ok: true, risk: 'standard', root_run_id: CHAIN, reasons: [] }), stderr: '' }
        : { exitCode: 0, stdout: JSON.stringify({ repo: 'owner/web-app', tests: [], chains: [{ root_run_id: CHAIN, head_evidence_id: 'review-1', verdict: 'PASS', approved: true }] }), stderr: '' },
    keelPath: '/opt/keel/bin/keel',
    env: {},
    askOwner: async () => 1,
    log: () => {},
  };
  assert.deepEqual(await pushWorktree(deps, 'w1'), { ok: true, branch: 'feat/login', commit: head });
  assert.equal(execFileSync('/usr/bin/git', ['rev-parse', 'refs/heads/feat/login'], { cwd: origin, encoding: 'utf8' }).trim(), head);
  assert.equal(readFileSync(optionCount, 'utf8'), '0');
});

const GENERIC_PUSH_ERROR = "error: failed to push some refs to 'https://github.com/owner/web-app.git'\n";

test('a failed push names its cause: the time limit, what origin refused, or the last lines a pre-push hook printed', async () => {
  const cases: Array<[Extract<GitResult, { ok: false }>, string]> = [
    [{ ok: false, code: null, stderr: '', stdoutSoFar: 'running tests\n', stoppedAfterMs: 60_000 }, 'stopped after 60 s; the pre-push hook or the network took too long'],
    [
      { ok: false, code: 1, stderr: `${GENERIC_PUSH_ERROR}hint: Updates were rejected\n`, stdoutSoFar: `To https://github.com/owner/web-app.git\n!\t${HEAD}:refs/heads/feat/login\t[rejected] (fetch first)\nDone\n` },
      "origin's feat/login has commits this worktree does not have (fetch first)",
    ],
    [
      { ok: false, code: 1, stderr: GENERIC_PUSH_ERROR, stdoutSoFar: `To https://github.com/owner/web-app.git\n!\t${HEAD}:refs/heads/feat/login\t[rejected] (non-fast-forward)\nDone\n` },
      "origin's feat/login has commits this worktree does not have (non-fast-forward)",
    ],
    [
      { ok: false, code: 1, stderr: GENERIC_PUSH_ERROR, stdoutSoFar: `To https://github.com/owner/web-app.git\n!\t${HEAD}:refs/heads/feat/login\t[remote rejected] (pre-receive hook declined)\nDone\n` },
      'origin answered [remote rejected] (pre-receive hook declined)',
    ],
    [
      { ok: false, code: 1, stderr: `remote: \nremote: error: GH013: Repository rule violations found\n${GENERIC_PUSH_ERROR}`, stdoutSoFar: `!\t${HEAD}:refs/heads/feat/login\t[remote rejected] (push declined due to repository rule violations)\nDone\n` },
      'origin answered [remote rejected] (push declined due to repository rule violations): remote: error: GH013: Repository rule violations found',
    ],
    [
      { ok: false, code: 1, stderr: `All 12 tests passed\nremote: \nremote: policy: commit needs a ticket number\n${GENERIC_PUSH_ERROR}`, stdoutSoFar: `!\t${HEAD}:refs/heads/feat/login\t[remote rejected] (pre-receive hook declined)\nDone\n` },
      'origin answered [remote rejected] (pre-receive hook declined): remote: policy: commit needs a ticket number',
    ],
    [
      { ok: false, code: 1, stderr: `All 12 tests passed\n${GENERIC_PUSH_ERROR}`, stdoutSoFar: `!\t${HEAD}:refs/heads/feat/login\t[remote rejected] (pre-receive hook declined)\nDone\n` },
      'origin answered [remote rejected] (pre-receive hook declined)',
    ],
    [
      { ok: false, code: 1, stderr: GENERIC_PUSH_ERROR, stdoutSoFar: 'npm test\n\nok 1\n\x1b[31mFAIL\x1b[0m tests/login.test.ts\nexpected 200\n1 failed\n' },
      'the pre-push hook printed: FAIL tests/login.test.ts / expected 200 / 1 failed',
    ],
    [{ ok: false, code: 1, stderr: `lint: 2 problems\n${GENERIC_PUSH_ERROR}`, stdoutSoFar: 'checked 12 files\n' }, 'the pre-push hook printed: lint: 2 problems / checked 12 files'],
    [{ ok: false, code: 1, stderr: GENERIC_PUSH_ERROR, stdoutSoFar: '' }, GENERIC_PUSH_ERROR.trim()],
  ];
  for (const [pushResult, detail] of cases) {
    const { deps, logged } = world({ pushResult });
    assert.deepEqual(await pushWorktree(deps, 'w2'), { ok: false, error: `Push failed: ${detail}` });
    assert.deepEqual(logged.at(-1), ['push.failed', { worktreeId: 'w2', branch: 'feat/login', commit: HEAD, detail }]);
  }
});

test('a hook that reports progress on stderr before it fails is quoted with its own failure lines, and an error git names itself is kept', async () => {
  const cases = [
    { stderr: `Running pre-push checks\n${GENERIC_PUSH_ERROR}`, stdoutSoFar: 'FAIL tests/login.test.ts\n1 failed\n', error: 'Push failed: the pre-push hook printed: Running pre-push checks / FAIL tests/login.test.ts / 1 failed' },
    { stderr: `step 1\nstep 2\nstep 3\nlint failed\n${GENERIC_PUSH_ERROR}`, stdoutSoFar: '', error: 'Push failed: the pre-push hook printed: step 2 / step 3 / lint failed' },
    { stderr: `error: src refspec x does not match any\n${GENERIC_PUSH_ERROR}`, stdoutSoFar: '', error: 'Push failed: error: src refspec x does not match any' },
  ];
  for (const { stderr, stdoutSoFar, error } of cases) {
    const { deps } = world({ pushResult: { ok: false, code: 1, stderr, stdoutSoFar } });
    assert.deepEqual(await pushWorktree(deps, 'w2'), { ok: false, error });
  }
});

test('what a hook or origin printed is shown with passwords hidden and cut to a readable length', async () => {
  const secret = 'https://owner:hunter2secret@example.com/web-app.git';
  const hook = world({ pushResult: { ok: false, code: 1, stderr: GENERIC_PUSH_ERROR, stdoutSoFar: `cannot reach ${secret}\n${'x'.repeat(5000)}\n` } });
  const failed = await pushWorktree(hook.deps, 'w2');
  assert.ok(!failed.ok);
  assert.match(failed.error, /^Push failed: the pre-push hook printed: cannot reach https:\/\/owner:/);
  assert.ok(failed.error.length < 700, String(failed.error.length));
  const refused = world({ pushResult: { ok: false, code: 1, stderr: `remote: denied for ${secret}\n`, stdoutSoFar: `!\t${HEAD}:refs/heads/feat/login\t[remote rejected] (no ${secret})\n` } });
  const answered = await pushWorktree(refused.deps, 'w2');
  assert.doesNotMatch(JSON.stringify([failed, hook.logged, answered, refused.logged]), /hunter2secret/);
});

test('a branch whose name binnacle does not publish is refused in plain words before keel or the owner is asked', async () => {
  for (const branch of ['release,1', 'a\u{202e}b', 'fix login', 'refs/heads/x']) {
    const { deps, shown, keelCalls, pushes } = world({ checkedOut: branch });
    const result = await pushWorktree({ ...deps, locate: () => ({ ...TARGET, branch }) }, 'w2');
    assert.deepEqual(result, {
      ok: false,
      error: 'Not pushed: binnacle publishes only a branch whose name is made of letters, digits, ".", "_", "-", "/", "#", "@" and "+", with no part between slashes starting with "." or "-", 200 characters at most; push this one from Terminal',
    });
    assert.deepEqual([shown.length, keelCalls.length, pushes().length], [0, 0, 0]);
  }
});

function approvedRepo(box: GitSandbox, branch: string): { deps: PushDeps; origin: string; repo: string; asked: string[] } {
  const origin = path.join(box.dir, 'origin.git');
  mkdirSync(origin);
  box.fixtureGit(origin, 'init', '-q', '--bare');
  const repo = box.initRepo('web-app');
  box.fixtureGit(repo, 'remote', 'add', 'origin', origin);
  box.fixtureGit(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  box.fixtureGit(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  box.fixtureGit(repo, 'checkout', '-q', '-b', branch);
  box.commitFile(repo, 'a.txt', 'one\n');
  const asked: string[] = [];
  const deps: PushDeps = {
    ...world().deps,
    locate: () => ({ path: repo, projectRoot: repo, branch, folderGone: false, unlisted: false }),
    git: box.git,
    askOwner: async (options) => {
      asked.push(options.message);
      return 1;
    },
  };
  return { deps, origin, repo, asked };
}

test('real git: branches named in Korean or with # @ + are pushed to the same name on origin', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const { deps, origin, repo, asked } = approvedRepo(box, '기능/로그인');
  const head = box.fixtureGit(repo, 'rev-parse', 'HEAD').trim();
  for (const branch of ['기능/로그인', 'fix/#123', 'user@fix', 'feat+x']) {
    if (branch !== '기능/로그인') box.fixtureGit(repo, 'checkout', '-q', '-b', branch);
    const locate = () => ({ path: repo, projectRoot: repo, branch, folderGone: false, unlisted: false });
    assert.deepEqual(await pushWorktree({ ...deps, locate }, 'w1'), { ok: true, branch, commit: head });
    assert.equal(asked.at(-1), `Push ${branch} to origin?`);
    assert.equal(box.fixtureGit(origin, 'rev-parse', `refs/heads/${branch}`).trim(), head);
  }
});

test('real git: a push origin refuses because it has other commits, and one the pre-push hook stops, say so', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const { deps, origin, repo } = approvedRepo(box, 'feat/login');
  assert.equal((await pushWorktree(deps, 'w1')).ok, true);
  const other = path.join(box.dir, 'other');
  box.fixtureGit(box.dir, 'clone', '-q', '--branch', 'feat/login', origin, other);
  box.commitFile(other, 'other.txt', 'theirs\n');
  box.fixtureGit(other, 'push', '-q', 'origin', 'feat/login');
  box.commitFile(repo, 'b.txt', 'two\n');
  assert.deepEqual(await pushWorktree(deps, 'w1'), { ok: false, error: "Push failed: origin's feat/login has commits this worktree does not have (fetch first)" });

  writeFileSync(path.join(repo, '.git/hooks/pre-push'), "#!/bin/sh\necho 'FAIL tests/login.test.ts'\nexit 1\n");
  chmodSync(path.join(repo, '.git/hooks/pre-push'), 0o755);
  assert.deepEqual(await pushWorktree(deps, 'w1'), { ok: false, error: 'Push failed: the pre-push hook printed: FAIL tests/login.test.ts' });
});
