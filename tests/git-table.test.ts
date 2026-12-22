import assert from 'node:assert/strict';
import { execFile, type ExecFileException } from 'node:child_process';
import test from 'node:test';
import {
  ALLOWED_GIT_SUBCOMMANDS,
  GIT_BINARY,
  GIT_COMMAND_CONFIG,
  GIT_COMMAND_TABLE,
  GIT_HARDENING_CONFIG,
  GIT_OUTPUT_LIMIT_CODE,
  PUSH_ENV,
  PUSH_HARDENING_CONFIG,
  gitArgv,
  gitFailure,
  gitTimeLimitMs,
  missingRequiredFlags,
  runGit,
  type GitCommandName,
  type GitLauncher,
} from '../src/main/git.ts';
import { gitFailureLine } from '../src/main/worktreeOps.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

test('the allowed subcommands are pinned', () => {
  assert.deepEqual(ALLOWED_GIT_SUBCOMMANDS, ['worktree', 'status', 'diff', 'log', 'fetch', 'rev-parse', 'remote', 'ls-remote', 'merge-base', 'ls-files', 'config', 'push']);
  assert.equal(GIT_BINARY, '/usr/bin/git');
});

test('the command table is pinned', () => {
  assert.deepEqual(GIT_COMMAND_TABLE, {
    worktreeList: ['worktree', 'list', '--porcelain'],
    showToplevel: ['rev-parse', '--show-toplevel'],
    isBareRepository: ['rev-parse', '--is-bare-repository'],
    commonGitDir: ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    fetchAll: ['fetch', '--all', '--quiet', '--no-recurse-submodules'],
    remoteBranches: ['rev-parse', '--symbolic-full-name', '--remotes'],
    localBranches: ['rev-parse', '--symbolic-full-name', '--branches'],
    branchExists: ['rev-parse', '--verify', '--quiet', 'refs/heads/<branch>'],
    baseExists: ['rev-parse', '--verify', '--quiet', '<base>^{commit}'],
    changedFiles: ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=dirty'],
    worktreeAdd: ['worktree', 'add', '--no-track', '-b', '<branch>', '--', '<path>', '<base>'],
    worktreeRemove: ['worktree', 'remove', '--', '<path>'],
    goneWorktreeRemove: ['worktree', 'remove', '--', '<path>'],
    checkedOutBranch: ['rev-parse', '--abbrev-ref', '--verify', '--quiet', 'HEAD'],
    originHead: ['rev-parse', '--abbrev-ref', '--verify', '--quiet', 'refs/remotes/origin/HEAD'],
    diffNumstat: ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=dirty', '--submodule=short', '--raw', '--numstat', '-z', '--merge-base', '<base>', '--'],
    diffFile: ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=dirty', '--submodule=short', '--merge-base', '<base>', '--', '<file>'],
    originUrl: ['remote', 'get-url', 'origin'],
    headCommit: ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
    originHeadCommit: ['ls-remote', '--exit-code', 'origin', 'HEAD'],
    commitPresent: ['rev-parse', '--verify', '--quiet', '<commit>^{commit}'],
    headContains: ['merge-base', '--is-ancestor', '<commit>', 'HEAD'],
    baseContains: ['merge-base', '--is-ancestor', '<commit>', '<base>'],
    branchStatus: ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignore-submodules=dirty'],
    recentCommits: ['log', '--no-ext-diff', '--no-textconv', '--no-color', '--no-show-signature', '-n', '5', '-z', '--format=%h%x1f%s%x1f%cI'],
    trackedFiles: ['ls-files', '-z', '--cached', '--deduplicate'],
    trackedModes: ['ls-files', '-z', '--format=%(objectmode) %(path)'],
    untrackedFiles: ['ls-files', '-z', '--others', '--exclude-standard'],
    ignoredFiles: ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'],
    includedFiles: ['ls-files', '-z', '--others', '--ignored', '--exclude-from=.worktreeinclude'],
    originPushUrl: ['remote', 'get-url', '--push', '--all', 'origin'],
    pushCommit: ['push', '--porcelain', '--no-recurse-submodules', '--', 'origin', '<commit>:refs/heads/<publishedBranch>'],
    originBranchTip: ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/<publishedBranch>^{commit}'],
    branchCommits: ['log', '--no-ext-diff', '--no-textconv', '--no-color', '--no-show-signature', '-n', '200', '-z', '--format=%s', '--end-of-options', '<base>..<commit>'],
    pushConfigKeys: ['config', '--show-scope', '--name-only', '-z', '--get-regexp', '^(credential\\..*|http\\..*proxy.*|remote\\..*\\.proxy|core\\.gitproxy)$'],
    repoCommandKeys: ['config', '--show-scope', '--name-only', '-z', '--get-regexp', '^(filter\\..*\\.(clean|smudge|process)|remote\\..*\\.uploadpack)$'],
  });
});

