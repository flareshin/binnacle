import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { GitCommandName, GitResult } from '../src/main/git.ts';
import { ProjectRegistry } from '../src/main/projects.ts';
import { ProjectStore, parseProjectRoots } from '../src/main/projectStore.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

function tempDir(t: test.TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the store keeps only project roots and reloads them', (t) => {
  const dir = tempDir(t);
  const store = new ProjectStore(dir);
  assert.deepEqual(store.load(), { ok: true, roots: [] });
  store.save(['/repos/a', '/repos/b']);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'projects.json'), 'utf8')), {
    version: 1,
    projects: [{ root: '/repos/a' }, { root: '/repos/b' }],
  });
  assert.deepEqual(new ProjectStore(dir).load(), { ok: true, roots: ['/repos/a', '/repos/b'] });
});

test('a stored file with commands, env or relative paths is refused whole', (t) => {
  assert.equal(parseProjectRoots({ version: 1, projects: [{ root: '/a', command: 'sh' }] }), null);
  assert.equal(parseProjectRoots({ version: 1, projects: [{ root: '/a', env: { PATH: '/x' } }] }), null);
  assert.equal(parseProjectRoots({ version: 1, projects: [{ root: 'relative' }] }), null);
  assert.equal(parseProjectRoots({ version: 2, projects: [] }), null);
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'projects.json'), '{ broken');
  assert.equal(new ProjectStore(dir).load().ok, false);
});

test('projects survive a restart through the store, and a vanished repo is kept with its problem', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const dir = tempDir(t);

  const first = new ProjectRegistry();
  const added = await first.addFromFolder(repo, box.git);
  assert.ok(added.ok);
  new ProjectStore(dir).save(first.roots());

  const loaded = new ProjectStore(dir).load();
  assert.ok(loaded.ok);
  const second = new ProjectRegistry();
  for (const root of [...loaded.roots, path.join(box.dir, 'gone')]) await second.restore(root, box.git);
  const views = second.views();
  assert.deepEqual(views.map((view) => [view.root, view.problem, view.worktrees.length]), [
    [repo, null, 1],
    [path.join(box.dir, 'gone'), 'Not a git repository', 0],
  ]);
});

function fakeGit(responses: Partial<Record<GitCommandName, GitResult>>) {
  return async (name: GitCommandName): Promise<GitResult> => responses[name] ?? { ok: false, code: 128, stderr: 'fatal' };
}

test('refreshing keeps worktree ids by path and removing a project drops only it', async () => {
  const registry = new ProjectRegistry();
  let listing = 'worktree /repos/a\n\n';
  const git = async (name: GitCommandName) =>
    name === 'showToplevel' ? ({ ok: true, stdout: '/repos/a\n' } as const) : ({ ok: true, stdout: listing } as const);
  const added = await registry.addFromFolder('/repos/a', git);
  assert.ok(added.ok);
  const mainId = added.project.worktrees[0]!.id;
  listing = 'worktree /repos/a\n\nworktree /repos/a-feat\nbranch refs/heads/feat\n\n';
  assert.equal(await registry.refresh(added.project.id, git), true);
  const worktrees = registry.views()[0]!.worktrees;
  assert.equal(worktrees[0]!.id, mainId);
  assert.equal(registry.locate(worktrees[1]!.id)?.isMain, false);
  assert.equal(registry.locate(mainId)?.isMain, true);

  await registry.addFromFolder('/repos/b', fakeGit({ showToplevel: { ok: true, stdout: '/repos/b\n' }, worktreeList: { ok: true, stdout: 'worktree /repos/b\n' } }));
  assert.equal(registry.remove(added.project.id)?.root, '/repos/a');
  assert.deepEqual(registry.roots(), ['/repos/b']);
  assert.equal(registry.locate(mainId), null);
});
