import assert from 'node:assert/strict';
import test from 'node:test';
import type { GitCommandName, GitResult } from '../src/main/git.ts';
import { BARE_REPOSITORY_ERROR } from '../src/shared/ipc.ts';
import { ProjectRegistry } from '../src/main/projects.ts';
import { parseWorktreePorcelain } from '../src/main/worktrees.ts';

const PORCELAIN = [
  'worktree /repos/web-app',
  'HEAD 1111111111111111111111111111111111111111',
  'branch refs/heads/main',
  '',
  'worktree /repos/web-app-feat',
  'HEAD 2222222222222222222222222222222222222222',
  'branch refs/heads/feat/login',
  'locked',
  '',
  'worktree /repos/web-app-detached',
  'HEAD 3333333333333333333333333333333333333333',
  'detached',
  '',
].join('\n');

test('porcelain output parses into worktrees with short branch names', () => {
  assert.deepEqual(parseWorktreePorcelain(PORCELAIN), [
    { path: '/repos/web-app', head: '1111111111111111111111111111111111111111', branch: 'main', bare: false, locked: false },
    { path: '/repos/web-app-feat', head: '2222222222222222222222222222222222222222', branch: 'feat/login', bare: false, locked: true },
    { path: '/repos/web-app-detached', head: '3333333333333333333333333333333333333333', branch: null, bare: false, locked: false },
  ]);
});

test('a bare entry is marked bare', () => {
  assert.deepEqual(parseWorktreePorcelain('worktree /repos/bare.git\nbare\n'), [
    { path: '/repos/bare.git', head: null, branch: null, bare: true, locked: false },
  ]);
});

test('a locked entry is marked locked, with or without a reason, and a branch or path that only starts with the word is not', () => {
  const entry = (lines: string[]) => parseWorktreePorcelain(['worktree /repos/held', 'HEAD 1111111111111111111111111111111111111111', ...lines, ''].join('\n'))[0]!.locked;
  assert.equal(entry(['branch refs/heads/held', 'locked']), true);
  assert.equal(entry(['branch refs/heads/held', 'locked on a portable disk']), true);
  assert.equal(entry(['branch refs/heads/held', 'locked "two\\nlines"']), true);
  assert.equal(entry(['branch refs/heads/locked']), false);
  assert.equal(entry(['branch refs/heads/held', 'lockedness']), false);
  assert.equal(entry(['branch refs/heads/held', 'prunable gitdir file points to non-existent location']), false);
});

test('only the locked worktree itself is refused, and a list git could not give refuses nothing', async () => {
  const { lockRefusal, LOCKED_WORKTREE_ERROR } = await import('../src/main/worktreeOps.ts');
  assert.equal(LOCKED_WORKTREE_ERROR, 'This worktree is locked. Unlock it with git worktree unlock, then remove it.');
  const listing = async () => ({ ok: true as const, stdout: PORCELAIN, stderr: '' });
  assert.deepEqual(await lockRefusal(listing as never, '/repos/web-app', '/repos/web-app-feat'), { ok: false, error: LOCKED_WORKTREE_ERROR });
  assert.equal(await lockRefusal(listing as never, '/repos/web-app', '/repos/web-app-detached'), null);
  assert.equal(await lockRefusal(listing as never, '/repos/web-app', '/repos/not-listed'), null);
  const failing = async () => ({ ok: false as const, stdout: PORCELAIN, stderr: 'fatal', code: 128 });
  assert.equal(await lockRefusal(failing as never, '/repos/web-app', '/repos/web-app-feat'), null);
  const asked: unknown[] = [];
  await lockRefusal((async (...args: unknown[]) => (asked.push(args), { ok: true, stdout: '', stderr: '' })) as never, '/repos/web-app', '/repos/web-app-feat');
  assert.deepEqual(asked, [['worktreeList', '/repos/web-app']]);
});

function fakeGit(responses: Partial<Record<GitCommandName, GitResult>>) {
  const calls: Array<[GitCommandName, string]> = [];
  const run = async (name: GitCommandName, cwd: string): Promise<GitResult> => {
    calls.push([name, cwd]);
    return responses[name] ?? { ok: false, code: 128, stderr: 'fatal' };
  };
  return { calls, run };
}

test('adding a folder resolves its toplevel, lists worktrees there and skips bare entries', async () => {
  const git = fakeGit({
    showToplevel: { ok: true, stdout: '/repos/web-app\n' },
    worktreeList: { ok: true, stdout: `${PORCELAIN}\nworktree /repos/bare.git\nbare\n` },
  });
  const registry = new ProjectRegistry(() => 'folder');
  const result = await registry.addFromFolder('/repos/web-app/src', git.run);
  assert.deepEqual(git.calls, [
    ['showToplevel', '/repos/web-app/src'],
    ['worktreeList', '/repos/web-app'],
    ['originHead', '/repos/web-app'],
  ]);
  assert.ok(result.ok);
  assert.equal(result.project.name, 'web-app');
  assert.deepEqual(
    result.project.worktrees.map((worktree) => worktree.path),
    ['/repos/web-app', '/repos/web-app-feat', '/repos/web-app-detached'],
  );
  const [first] = result.project.worktrees;
  assert.equal(registry.worktreePath(first!.id), '/repos/web-app');
  assert.equal(registry.worktreePath('w999'), null);
});