test('the keel update check only reads: one ls-remote of origin HEAD, with no credential helper like fetch, and one ancestry question about a full commit id', () => {
  const entries = Object.values(GIT_COMMAND_TABLE) as ReadonlyArray<readonly string[]>;
  assert.deepEqual(entries.filter((argv) => argv[0] === 'ls-remote'), [['ls-remote', '--exit-code', 'origin', 'HEAD']]);
  assert.deepEqual(entries.filter((argv) => argv[0] === 'merge-base'), [
    ['merge-base', '--is-ancestor', '<commit>', 'HEAD'],
    ['merge-base', '--is-ancestor', '<commit>', '<base>'],
  ]);
  assert.deepEqual(gitArgv('originHeadCommit'), ['-c', 'core.fsmonitor=false', '-c', 'credential.helper=', 'ls-remote', '--exit-code', 'origin', 'HEAD']);
  const commit = '0123456789abcdef0123456789abcdef01234567';
  assert.deepEqual(gitArgv('headContains', { commit }).slice(2), ['merge-base', '--is-ancestor', commit, 'HEAD']);
  for (const hostile of ['--all', '-a', 'HEAD', 'origin/main', commit.slice(1), `${commit}0`, commit.toUpperCase(), `${commit}\n`, '']) {
    assert.throws(() => gitArgv('headContains', { commit: hostile }), /refused/, hostile);
    assert.throws(() => gitArgv('commitPresent', { commit: hostile }), /refused/, hostile);
    assert.throws(() => gitArgv('baseContains', { commit: hostile, base: 'refs/remotes/origin/main' }), /refused/, hostile);
  }
  assert.deepEqual(gitArgv('baseContains', { commit, base: 'refs/remotes/origin/main' }).slice(2), ['merge-base', '--is-ancestor', commit, 'refs/remotes/origin/main']);
  for (const hostile of ['--all', '-a', '--fork-point', 'origin/main --all', 'a..b', '']) {
    assert.throws(() => gitArgv('baseContains', { commit, base: hostile }), /refused/, hostile);
  }
  assert.deepEqual(gitArgv('commitPresent', { commit }).slice(2), ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
});

test('the only remote entries read origin\'s fetch URL and push URL; nothing adds, removes or rewrites a remote', () => {
  const remoteEntries = Object.values(GIT_COMMAND_TABLE).filter((argv) => argv[0] === 'remote');
  assert.deepEqual(remoteEntries, [['remote', 'get-url', 'origin'], ['remote', 'get-url', '--push', '--all', 'origin']]);
  assert.deepEqual(gitArgv('originUrl'), ['-c', 'core.fsmonitor=false', 'remote', 'get-url', 'origin']);
});

test('the only worktree writes are add and remove, and neither forces; the remove of a gone folder is the same argv', () => {
  const worktreeEntries = Object.values(GIT_COMMAND_TABLE).filter((argv) => argv[0] === 'worktree');
  assert.deepEqual(worktreeEntries.map((argv) => argv[1]).sort(), ['add', 'list', 'remove', 'remove']);
  assert.deepEqual(GIT_COMMAND_TABLE.goneWorktreeRemove, GIT_COMMAND_TABLE.worktreeRemove);
  for (const argv of worktreeEntries) {
    assert.equal(argv.includes('--force' as never), false);
    assert.equal(argv.includes('-f' as never), false);
  }
});

const PARAMS = { branch: 'feat/login', publishedBranch: 'feat/login', path: '/repos/web-app-feat-login', base: 'origin/main', file: 'src/app.ts', commit: 'f'.repeat(40) };

test('every built argv disables fsmonitor first and uses an allowed subcommand after its config', () => {
  for (const name of Object.keys(GIT_COMMAND_TABLE) as GitCommandName[]) {
    const argv = gitArgv(name, PARAMS);
    const config: readonly string[] = GIT_COMMAND_CONFIG[name as keyof typeof GIT_COMMAND_CONFIG] ?? [];
    assert.deepEqual(argv.slice(0, 2), ['-c', 'core.fsmonitor=false'], name);
    assert.deepEqual(argv.slice(2, 2 + config.length), [...config], name);
    assert.ok((ALLOWED_GIT_SUBCOMMANDS as readonly string[]).includes(argv[2 + config.length] ?? ''), name);
  }
});

test('fetch runs with no credential helper, and a file diff reads its path literally', () => {
  assert.deepEqual(GIT_COMMAND_CONFIG, {
    fetchAll: ['-c', 'credential.helper='],
    originHeadCommit: ['-c', 'credential.helper='],
    worktreeAdd: ['-c', 'credential.helper='],
    diffNumstat: ['--no-optional-locks'], diffFile: ['--no-optional-locks', '--literal-pathspecs'],
    changedFiles: ['--no-optional-locks'],
    branchStatus: ['--no-optional-locks'],
    trackedFiles: ['--no-optional-locks'],
    trackedModes: ['--no-optional-locks'],
    untrackedFiles: ['--no-optional-locks'],
    ignoredFiles: ['--no-optional-locks'],
    includedFiles: ['--no-optional-locks'],
    pushCommit: ['-c', 'remote.origin.receivepack=git-receive-pack', '-c', 'push.followTags=false', '-c', 'push.pushOption='],
  });
  assert.deepEqual(gitArgv('fetchAll'), ['-c', 'core.fsmonitor=false', '-c', 'credential.helper=', 'fetch', '--all', '--quiet', '--no-recurse-submodules']);
});

test('a diff or log entry must turn off external diff and textconv, a diff or status entry must not look inside a submodule\'s files, a diff entry must show a moved submodule as its two commits only, and a fetch entry must not recurse into submodules', () => {
  assert.deepEqual(missingRequiredFlags(['diff', '--stat']), ['--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--submodule=short']);
  assert.deepEqual(missingRequiredFlags(['log', '--no-ext-diff', '--oneline']), ['--no-textconv']);
  assert.deepEqual(missingRequiredFlags(['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty']), ['--submodule=short']);
  assert.deepEqual(missingRequiredFlags(['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--submodule=short']), []);
  assert.deepEqual(missingRequiredFlags(['status', '--porcelain=v1']), ['--ignore-submodules=dirty']);
  assert.deepEqual(missingRequiredFlags(['status', '--porcelain=v1', '--ignore-submodules=all']), ['--ignore-submodules=dirty']);
  assert.deepEqual(missingRequiredFlags(['status', '--porcelain=v1', '--ignore-submodules=dirty']), []);
  assert.deepEqual(missingRequiredFlags(['fetch', '--all']), ['--no-recurse-submodules']);
  assert.deepEqual(missingRequiredFlags(['rev-parse', '--show-toplevel']), []);
  for (const argv of Object.values(GIT_COMMAND_TABLE)) assert.deepEqual(missingRequiredFlags(argv), [], argv.join(' '));
});

test('placeholders are filled only after the end of options', () => {
  assert.deepEqual(gitArgv('worktreeAdd', PARAMS), [
    '-c', 'core.fsmonitor=false', '-c', 'credential.helper=', 'worktree', 'add', '--no-track', '-b', 'feat/login', '--', '/repos/web-app-feat-login', 'origin/main',
  ]);
  assert.deepEqual(gitArgv('worktreeRemove', PARAMS), ['-c', 'core.fsmonitor=false', 'worktree', 'remove', '--', '/repos/web-app-feat-login']);
  assert.deepEqual(gitArgv('branchExists', PARAMS).slice(2), ['rev-parse', '--verify', '--quiet', 'refs/heads/feat/login']);
});

test('only the checkout of a new worktree gets ten minutes; every other git call is stopped after 60 seconds', () => {
  for (const name of Object.keys(GIT_COMMAND_TABLE) as GitCommandName[]) assert.equal(gitTimeLimitMs(name), name === 'worktreeAdd' ? 600_000 : 60_000, name);
});

test('git is started with the time limit of its command', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const started: Array<[string | undefined, number]> = [];
  const launch: GitLauncher = async (argv, _cwd, _env, _allowed, timeLimitMs) => {
    started.push([argv.find((argument) => argument === 'worktree' || argument === 'status'), timeLimitMs]);
    return { ok: true, stdout: '' };
  };
  await runGit('worktreeAdd', repo, box.env, PARAMS, launch);
  await runGit('changedFiles', repo, box.env, {}, launch);
  assert.deepEqual(started, [['worktree', 600_000], ['status', 60_000]]);
});

