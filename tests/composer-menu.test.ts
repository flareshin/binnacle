import assert from 'node:assert/strict';
import test from 'node:test';
import { composerKeyAction } from '../src/renderer/chat/chatView.ts';
import { applyPick, commandDetail, commandInsert, composerTrigger, fileInsert, fileMenuNote, matchingCommands, matchingFiles, isWholeCommandTyped } from '../src/renderer/chat/composerMenu.ts';

const command = (name: string, description = '', argumentHint = '') => ({ name, description, argumentHint });

test('a slash opens the command menu only as the first character of the draft, up to the first space', () => {
  assert.deepEqual(composerTrigger('/', 1), { kind: 'command', query: '', start: 0, end: 1 });
  assert.deepEqual(composerTrigger('/comp', 5), { kind: 'command', query: 'comp', start: 0, end: 5 });
  assert.deepEqual(composerTrigger('/compact later', 4), { kind: 'command', query: 'com', start: 0, end: 4 });
  assert.equal(composerTrigger('/compact now', 12), null);
  assert.equal(composerTrigger('see /usr/bin', 12), null);
  assert.equal(composerTrigger(' /compact', 9), null);
});

test('an at sign opens the file menu at the start of a word, not inside an address, and the query runs to the caret', () => {
  assert.deepEqual(composerTrigger('@', 1), { kind: 'file', query: '', start: 0, end: 1 });
  assert.deepEqual(composerTrigger('read @src/ma', 12), { kind: 'file', query: 'src/ma', start: 5, end: 12 });
  assert.deepEqual(composerTrigger('read @src/main.ts please', 9), { kind: 'file', query: 'src', start: 5, end: 9 });
  assert.equal(composerTrigger('mail owner@example.com', 22), null);
  assert.equal(composerTrigger('read @src/main.ts ', 18), null);
  assert.equal(composerTrigger('read @"sp ace', 13), null);
});

test('commands that start with the typed text come before those that only contain it, and the list is capped', () => {
  const commands = [command('recompact'), command('compact'), command('Context'), command('clear'), command('cost')];
  assert.deepEqual(matchingCommands(commands, 'co').map((found) => found.name), ['compact', 'Context', 'cost', 'recompact']);
  assert.deepEqual(matchingCommands(commands, '').map((found) => found.name), ['recompact', 'compact', 'Context', 'clear', 'cost']);
  assert.deepEqual(matchingCommands(commands, 'c', 2).map((found) => found.name), ['compact', 'Context']);
  assert.deepEqual(matchingCommands(commands, 'zzz'), []);
});

test('files whose name starts with the typed text come before files whose path only contains it', () => {
  const files = ['docs/main-notes.md', 'src/domain/x.ts', 'src/main/index.ts', 'src/Main.tsx', 'README.md'];
  assert.deepEqual(matchingFiles(files, 'main'), ['docs/main-notes.md', 'src/Main.tsx', 'src/domain/x.ts', 'src/main/index.ts']);
  assert.deepEqual(matchingFiles(files, 'src/main'), ['src/main/index.ts', 'src/Main.tsx']);
  assert.deepEqual(matchingFiles(files, '', 2), ['docs/main-notes.md', 'src/domain/x.ts']);
  assert.deepEqual(matchingFiles(files, 'nothing'), []);
});

test('a pick replaces only the typed trigger and leaves the caret after the inserted text', () => {
  const commandTrigger = composerTrigger('/comp later', 5)!;
  assert.deepEqual(applyPick('/comp later', commandTrigger, commandInsert('compact')), { draft: '/compact  later', caret: 9 });
  const fileTrigger = composerTrigger('read @src/ma and go', 12)!;
  assert.deepEqual(applyPick('read @src/ma and go', fileTrigger, fileInsert('src/main/index.ts')), { draft: 'read @src/main/index.ts  and go', caret: 24 });
});

test('a path with a space is inserted quoted; a path that itself holds a quote is inserted as it is', () => {
  assert.equal(fileInsert('src/a.ts'), '@src/a.ts ');
  assert.equal(fileInsert('my docs/a b.md'), '@"my docs/a b.md" ');
  assert.equal(fileInsert('odd "name" x.md'), '@odd "name" x.md ');
});

