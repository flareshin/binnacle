import assert from 'node:assert/strict';
import test from 'node:test';
import type { GitCommandName, GitResult } from '../src/main/git.ts';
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
    { path: '/repos/web-app', head: '1111111111111111111111111111111111111111', branch: 'main', bare: false },
    { path: '/repos/web-app-feat', head: '2222222222222222222222222222222222222222', branch: 'feat/login', bare: false },
    { path: '/repos/web-app-detached', head: '3333333333333333333333333333333333333333', branch: null, bare: false },
  ]);
});

test('a bare entry is marked bare', () => {
  assert.deepEqual(parseWorktreePorcelain('worktree /repos/bare.git\nbare\n'), [
    { path: '/repos/bare.git', head: null, branch: null, bare: true },
  ]);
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

test('a folder outside git is refused and a second add of the same root is refused', async () => {
  const registry = new ProjectRegistry(() => 'folder');
  assert.deepEqual(await registry.addFromFolder('/tmp/plain', fakeGit({}).run), { ok: false, error: 'Not a git repository', detail: '/tmp/plain' });

  const git = fakeGit({
    showToplevel: { ok: true, stdout: '/repos/web-app\n' },
    worktreeList: { ok: true, stdout: PORCELAIN },
  });
  const first = await registry.addFromFolder('/repos/web-app', git.run);
  assert.ok(first.ok);
  assert.deepEqual(await registry.addFromFolder('/repos/web-app/lib', git.run), { ok: false, error: 'Already added', detail: '/repos/web-app', projectId: first.project.id });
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