function failureOf(file: string, args: readonly string[], limits: { timeout: number; maxBuffer?: number }): Promise<ExecFileException> {
  return new Promise((resolve) => execFile(file, args, limits, (error) => resolve(error!)));
}

test('a git call stopped by its time limit names the limit instead of quoting a progress line; a call that failed or printed too much does not', async () => {
  const stopped = gitFailure(await failureOf('/bin/sleep', ['30'], { timeout: 50 }), 'partial', "Preparing worktree (new branch 'task-lfs')\n", 600_000);
  assert.ok(!stopped.ok);
  assert.equal(gitFailureLine(stopped), 'git was stopped after 600 s');
  assert.deepEqual([stopped.code, stopped.stdoutSoFar], [null, 'partial']);

  const failed = await failureOf('/bin/sh', ['-c', 'exit 3'], { timeout: 30_000 });
  assert.deepEqual(gitFailure(failed, '', 'fatal: no\n', 60_000), { ok: false, code: 3, stderr: 'fatal: no\n', stdoutSoFar: '' });
  const tooMuch = await failureOf('/bin/echo', ['x'.repeat(100)], { timeout: 30_000, maxBuffer: 10 });
  assert.deepEqual(gitFailure(tooMuch, '', '', 60_000), { ok: false, code: GIT_OUTPUT_LIMIT_CODE, stderr: '', stdoutSoFar: '' });
  const killedForOutput = Object.assign(new Error('stdout maxBuffer length exceeded'), { killed: true, code: GIT_OUTPUT_LIMIT_CODE });
  assert.deepEqual(gitFailure(killedForOutput, '', '', 60_000), { ok: false, code: GIT_OUTPUT_LIMIT_CODE, stderr: '', stdoutSoFar: '' });
});

