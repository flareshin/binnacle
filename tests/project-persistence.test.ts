import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { folderPresence, type GitCommandName, type GitResult } from '../src/main/git.ts';
import { ProjectRegistry } from '../src/main/projects.ts';
import { ProjectStore, parseProjectRoots } from '../src/main/projectStore.ts';
import { BARE_REPOSITORY_ERROR } from '../src/shared/ipc.ts';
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

  const first = new ProjectRegistry(folderPresence);
  const added = await first.addFromFolder(repo, box.git);
  assert.ok(added.ok);
  new ProjectStore(dir).save(first.roots());

  const loaded = new ProjectStore(dir).load();
  assert.ok(loaded.ok);
  const second = new ProjectRegistry(folderPresence);
  const plain = path.join(box.dir, 'plain');
  mkdirSync(plain);
  for (const root of [...loaded.roots, path.join(box.dir, 'gone'), plain]) await second.restore(root, box.git);
  const views = second.views();
  assert.deepEqual(views.map((view) => [view.root, view.problem, view.worktrees.length]), [
    [repo, null, 1],
    [path.join(box.dir, 'gone'), 'The folder is not there', 0],
    [plain, 'Not a git repository', 0],
  ]);
});

test('a linked worktree folder, or a folder inside one, adds the repository under its main checkout and is refused once that is added', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const linked = path.join(box.dir, 'web-app-feat');
  box.fixtureGit(repo, 'worktree', 'add', '-b', 'feat', linked);
  mkdirSync(path.join(linked, 'src'));

  const registry = new ProjectRegistry(folderPresence);
  const added = await registry.addFromFolder(path.join(linked, 'src'), box.git);
  assert.ok(added.ok);
  assert.equal(added.project.root, repo);
  assert.deepEqual(added.project.worktrees.map((worktree) => worktree.path), [repo, linked]);
  assert.equal(registry.locate(added.project.worktrees[0]!.id)?.isMain, true);
  assert.equal(registry.locate(added.project.worktrees[1]!.id)?.isMain, false);
  assert.deepEqual(await registry.addFromFolder(linked, box.git), { ok: false, error: 'Already added', detail: repo, projectId: added.project.id, worktreeId: added.project.worktrees[1]!.id }, 'the linked worktree that was picked');
  assert.deepEqual(await registry.addFromFolder(path.join(linked, 'src'), box.git), { ok: false, error: 'Already added', detail: repo, projectId: added.project.id, worktreeId: added.project.worktrees[1]!.id }, 'a folder inside it');
  assert.deepEqual(await registry.addFromFolder(repo, box.git), { ok: false, error: 'Already added', detail: repo, projectId: added.project.id, worktreeId: added.project.worktrees[0]!.id });
});

test('a submodule checkout is added under its own folder, not the git directory git lists first, and re-reads without a problem', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const inner = box.initRepo('inner');
  const outer = box.initRepo('outer');
  box.fixtureGit(outer, '-c', 'protocol.file.allow=always', 'submodule', 'add', inner, 'inner');
  const checkout = path.join(outer, 'inner');

  const registry = new ProjectRegistry(folderPresence);
  const added = await registry.addFromFolder(checkout, box.git);
  assert.ok(added.ok);
  assert.equal(added.project.root, checkout);
  assert.deepEqual(added.project.worktrees.map((worktree) => worktree.path), [checkout]);
  assert.equal(registry.locate(added.project.worktrees[0]!.id)?.isMain, true);
  assert.equal(await registry.refresh(added.project.id, box.git), true);
  assert.equal(registry.project(added.project.id)?.problem, null);

  const linked = path.join(box.dir, 'inner-feat');
  box.fixtureGit(checkout, 'worktree', 'add', '-b', 'feat', linked);
  assert.deepEqual(await registry.addFromFolder(linked, box.git), { ok: false, error: 'Already added', detail: checkout, projectId: added.project.id });
  assert.equal(await registry.refresh(added.project.id, box.git), true);
  assert.deepEqual(registry.project(added.project.id)?.worktrees.map((worktree) => worktree.path), [checkout, linked]);
});

