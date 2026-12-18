import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DiffReader } from '../src/main/diff.ts';
import type { DiffFile, DiffSummary, FileDiff } from '../src/shared/diff.ts';
import { scanOverlaps, type Target } from '../src/renderer/state/overlaps.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

const target = (worktreeId: string, projectId = 'p'): Target => ({ worktreeId, name: worktreeId, projectId, projectName: 'app', folderGone: false });
const rows = [target('a'), target('b')];
const active = () => false;
const file: DiffFile = { path: 'a.ts', stage: 'unstaged', change: 'diffed', binary: false, deletion: false, added: 1, deleted: 1, bodyStamp: '1' };
const summary = (files: DiffFile[]): DiffSummary => ({ kind: 'read', base: 'main', files, added: 1, deleted: 1 });
function lines(body: string[], path = file.path): FileDiff {
  return { kind: 'lines', path, lines: body, totalLines: body.length, limit: null, notShown: { added: 0, deleted: 0 } };
}

test('two Git worktrees distinguish edits to different lines, divergent edits, identical edits, insertions, deletions and new files', async t => {
  const box = gitSandbox();
  t.after(box.cleanup);
  const root = box.initRepo('app');
  for (const name of ['different', 'same', 'identical', 'insert', 'remove']) box.commitFile(root, name, 'one\ntwo\nthree\n');
  for (const { worktreeId: id } of rows) {
    const dir = join(box.dir, id);
    box.fixtureGit(root, 'worktree', 'add', '-b', id, dir);
    writeFileSync(join(dir, 'different'), id === 'a' ? 'a\ntwo\nthree\n' : 'one\ntwo\nb\n');
    writeFileSync(join(dir, 'same'), 'one\n' + id + '\nthree\n');
    writeFileSync(join(dir, 'identical'), 'one\nboth\nthree\n');
    writeFileSync(join(dir, 'insert'), 'one\n' + id + '\ntwo\nthree\n');
    writeFileSync(join(dir, 'new'), id);
    if (id === 'a') box.fixtureGit(dir, 'rm', 'remove');
    else writeFileSync(join(dir, 'remove'), 'other\n');
  }
  const reader = new DiffReader(box.git, id => ({ worktreePath: join(box.dir, id), projectRoot: root, mainBranch: 'main', recordedBase: 'refs/heads/main' }));
  const result = await scanOverlaps(rows, { diffSummary: reader.summary.bind(reader), diffFile: reader.file.bind(reader) }, active);
  assert.deepEqual(result.unavailable, []);
  assert.deepEqual(result.overlaps.map(item => [item.path, item.risk, item.partial]), [
    ['insert', 'after line 1', false], ['new', 'new file', false], ['remove', 'delete vs edit', false],
    ['same', 'line 2', false], ['different', null, false], ['identical', null, false],
  ]);
});

test('a shared name in a different project or two entries from one worktree never form a pair', async () => {
  const reads: string[] = [];
  const result = await scanOverlaps([...rows, target('c', 'other')], {
    diffSummary: async id => {
      reads.push(id);
      return summary(id === 'b' ? [] : [file, { ...file, change: 'untracked' }]);
    },
    diffFile: async () => { throw Error('unexpected'); },
  }, active);
  assert.deepEqual(reads, ['a', 'b']);
  assert.deepEqual(result, { overlaps: [], unavailable: [] });
});

test('partial scans distinguish missing worktrees, failed inventories, binary files, unavailable patches and different bases', async () => {
  const targets = [...rows, target('error'), target('failed'), { ...target('gone'), folderGone: true }];
  const result = await scanOverlaps(targets, {
    diffSummary: async id => {
      if (id === 'error') throw Error();
      if (id === 'failed') return { kind: 'failed', base: null, error: 'no branch' };
      return summary([file, { ...file, path: 'binary', binary: true }, { ...file, path: 'missing' }, { ...file, path: 'cut' }]);
    },
    diffFile: async (id, path) => {
      if (path === 'missing') throw Error();
      if (path === 'cut') return { kind: 'lines', path, lines: ['+one'], totalLines: 2, limit: 'preview', notShown: { added: 1, deleted: 0 } };
      return lines(['index ' + id.repeat(7) + '..1212121', '@@ -1 +1 @@', '-old', '+' + id], path);
    },
  }, active);
  assert.deepEqual(result.unavailable.map(item => item.name), ['error', 'failed', 'gone']);
  assert.equal(result.overlaps.length, 4);
  for (const item of result.overlaps) {
    assert.equal(item.partial, true);
    assert.equal(item.risk, null);
  }
});

test('scan cancellation stops new reads and the patch budget leaves the remaining paths visible', async () => {
  let reads = 0;
  const api = {
    diffSummary: async () => {
      reads++;
      return summary(Array.from({ length: 31 }, (_, i) => ({ ...file, path: String(i), change: 'untracked' })));
    },
    diffFile: async (id: string, path: string) => {
      reads++;
      return lines(['@@ -0,0 +1 @@', '+' + id], path);
    },
  };
  await scanOverlaps(rows, api, () => reads > 0);
  assert.equal(reads, 1);
  reads = 0;
  const result = await scanOverlaps(rows, api, active);
  assert.equal(reads, 62);
  assert.equal(result.overlaps.length, 31);
  assert.deepEqual(result.overlaps.filter(item => item.partial).map(item => item.path), ['30']);
});