test('push, merge and approve cannot be built', () => {
  for (const name of ['push', 'merge', 'approve', 'commit', 'reset', 'checkout', 'config', 'branch', 'toString', '__proto__']) {
    assert.throws(() => gitArgv(name as GitCommandName, PARAMS), /not in table/, name);
  }
});

test('hostile parameter values cannot add an option or force', () => {
  const hostileBranches = ['--force', '-f', '-D', 'a/-f', 'a..b', '.hidden', 'a//b', 'a.lock', 'refs/heads/x', 'a b', 'a;rm', ''];
  for (const branch of [...hostileBranches, '기능/로그인', 'fix/#123']) {
    assert.throws(() => gitArgv('worktreeAdd', { ...PARAMS, branch }), /refused/, branch);
  }
  for (const file of ['', '/etc/passwd', 'a\0b', 'x'.repeat(4097)]) {
    assert.throws(() => gitArgv('diffFile', { ...PARAMS, file }), /refused/, file);
  }
  for (const base of ['--force', '-f', '--upload-pack=x', 'origin/../x']) {
    assert.throws(() => gitArgv('worktreeAdd', { ...PARAMS, base }), /refused/, base);
  }
  for (const folder of ['--force', 'relative/dir', '/repos/../etc', '/', '/repos/x/']) {
    assert.throws(() => gitArgv('worktreeRemove', { path: folder }), /refused/, folder);
  }
  assert.throws(() => gitArgv('worktreeRemove', {}), /missing/);
});

test('no table entry carries a forcing, hook-skipping or command-running argument', () => {
  const forbidden = /^(push|merge|approve|--force.*|-f|--no-verify|--mirror|--all|--tags|--follow-tags|--delete|-d|--prune|-u|--set-upstream|\+.*|--upload-pack.*|--receive-pack.*|--exec.*|--output.*|--ext-diff|-c|--config.*|core\.hooksPath.*)$/;
  for (const [name, argv] of Object.entries(GIT_COMMAND_TABLE)) {
    for (const [index, token] of argv.entries()) {
      if (name === 'pushCommit' && index === 0) continue;
      if ((name === 'fetchAll' || name === 'originPushUrl') && token === '--all') continue;
      assert.doesNotMatch(token, forbidden, `${name}: ${token}`);
    }
  }
});