test('a folder that is no repository still says Not a git repository, after asking git whether it is a bare one and, when git reads it as a git directory, which checkout owns it', async () => {
  const registry = new ProjectRegistry(() => 'folder');
  const plain = fakeGit({});
  assert.deepEqual(await registry.addFromFolder('/tmp/plain', plain.run), { ok: false, error: 'Not a git repository', detail: '/tmp/plain' });
  assert.deepEqual(plain.calls, [
    ['showToplevel', '/tmp/plain'],
    ['isBareRepository', '/tmp/plain'],
  ]);
  const git = fakeGit({ isBareRepository: { ok: true, stdout: 'false\n' } });
  assert.deepEqual(await registry.addFromFolder('/tmp/plain', git.run), { ok: false, error: 'Not a git repository', detail: '/tmp/plain' });
  assert.deepEqual(git.calls, [
    ['showToplevel', '/tmp/plain'],
    ['isBareRepository', '/tmp/plain'],
    ['commonGitDir', '/tmp/plain'],
  ]);
  assert.deepEqual(await registry.addFromFolder('/tmp/plain', fakeGit({}).run), { ok: false, error: 'Not a git repository', detail: '/tmp/plain' });
  assert.equal(registry.views().length, 0);
});

test('a git directory is added as a checkout only when the checkout around it names that same git directory', async () => {
  const gitDirectoryIn = (ownersGitDir: GitResult) => async (name: GitCommandName, cwd: string): Promise<GitResult> => {
    if (name === 'showToplevel' && cwd === '/repos/outer') return { ok: true, stdout: '/repos/outer\n' };
    if (name === 'isBareRepository') return { ok: true, stdout: 'false\n' };
    if (name === 'commonGitDir' && cwd === '/repos/outer/stray-git-dir') return { ok: true, stdout: '/repos/outer/stray-git-dir\n' };
    if (name === 'commonGitDir' && cwd === '/repos/outer') return ownersGitDir;
    return { ok: false, code: 128, stderr: 'fatal' };
  };
  const refused = { ok: false, error: 'Not a git repository', detail: '/repos/outer/stray-git-dir' };
  const registry = new ProjectRegistry(() => 'folder');
  assert.deepEqual(await registry.addFromFolder('/repos/outer/stray-git-dir', gitDirectoryIn({ ok: true, stdout: '/repos/outer/.git\n' })), refused);
  assert.deepEqual(await registry.addFromFolder('/repos/outer/stray-git-dir', gitDirectoryIn({ ok: false, code: 128, stderr: 'fatal' })), refused);
  assert.equal(registry.views().length, 0);
});

test('a bare repository is told apart from a folder that is no repository, with a text that names the way out', async () => {
  const registry = new ProjectRegistry(() => 'folder');
  const git = fakeGit({ isBareRepository: { ok: true, stdout: 'true\n' } });
  assert.deepEqual(await registry.addFromFolder('/repos/web-app.git', git.run), { ok: false, error: BARE_REPOSITORY_ERROR });
  assert.equal(BARE_REPOSITORY_ERROR, 'This is a bare repository. binnacle needs a folder with checked-out files: add one of its worktree folders, or make one with git worktree add.');
  assert.equal(registry.views().length, 0);
});

test('a folder outside git is refused and a second add of the same root is refused', async () => {
  const registry = new ProjectRegistry(() => 'folder');
  assert.deepEqual(await registry.addFromFolder('/tmp/plain', fakeGit({}).run), { ok: false, error: 'Not a git repository', detail: '/tmp/plain' });

  const git = fakeGit({
    showToplevel: { ok: true, stdout: '/repos/web-app\n' },
    worktreeList: { ok: true, stdout: PORCELAIN },
  });
  const first = await registry.addFromFolder('/repos/web-app', git.run);
  assert.ok(first.ok);
  assert.deepEqual(await registry.addFromFolder('/repos/web-app/lib', git.run), { ok: false, error: 'Already added', detail: '/repos/web-app', projectId: first.project.id, worktreeId: first.project.worktrees[0]!.id });
  assert.equal(registry.views().length, 1);
});

test('returned project views are copies the caller cannot use to change the registry', async () => {
  const registry = new ProjectRegistry(() => 'folder');
  const git = fakeGit({ showToplevel: { ok: true, stdout: '/repos/a\n' }, worktreeList: { ok: true, stdout: 'worktree /repos/a\n' } });
  const result = await registry.addFromFolder('/repos/a', git.run);
  assert.ok(result.ok);
  result.project.worktrees[0]!.path = '/Users/owner/git/keel';
  assert.equal(registry.worktreePath(result.project.worktrees[0]!.id), '/repos/a');
});