test('a re-read of a project whose folder went away keeps its worktrees and says the folder is not there', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const registry = new ProjectRegistry(folderPresence);
  const added = await registry.addFromFolder(repo, box.git);
  assert.ok(added.ok);
  rmSync(repo, { recursive: true, force: true });
  assert.equal(await registry.refresh(added.project.id, box.git), false);
  assert.deepEqual(registry.views().map((view) => [view.problem, view.worktrees.map((worktree) => worktree.id)]), [['The folder is not there', added.project.worktrees.map((worktree) => worktree.id)]]);
  assert.equal(registry.views()[0]!.worktrees[0]!.folderGone, true);
});

test('a worktree whose folder is not there is marked folder gone at each read, and the mark leaves once the folder is back', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const feat = path.join(box.dir, 'web-app-feat');
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'feat', feat);
  const registry = new ProjectRegistry(folderPresence);
  const added = await registry.addFromFolder(repo, box.git);
  assert.ok(added.ok);
  const marks = () => registry.views()[0]!.worktrees.map((worktree) => [worktree.path, worktree.folderGone ?? false, worktree.unlisted ?? false]);
  assert.deepEqual(marks(), [[repo, false, false], [feat, false, false]]);

  rmSync(feat, { recursive: true, force: true });
  assert.equal(await registry.refresh(added.project.id, box.git), true);
  assert.deepEqual(marks(), [[repo, false, false], [feat, true, false]]);

  mkdirSync(feat);
  await registry.refresh(added.project.id, box.git);
  assert.deepEqual(marks(), [[repo, false, false], [feat, false, false]]);
});

test('a row git no longer lists whose folder is also gone carries both marks, and a folder that cannot be read is not called gone', async () => {
  const presence = new Map<string, 'folder' | 'gone' | 'unreadable'>([['/repos/a', 'folder'], ['/repos/a-feat', 'gone'], ['/repos/a-locked', 'unreadable']]);
  const registry = new ProjectRegistry((folder) => presence.get(folder) ?? 'folder');
  let listing = 'worktree /repos/a\n\nworktree /repos/a-feat\nbranch refs/heads/feat\n\nworktree /repos/a-locked\nbranch refs/heads/locked\n\n';
  const git = async (name: GitCommandName): Promise<GitResult> => (name === 'showToplevel' ? { ok: true, stdout: '/repos/a\n' } : { ok: true, stdout: listing });
  const added = await registry.addFromFolder('/repos/a', git);
  assert.ok(added.ok);
  assert.deepEqual(added.project.worktrees.map((worktree) => worktree.folderGone ?? false), [false, true, false]);

  listing = 'worktree /repos/a\n\n';
  await registry.refresh(added.project.id, git, () => true);
  assert.deepEqual(registry.views()[0]!.worktrees.map((worktree) => [worktree.path, worktree.unlisted ?? false, worktree.folderGone ?? false]), [['/repos/a', false, false], ['/repos/a-feat', true, true], ['/repos/a-locked', true, false]]);
});

function fakeGit(responses: Partial<Record<GitCommandName, GitResult>>) {
  return async (name: GitCommandName): Promise<GitResult> => responses[name] ?? { ok: false, code: 128, stderr: 'fatal' };
}

test('a re-read keeps "Not a git repository" for a folder that is no repository, and lists nothing from a repository around it', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const plain = path.join(box.dir, 'plain');
  mkdirSync(plain);
  const repo = box.initRepo('outer');
  const inner = path.join(repo, 'inner');
  mkdirSync(inner);
  const registry = new ProjectRegistry(folderPresence);
  const restoredPlain = await registry.restore(plain, box.git);
  const restoredInner = await registry.restore(inner, box.git);
  assert.equal(await registry.refresh(restoredPlain.id, box.git), false);
  assert.equal(await registry.refresh(restoredInner.id, box.git), false);
  assert.deepEqual(registry.views().map((view) => [view.problem, view.worktrees.length]), [['Not a git repository', 0], ['Not a git repository', 0]]);
});