test('the one push entry sends one commit to one branch of origin: no force, no tags, no upstream, no other remote, and the repo cannot name the program origin runs', () => {
  const pushEntries = Object.entries(GIT_COMMAND_TABLE).filter(([, argv]) => argv[0] === 'push');
  assert.deepEqual(pushEntries, [['pushCommit', ['push', '--porcelain', '--no-recurse-submodules', '--', 'origin', '<commit>:refs/heads/<publishedBranch>']]]);
  const commit = '0123456789abcdef0123456789abcdef01234567';
  assert.deepEqual(gitArgv('pushCommit', { commit, publishedBranch: 'feat/login' }), [
    '-c', 'core.fsmonitor=false', '-c', 'remote.origin.receivepack=git-receive-pack', '-c', 'push.followTags=false', '-c', 'push.pushOption=',
    'push', '--porcelain', '--no-recurse-submodules', '--', 'origin', `${commit}:refs/heads/feat/login`,
  ]);
  for (const hostile of ['HEAD', '+' + commit, 'main', commit.slice(1), '--all', '']) assert.throws(() => gitArgv('pushCommit', { commit: hostile, publishedBranch: 'feat/login' }), /refused/, hostile);
  for (const hostile of ['--force', 'a:b', 'refs/heads/x', 'a b', '']) assert.throws(() => gitArgv('pushCommit', { commit, publishedBranch: hostile }), /refused/, hostile);
  assert.equal(gitArgv('pushCommit', { commit, publishedBranch: '+main' }).at(-1), `${commit}:refs/heads/+main`);
  assert.deepEqual(PUSH_HARDENING_CONFIG, GIT_HARDENING_CONFIG.slice(2));
  assert.deepEqual(GIT_HARDENING_CONFIG.slice(0, 2), ['-c', 'core.hooksPath=/dev/null']);
  assert.deepEqual(PUSH_ENV, { GIT_TERMINAL_PROMPT: '0' });
});

test('a file diff puts the file after the end of options and its pathspec magic is off', () => {
  assert.deepEqual(gitArgv('diffFile', { base: 'main', file: ':(glob)**' }), [
    '-c', 'core.fsmonitor=false', '--no-optional-locks', '--literal-pathspecs',
    'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=dirty', '--submodule=short', '--merge-base', 'main', '--', ':(glob)**',
  ]);
});

test('the two config entries list key names with their scope; nothing sets, unsets or edits a value', () => {
  const configEntries = Object.values(GIT_COMMAND_TABLE).filter((argv) => argv[0] === 'config');
  assert.deepEqual(configEntries, [GIT_COMMAND_TABLE.pushConfigKeys, GIT_COMMAND_TABLE.repoCommandKeys]);
  assert.deepEqual(GIT_COMMAND_TABLE.pushConfigKeys, ['config', '--show-scope', '--name-only', '-z', '--get-regexp', '^(credential\\..*|http\\..*proxy.*|remote\\..*\\.proxy|core\\.gitproxy)$']);
  assert.deepEqual(GIT_COMMAND_TABLE.repoCommandKeys.slice(0, 5), ['config', '--show-scope', '--name-only', '-z', '--get-regexp']);
});

test('the base parameter takes a branch named in any script and still refuses what git would read as an option', () => {
  const argv = gitArgv('worktreeAdd', { branch: 'feat-x', path: '/repos/web-app.worktrees/feat-x', base: 'refs/heads/기능/테스트' });
  assert.equal(argv.at(-1), 'refs/heads/기능/테스트');
  assert.equal(gitArgv('worktreeAdd', { branch: 'feat-x', path: '/repos/web-app.worktrees/feat-x', base: '기능/테스트' }).at(-1), '기능/테스트');
  for (const hostile of ['--upload-pack=x', '-x', 'a..b', 'a b']) {
    assert.throws(() => gitArgv('worktreeAdd', { branch: 'feat-x', path: '/repos/web-app.worktrees/feat-x', base: hostile }), /git parameter refused: base/, hostile);
  }
  assert.throws(() => gitArgv('worktreeAdd', { branch: '기능', path: '/repos/web-app.worktrees/feat-x', base: 'main' }), /git parameter refused: branch/);
});
