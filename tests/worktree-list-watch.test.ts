import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ProjectRegistry } from '../src/main/projects.ts';
import { folderWatchOver, WORKTREE_CHANGE_SETTLE_MS, WorktreeListWatch, type FolderWatch } from '../src/main/worktreeListWatch.ts';

const RETRY_MS = 5000;

interface WatchedFolder {
  entryChanged(entryName: string | null): void;
  fail(): void;
  closed: boolean;
}

function watchBox(options: { folders: string[]; unwatchable?: string[] }) {
  const folders = new Set(options.folders);
  const watched = new Map<string, WatchedFolder>();
  const timers: { run: () => void; delayMs: number; cleared: boolean }[] = [];
  const rereadAnswers: boolean[] = [];
  let rereads = 0;
  let finishReread: ((reread: boolean) => void) | null = null;
  const watch = new WorktreeListWatch({
    isFolder: (folder) => folders.has(folder),
    watchFolder: (folder, onEntryChanged, onFailed) => {
      if (options.unwatchable?.includes(folder)) return null;
      const entry: WatchedFolder = { entryChanged: onEntryChanged, fail: onFailed, closed: false };
      watched.set(folder, entry);
      const handle: FolderWatch = {
        close: () => {
          entry.closed = true;
        },
      };
      return handle;
    },
    timer: {
      set: (run, delayMs) => {
        const timer = { run, delayMs, cleared: false };
        timers.push(timer);
        return timer;
      },
      clear: (handle) => {
        (handle as { cleared: boolean }).cleared = true;
      },
    },
    reread: () => {
      rereads += 1;
      const answer = rereadAnswers.shift();
      if (answer !== undefined) return Promise.resolve(answer);
      return new Promise<boolean>((resolve) => {
        finishReread = resolve;
      });
    },
    rereadRetryMs: RETRY_MS,
  });
  return {
    watch,
    folders,
    watched,
    rereadAnswers,
    rereads: () => rereads,
    finishReread: (reread: boolean) => finishReread?.(reread),
    pendingTimers: () => timers.filter((timer) => !timer.cleared).map((timer) => timer.delayMs),
    fireTimer: async () => {
      const timer = timers.find((candidate) => !candidate.cleared);
      assert.ok(timer, 'a timer is pending');
      timer.cleared = true;
      timer.run();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test('a linked worktree added or removed under a project rereads the worktree list once the burst settles', async () => {
  const box = watchBox({ folders: ['/repos/web/.git', '/repos/web/.git/worktrees'] });
  box.rereadAnswers.push(true);
  box.watch.watchRoots(['/repos/web']);
  assert.deepEqual([...box.watched.keys()], ['/repos/web/.git', '/repos/web/.git/worktrees']);

  box.watched.get('/repos/web/.git/worktrees')!.entryChanged('feat');
  box.watched.get('/repos/web/.git/worktrees')!.entryChanged('feat');
  assert.deepEqual(box.pendingTimers(), [WORKTREE_CHANGE_SETTLE_MS], 'two events in a burst leave one timer');
  assert.equal(box.rereads(), 0);
  await box.fireTimer();
  assert.equal(box.rereads(), 1);
  assert.deepEqual(box.pendingTimers(), []);
});

test('other entries of the git folder do not reread: only its worktrees entry does', async () => {
  const box = watchBox({ folders: ['/repos/web/.git', '/repos/web/.git/worktrees'] });
  box.watch.watchRoots(['/repos/web']);
  for (const entryName of ['index', 'index.lock', 'HEAD', 'FETCH_HEAD', null]) box.watched.get('/repos/web/.git')!.entryChanged(entryName);
  assert.deepEqual(box.pendingTimers(), []);
});

test("a project's first linked worktree is seen, and its worktrees folder is followed from then on", async () => {
  const box = watchBox({ folders: ['/repos/web/.git'] });
  box.rereadAnswers.push(true, true);
  box.watch.watchRoots(['/repos/web']);
  assert.deepEqual([...box.watched.keys()], ['/repos/web/.git']);

  box.folders.add('/repos/web/.git/worktrees');
  box.watched.get('/repos/web/.git')!.entryChanged('worktrees');
  assert.deepEqual(box.pendingTimers(), [WORKTREE_CHANGE_SETTLE_MS]);
  await box.fireTimer();
  assert.equal(box.rereads(), 1);

  box.watched.get('/repos/web/.git/worktrees')!.entryChanged('second');
  await box.fireTimer();
  assert.equal(box.rereads(), 2);

  box.folders.delete('/repos/web/.git/worktrees');
  const followed = box.watched.get('/repos/web/.git/worktrees')!;
  box.watched.get('/repos/web/.git')!.entryChanged('worktrees');
  assert.equal(followed.closed, true, 'the last linked worktree was removed and git deleted the folder');
  assert.deepEqual(box.pendingTimers(), [WORKTREE_CHANGE_SETTLE_MS]);
});

test('a reread refused for coming too soon after the last one is tried again after the interval', async () => {
  const box = watchBox({ folders: ['/repos/web/.git', '/repos/web/.git/worktrees'] });
  box.rereadAnswers.push(false, true);
  box.watch.watchRoots(['/repos/web']);
  box.watched.get('/repos/web/.git/worktrees')!.entryChanged('feat');
  await box.fireTimer();
  assert.equal(box.rereads(), 1);
  assert.deepEqual(box.pendingTimers(), [RETRY_MS]);
  await box.fireTimer();
  assert.equal(box.rereads(), 2);
  assert.deepEqual(box.pendingTimers(), []);
});

test('a change that arrives while a reread is running rereads once more after it, never two at a time', async () => {
  const box = watchBox({ folders: ['/repos/web/.git', '/repos/web/.git/worktrees'] });
  box.watch.watchRoots(['/repos/web']);
  box.watched.get('/repos/web/.git/worktrees')!.entryChanged('feat');
  await box.fireTimer();
  assert.equal(box.rereads(), 1);

  box.watched.get('/repos/web/.git/worktrees')!.entryChanged('second');
  await box.fireTimer();
  assert.equal(box.rereads(), 1, 'the first reread has not answered yet');
  assert.deepEqual(box.pendingTimers(), []);

  box.rereadAnswers.push(true);
  box.finishReread(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(box.pendingTimers(), [WORKTREE_CHANGE_SETTLE_MS]);
  await box.fireTimer();
  assert.equal(box.rereads(), 2);
  assert.deepEqual(box.pendingTimers(), [], 'nothing changed during the second reread');
});

test('watches follow the project list: a removed project is closed, a kept one is not opened twice, and close stops everything', async () => {
  const box = watchBox({ folders: ['/repos/web/.git', '/repos/web/.git/worktrees', '/repos/api/.git'] });
  box.watch.watchRoots(['/repos/web', '/repos/api']);
  const web = box.watched.get('/repos/web/.git')!;
  const webLinked = box.watched.get('/repos/web/.git/worktrees')!;
  const api = box.watched.get('/repos/api/.git')!;

  box.watch.watchRoots(['/repos/api']);
  assert.deepEqual([web.closed, webLinked.closed, api.closed], [true, true, false]);
  assert.equal(box.watched.get('/repos/api/.git'), api, 'the kept project keeps its watch');

  box.watch.watchRoots(['/repos/api', '/repos/web']);
  assert.notEqual(box.watched.get('/repos/web/.git'), web, 'a project added again gets a new watch');
  assert.equal(box.watched.get('/repos/web/.git')!.closed, false);

  box.watched.get('/repos/api/.git')!.entryChanged('worktrees');
  assert.deepEqual(box.pendingTimers(), [WORKTREE_CHANGE_SETTLE_MS]);
  box.watch.close();
  assert.equal(api.closed, true);
  assert.deepEqual(box.pendingTimers(), [], 'the pending reread is cancelled');
});

test('a project whose .git is not a folder, or cannot be watched, is left to the window-focus reread', async () => {
  const submodule = watchBox({ folders: [] });
  submodule.watch.watchRoots(['/repos/outer/sub']);
  assert.deepEqual([...submodule.watched.keys()], []);

  const refused = watchBox({ folders: ['/repos/web/.git', '/repos/web/.git/worktrees'], unwatchable: ['/repos/web/.git'] });
  refused.watch.watchRoots(['/repos/web']);
  assert.deepEqual([...refused.watched.keys()], []);
});

test('a watch that fails is dropped: the git folder with its worktrees folder, the worktrees folder alone until git remakes it', async () => {
  const box = watchBox({ folders: ['/repos/web/.git', '/repos/web/.git/worktrees'] });
  box.watch.watchRoots(['/repos/web']);
  const linked = box.watched.get('/repos/web/.git/worktrees')!;
  linked.fail();
  box.watched.delete('/repos/web/.git/worktrees');
  box.watched.get('/repos/web/.git')!.entryChanged('worktrees');
  assert.ok(box.watched.get('/repos/web/.git/worktrees'), 'followed again at the next change of the entry');

  const gitFolder = box.watched.get('/repos/web/.git')!;
  const followed = box.watched.get('/repos/web/.git/worktrees')!;
  gitFolder.fail();
  assert.deepEqual([gitFolder.closed, followed.closed], [true, true]);
  box.watched.clear();
  box.watch.watchRoots(['/repos/web']);
  assert.deepEqual([...box.watched.keys()], ['/repos/web/.git', '/repos/web/.git/worktrees'], 'the next project list change watches it again');
});

test('the disk watch passes entry names on, logs and closes on an error, and answers null when the folder cannot be watched', () => {
  const logged: unknown[] = [];
  const log = (event: string, fields: Record<string, unknown>) => logged.push([event, fields]);
  let listener: ((eventType: string, entryName: string | Buffer | null) => void) | null = null;
  let onError: ((error: Error) => void) | null = null;
  let closed = 0;
  const watchFolder = folderWatchOver((_folder, entryListener) => {
    listener = entryListener;
    return {
      close: () => {
        closed += 1;
      },
      on: (_event, errorListener) => {
        onError = errorListener;
      },
    };
  }, log);
  const names: (string | null)[] = [];
  let failed = 0;
  const handle = watchFolder(
    '/repos/web/.git',
    (entryName) => names.push(entryName),
    () => {
      failed += 1;
    },
  );
  assert.ok(handle);
  listener!('rename', 'worktrees');
  listener!('change', Buffer.from('worktrees'));
  listener!('rename', null);
  assert.deepEqual(names, ['worktrees', null, null]);

  onError!(new Error('EPERM'));
  assert.deepEqual([closed, failed], [1, 1]);
  assert.deepEqual(logged, [['worktrees.watch_failed', { folder: '/repos/web/.git', message: 'EPERM' }]]);
  handle.close();
  assert.equal(closed, 2, 'the handle given back is the disk watcher');

  const refused = folderWatchOver(() => {
    throw new Error('ENOENT');
  }, log);
  assert.equal(refused('/gone', () => undefined, () => undefined), null);
  assert.deepEqual(logged[1], ['worktrees.watch_failed', { folder: '/gone', message: 'ENOENT' }]);
});

test('the registry announces its project folders when one is added, restored or removed, and the main process watches them', async () => {
  const announced: string[][] = [];
  const registry = new ProjectRegistry(
    () => 'folder',
    (roots) => announced.push([...roots]),
  );
  const git = async (operation: string, cwd: string) =>
    operation === 'showToplevel' ? { ok: true as const, stdout: `${cwd}\n`, stderr: '' } : { ok: true as const, stdout: `worktree ${cwd}\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main\n\n`, stderr: '' };
  const added = await registry.addFromFolder('/repos/web', git as never);
  assert.ok(added.ok);
  await registry.restore('/repos/api', git as never);
  registry.remove(added.project.id);
  assert.deepEqual(announced, [['/repos/web'], ['/repos/web', '/repos/api'], ['/repos/api']]);

  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes("    reread: () => controller.rereadProjects('worktree_folder_changed'),\n    rereadRetryMs: PROJECTS_REREAD_MIN_INTERVAL_MS,\n"));
  assert.ok(main.includes('  const projects = new ProjectRegistry(folderPresence, (roots) => worktreeListWatch.watchRoots(roots));\n'));
  assert.ok(main.includes("  app.on('will-quit', () => worktreeListWatch.close());\n"));
});