test('the file menu says when it is still listing, failed, found nothing or searched a cut list', () => {
  assert.equal(fileMenuNote(null, 0), 'Listing files…');
  assert.equal(fileMenuNote({ kind: 'failed', error: 'git ls-files failed: not a repo' }, 0), 'Files not listed: git ls-files failed: not a repo');
  assert.equal(fileMenuNote({ kind: 'read', files: ['a'], truncated: false }, 0), 'No file matches');
  assert.equal(fileMenuNote({ kind: 'read', files: ['a'], truncated: false }, 1), null);
  const cutList = { kind: 'read' as const, files: Array.from({ length: 1234 }, (_, index) => `f${index}`), truncated: true };
  assert.equal(fileMenuNote(cutList, 1), "Only 1,234 of this worktree's files are searched");
  assert.equal(fileMenuNote(cutList, 0), "No file matches. Only 1,234 of this worktree's files are searched");
});

test('a command row shows its argument hint and description, skipping the empty one', () => {
  assert.equal(commandDetail(command('review', 'Review a diff', '<pr>')), '<pr> · Review a diff');
  assert.equal(commandDetail(command('clear', 'Clear the chat')), 'Clear the chat');
  assert.equal(commandDetail(command('x')), '');
});

test('with a menu open, arrows move, Enter and Tab pick and Escape closes; an IME key does none of it', () => {
  const key = (name: string, extra: Partial<{ shiftKey: boolean; isComposing: boolean; keyCode: number }> = {}) => ({ key: name, shiftKey: false, isComposing: false, keyCode: 0, ...extra });
  assert.equal(composerKeyAction(key('ArrowDown'), 'options'), 'menu-next');
  assert.equal(composerKeyAction(key('ArrowUp'), 'options'), 'menu-previous');
  assert.equal(composerKeyAction(key('Enter'), 'options'), 'menu-pick');
  assert.equal(composerKeyAction(key('Tab'), 'options'), 'menu-pick');
  assert.equal(composerKeyAction(key('Escape'), 'options'), 'menu-close');
  assert.equal(composerKeyAction(key('Enter', { shiftKey: true }), 'options'), 'newline');
  assert.equal(composerKeyAction(key('Tab', { shiftKey: true }), 'options'), 'none');
  assert.equal(composerKeyAction(key('Enter', { isComposing: true }), 'options'), 'none');
  assert.equal(composerKeyAction(key('ArrowDown', { keyCode: 229 }), 'options'), 'none');
  assert.equal(composerKeyAction(key('ArrowDown'), 'closed'), 'none');
  assert.equal(composerKeyAction(key('Escape'), 'closed'), 'none');
  assert.equal(composerKeyAction(key('Enter'), 'closed'), 'send');
  assert.equal(composerKeyAction(key('Escape'), 'note'), 'menu-close');
  assert.equal(composerKeyAction(key('Enter'), 'note'), 'send');
  assert.equal(composerKeyAction(key('ArrowDown'), 'note'), 'none');
  assert.equal(composerKeyAction(key('Escape', { isComposing: true }), 'note'), 'none');
});

test('Enter sends a command typed in full; a partly typed one is completed first', () => {
  assert.equal(isWholeCommandTyped('/compact', '/compact'), true);
  assert.equal(isWholeCommandTyped('  /compact ', '/compact'), true);
  assert.equal(isWholeCommandTyped('/comp', '/compact'), false);
  assert.equal(isWholeCommandTyped('/compact', '/compact-keeper'), false);
  assert.equal(isWholeCommandTyped('/compact', undefined), false);
});

test('a command typed in full is the first row of the menu, ahead of longer names that start the same way', () => {
  const named = (name: string) => ({ name, description: '', argumentHint: '' });
  assert.equal(matchingCommands([named('compact-keeper'), named('recompact'), named('compact')], 'compact')[0]!.name, 'compact');
});