function latch(): { opened: Promise<void>; open: () => void } {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

function gitHeldInContainment(firstPaths: readonly string[]) {
  const state = { paths: firstPaths, holdNext: false, worktreeListReads: 0 };
  const held = latch();
  const released = latch();
  const git = async (name: GitCommandName): Promise<GitResult> => {
    if (name === 'showToplevel') return { ok: true, stdout: '/repos/a\n' };
    if (name === 'originHead') return { ok: true, stdout: 'origin/main\n' };
    if (name === 'worktreeList') {
      state.worktreeListReads += 1;
      return { ok: true, stdout: state.paths.map((folder) => `worktree ${folder}\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/${path.basename(folder)}\n`).join('\n') };
    }
    if (state.holdNext) {
      state.holdNext = false;
      held.open();
      await released.opened;
    }
    return { ok: false, code: 1, stderr: '' };
  };
  return { state, git, held: held.opened, release: released.open };
}

test('two re-reads that overlap give a new worktree one id, also while the first still asks which branches origin contains', async () => {
  const registry = new ProjectRegistry(() => 'folder');
  const { state, git, held, release } = gitHeldInContainment(['/repos/a', '/repos/a-old']);
  const added = await registry.addFromFolder('/repos/a', git);
  assert.ok(added.ok);
  const newRow = () => registry.views()[0]!.worktrees.find((worktree) => worktree.path === '/repos/a-new');

  state.paths = ['/repos/a', '/repos/a-old', '/repos/a-new'];
  state.holdNext = true;
  const first = registry.refresh(added.project.id, git);
  await held;
  const second = registry.refresh(added.project.id, git);
  release();
  assert.equal(await first, true);
  const idAfterFirst = newRow()?.id;
  assert.notEqual(idAfterFirst, undefined);
  assert.equal(await second, true);
  assert.equal(newRow()?.id, idAfterFirst);
});

test('a re-read that listed the worktrees before one was added does not drop it from the list a later re-read gave', async () => {
  const registry = new ProjectRegistry(() => 'folder');
  const { state, git, held, release } = gitHeldInContainment(['/repos/a', '/repos/a-old']);
  const added = await registry.addFromFolder('/repos/a', git);
  assert.ok(added.ok);

  state.holdNext = true;
  const older = registry.refresh(added.project.id, git);
  await held;
  state.paths = ['/repos/a', '/repos/a-old', '/repos/a-new'];
  const newer = registry.refresh(added.project.id, git);
  await nextTurn();
  release();
  assert.deepEqual(await Promise.all([older, newer]), [true, true]);
  assert.deepEqual(registry.views()[0]!.worktrees.map((worktree) => worktree.path), ['/repos/a', '/repos/a-old', '/repos/a-new']);
});

test('a re-read that waited still runs after the one before it threw, and reads nothing once its project was removed', async () => {
  const registry = new ProjectRegistry(() => 'folder');
  const { state, git, held, release } = gitHeldInContainment(['/repos/a', '/repos/a-old']);
  const added = await registry.addFromFolder('/repos/a', git);
  assert.ok(added.ok);
  const throwing = async (): Promise<GitResult> => {
    throw new Error('git runner failed');
  };
  const thrown = registry.refresh(added.project.id, throwing);
  const afterThrown = registry.refresh(added.project.id, git);
  await assert.rejects(thrown, /git runner failed/);
  assert.equal(await afterThrown, true);

  state.holdNext = true;
  const reading = registry.refresh(added.project.id, git);
  await held;
  const waiting = registry.refresh(added.project.id, git);
  const readsBefore = state.worktreeListReads;
  registry.remove(added.project.id);
  release();
  await reading;
  assert.equal(await waiting, false);
  assert.equal(state.worktreeListReads, readsBefore);
});

test('refreshing keeps worktree ids by path and removing a project drops only it', async () => {
  const registry = new ProjectRegistry(() => 'folder');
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

test('a linked worktree added while the main checkout folder cannot be read keeps the listing as git gave it, with no second row at the project root', async () => {
  const listing = `worktree /repos/main-gone\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/main\n\nworktree /repos/wt\nHEAD ${'b'.repeat(40)}\nbranch refs/heads/feat\n`;
  const git = async (name: GitCommandName, cwd: string): Promise<GitResult> => {
    if (name === 'showToplevel') return cwd === '/repos/main-gone' ? { ok: false, code: 128, stderr: 'fatal' } : { ok: true, stdout: '/repos/wt\n' };
    if (name === 'worktreeList') return { ok: true, stdout: listing };
    return { ok: false, code: 128, stderr: 'fatal' };
  };
  const registry = new ProjectRegistry(folderPresence);
  const added = await registry.addFromFolder('/repos/wt', git);
  assert.equal(added.ok, true);
  if (!added.ok) return;
  assert.equal(added.project.root, '/repos/wt');
  assert.deepEqual(added.project.worktrees.map((worktree) => worktree.path), ['/repos/main-gone', '/repos/wt']);
});

test('a listing with no worktree entry gives the project no rows', async () => {
  const git = async (name: GitCommandName): Promise<GitResult> => {
    if (name === 'showToplevel') return { ok: true, stdout: '/repos/empty\n' };
    if (name === 'worktreeList') return { ok: true, stdout: '' };
    return { ok: false, code: 128, stderr: 'fatal' };
  };
  const added = await new ProjectRegistry(folderPresence).addFromFolder('/repos/empty', git);
  assert.equal(added.ok, true);
  if (added.ok) assert.deepEqual(added.project.worktrees, []);
});

test('real git: a bare repository is refused with its own text, a folder inside it too, and one of its worktree folders is added', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const source = box.initRepo('source');
  const bare = path.join(box.dir, 'web-app.git');
  box.fixtureGit(box.dir, 'clone', '-q', '--bare', source, bare);
  const linked = path.join(box.dir, 'web-app-main');
  box.fixtureGit(bare, 'worktree', 'add', '-q', linked, 'main');
  const plain = path.join(box.dir, 'plain');
  mkdirSync(plain);

  const registry = new ProjectRegistry(folderPresence);
  assert.deepEqual(await registry.addFromFolder(bare, box.git), { ok: false, error: BARE_REPOSITORY_ERROR });
  assert.deepEqual(await registry.addFromFolder(path.join(bare, 'refs'), box.git), { ok: false, error: BARE_REPOSITORY_ERROR });
  assert.deepEqual(await registry.addFromFolder(plain, box.git), { ok: false, error: 'Not a git repository', detail: plain });
  assert.equal(registry.views().length, 0);
  const added = await registry.addFromFolder(linked, box.git);
  assert.ok(added.ok);
});

test('real git: a repository\'s own .git folder or a folder deeper inside it adds the checkout that owns it, a submodule\'s git directory its checkout, and a folder git cannot tie to one checkout keeps Not a git repository', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('web-app');
  const linked = path.join(box.dir, 'web-app-feat');
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'feat', linked);
  const inner = box.initRepo('inner');
  box.fixtureGit(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', inner, 'inner');
  const separateGitDir = path.join(box.dir, 'separate.git');
  const separate = path.join(box.dir, 'separate');
  box.fixtureGit(box.dir, 'init', '-q', '--separate-git-dir', separateGitDir, separate);

  const deeper = await new ProjectRegistry(folderPresence).addFromFolder(path.join(repo, '.git', 'refs'), box.git);
  assert.ok(deeper.ok);
  assert.equal(deeper.project.root, repo);

  const registry = new ProjectRegistry(folderPresence);
  const added = await registry.addFromFolder(path.join(repo, '.git'), box.git);
  assert.ok(added.ok);
  assert.equal(added.project.root, repo);
  assert.deepEqual(added.project.worktrees.map((worktree) => worktree.path), [repo, linked]);
  const mainCheckout = { ok: false, error: 'Already added', detail: repo, projectId: added.project.id, worktreeId: added.project.worktrees[0]!.id };
  assert.deepEqual(await registry.addFromFolder(path.join(repo, '.git'), box.git), mainCheckout);

  for (const folder of [path.join(repo, '.git', 'refs'), path.join(repo, '.git', 'refs', 'heads'), path.join(repo, '.git', 'worktrees', 'web-app-feat')]) {
    assert.deepEqual(await registry.addFromFolder(folder, box.git), mainCheckout, folder);
  }
  assert.deepEqual(await registry.addFromFolder(separateGitDir, box.git), { ok: false, error: 'Not a git repository', detail: separateGitDir });
  assert.equal(registry.views().length, 1);
  const submodule = await registry.addFromFolder(path.join(repo, '.git', 'modules', 'inner'), box.git);
  assert.ok(submodule.ok, 'git names the submodule checkout as the top level of its git directory');
  assert.equal(submodule.project.root, path.join(repo, 'inner'));
});