test('a worktree whose HEAD commit is already in origin HEAD\'s branch is marked with that branch; the project folder, a detached worktree and a branch with commits of its own are not', async () => {
  const asked: Array<[GitCommandName, string, unknown]> = [];
  const merged = 'b'.repeat(40);
  const git = async (name: GitCommandName, cwd: string, params?: { commit?: string }): Promise<GitResult> => {
    asked.push([name, cwd, params]);
    if (name === 'showToplevel') return { ok: true, stdout: '/repos/web-app\n' };
    if (name === 'worktreeList') {
      return {
        ok: true,
        stdout: [
          `worktree /repos/web-app\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/main\n`,
          `worktree /repos/web-app-merged\nHEAD ${merged}\nbranch refs/heads/feat/merged\n`,
          `worktree /repos/web-app-open\nHEAD ${'c'.repeat(40)}\nbranch refs/heads/feat/open\n`,
          `worktree /repos/web-app-detached\nHEAD ${merged}\ndetached\n`,
        ].join('\n'),
      };
    }
    if (name === 'originHead') return { ok: true, stdout: 'origin/main\n' };
    if (name === 'baseContains') return params?.commit === merged ? { ok: true, stdout: '' } : { ok: false, code: 1, stderr: '' };
    return { ok: false, code: 128, stderr: 'fatal' };
  };
  const registry = new ProjectRegistry(() => 'folder');
  const added = await registry.addFromFolder('/repos/web-app', git);
  assert.ok(added.ok);
  assert.deepEqual(added.project.worktrees.map((worktree) => [worktree.branch, worktree.containedIn]), [['main', undefined], ['feat/merged', 'origin/main'], ['feat/open', undefined], [null, undefined]]);
  assert.deepEqual(asked.filter(([name]) => name === 'baseContains'), [
    ['baseContains', '/repos/web-app', { commit: merged, base: 'refs/remotes/origin/main' }],
    ['baseContains', '/repos/web-app', { commit: 'c'.repeat(40), base: 'refs/remotes/origin/main' }],
  ]);
});

test('with origin HEAD not set, or only the project folder checked out, no ancestry is asked and nothing is marked', async () => {
  const noOrigin = fakeGit({ showToplevel: { ok: true, stdout: '/repos/web-app\n' }, worktreeList: { ok: true, stdout: PORCELAIN } });
  const added = await new ProjectRegistry(() => 'folder').addFromFolder('/repos/web-app', noOrigin.run);
  assert.ok(added.ok);
  assert.deepEqual(added.project.worktrees.map((worktree) => worktree.containedIn), [undefined, undefined, undefined]);
  assert.deepEqual(noOrigin.calls.map(([name]) => name), ['showToplevel', 'worktreeList', 'originHead']);

  const alone = fakeGit({ showToplevel: { ok: true, stdout: '/repos/web-app\n' }, worktreeList: { ok: true, stdout: `worktree /repos/web-app\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/main\n` } });
  await new ProjectRegistry(() => 'folder').addFromFolder('/repos/web-app', alone.run);
  assert.deepEqual(alone.calls.map(([name]) => name), ['showToplevel', 'worktreeList']);
});

test('adding a folder keeps the toplevel as the project root when the first listed entry is a bare repository or the listing fails', async () => {
  const bareFirst = fakeGit({ showToplevel: { ok: true, stdout: '/repos/web-app\n' }, worktreeList: { ok: true, stdout: `worktree /repos/bare.git\nbare\n\n${PORCELAIN}` } });
  const added = await new ProjectRegistry(() => 'folder').addFromFolder('/repos/web-app', bareFirst.run);
  assert.ok(added.ok);
  assert.equal(added.project.root, '/repos/web-app');

  const failing = fakeGit({ showToplevel: { ok: true, stdout: '/repos/web-app\n' }, worktreeList: { ok: false, code: 128, stderr: 'fatal' } });
  assert.deepEqual(await new ProjectRegistry(() => 'folder').addFromFolder('/repos/web-app', failing.run), { ok: false, error: 'Git failed', detail: '/repos/web-app' });
  assert.deepEqual(failing.calls, [['showToplevel', '/repos/web-app'], ['worktreeList', '/repos/web-app']]);

  const gitDirFirst = `worktree /repos/store.git\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/main\n`;
  const separate = async (name: GitCommandName, cwd: string): Promise<GitResult> => {
    if (name === 'showToplevel') return cwd === '/repos/work' ? { ok: true, stdout: '/repos/work\n' } : { ok: false, code: 128, stderr: 'fatal: this operation must be run in a work tree' };
    return name === 'worktreeList' ? { ok: true, stdout: gitDirFirst } : { ok: false, code: 128, stderr: 'fatal' };
  };
  const apart = await new ProjectRegistry(() => 'folder').addFromFolder('/repos/work', separate);
  assert.ok(apart.ok);
  assert.equal(apart.project.root, '/repos/work');
});
