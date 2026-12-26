import assert from 'node:assert/strict';
import test from 'node:test';
import { changesIn, wholeEditFrom, type CodexChange } from '../src/main/codex/codexChanges.ts';
import { fileEditText } from '../src/renderer/chat/fileEditView.ts';

const CWD = '/repo/wt';
const UPDATE: CodexChange = { path: '/repo/wt/a.txt', kind: 'update', movePath: null, diff: '@@ -2,3 +2,3 @@\n l1\n-l2\n+-- L2\n l3\n@@ -29,2 +29,2 @@\n l28\n-l29\n\\ No newline at end of file\n+L29\n' };

const textOf = (changes: readonly CodexChange[], existing: readonly string[] = []) => {
  const edit = wholeEditFrom(changes, CWD, new Set(existing));
  return edit === null ? null : fileEditText(edit).split('\n');
};

test('the changes codex announces are read whole, and one it words differently makes the list unreadable', () => {
  const raw = { path: '/repo/wt/a.txt', diff: 'x\n' };
  assert.deepEqual(changesIn([{ ...raw, kind: { type: 'update', move_path: '/repo/wt/b.txt' } }, { ...raw, kind: { type: 'delete' } }]), [
    { ...raw, kind: 'update', movePath: '/repo/wt/b.txt' },
    { ...raw, kind: 'delete', movePath: null },
  ]);
  const good = { ...raw, kind: { type: 'add' } };
  const unreadable: unknown[] = [undefined, [], [null], [good, { ...raw, kind: { type: 'chmod' } }], [{ ...good, diff: undefined }], [{ ...good, path: 5 }], [{ ...raw, kind: { type: 'add', move_path: '/x' } }], [{ ...raw, kind: { type: 'update', move_path: 5 } }], [{ ...raw, kind: 'add' }]];
  for (const value of unreadable) assert.equal(changesIn(value), null, JSON.stringify(value));
});

test('each part of an update is drawn under the file and place it changes, with the sign of each line', () => {
  assert.deepEqual(textOf([UPDATE]), [
    'a.txt',
    'On one side of this change the file has no line break at its end.',
    '',
    'Update a.txt @@ -2,3 +2,3 @@',
    ' l1',
    '-l2',
    '+-- L2',
    ' l3',
    'Update a.txt @@ -29,2 +29,2 @@',
    ' l28',
    '-l29',
    '+L29',
  ]);
});

test('an added, a replaced, a deleted and a moved file each say so, and a move names where it goes', () => {
  const moved = { path: '/repo/wt/m.txt', kind: 'update', movePath: '/repo/wt/sub/m2.txt', diff: '@@ -1,2 +1,2 @@\n-p\n+P\n q\n\n\nMoved to: /repo/wt/sub/m2.txt' } as const;
  const changes: CodexChange[] = [{ path: '/repo/wt/n.txt', kind: 'add', movePath: null, diff: 'new\n' }, { path: '/repo/wt/ex.txt', kind: 'add', movePath: null, diff: '' }, { path: '/repo/wt/d.txt', kind: 'delete', movePath: null, diff: 'x\n\n' }, moved];
  assert.deepEqual(textOf(changes, ['/repo/wt/ex.txt'])?.slice(2), [
    'Add n.txt', '+new',
    'Replace all of ex.txt', '(no lines)',
    'Delete d.txt', '-x', '-',
    'Update m.txt and move it to sub/m2.txt @@ -1,2 +1,2 @@', '-p', '+P', ' q',
  ]);
  assert.match(textOf([{ ...moved, diff: `\n\nMoved to: ${moved.movePath}` }], [moved.movePath])?.join('\n') ?? '', /move it over the existing sub\/m2\.txt/);
});

test('a file outside the worktree keeps its full path, and a hidden character is marked', () => {
  assert.equal(textOf([{ ...UPDATE, path: '/etc/hosts' }])?.[0], '/etc/hosts');
  assert.ok(textOf([{ path: '/repo/wt/a.txt', kind: 'add', movePath: null, diff: 'a\u202eb\n' }])?.includes('+a[U+202E]b'));
});

test('a change that cannot be drawn whole is not drawn at all', () => {
  assert.equal(textOf([{ ...UPDATE, diff: 'l1\n' }]), null);
  assert.equal(textOf([{ ...UPDATE, diff: '@@ -1 +1 @@\nl1\n' }]), null);
  assert.equal(textOf([{ ...UPDATE, diff: '@@ -1 +1 @@\n+a\n\nMoved to: /elsewhere' }]), null);
  const lines = (count: number): CodexChange => ({ path: '/repo/wt/n.txt', kind: 'add', movePath: null, diff: 'x\n'.repeat(count) });
  assert.notEqual(textOf([lines(199)]), null);
  assert.equal(textOf([lines(200)]), null);
  assert.equal(textOf([lines(150), lines(150)]), null);
  assert.equal(textOf([{ ...lines(0), diff: 'x'.repeat(512 * 1024 + 1) }]), null);
});
