import assert from 'node:assert/strict';
import test from 'node:test';
import { DIFF_NOTE_MAX_LINES, chatForDiffNote, diffNote, draftWithNote, notedLines, NO_CHAT_FOR_NOTE_TIP, NO_LINES_SELECTED_TIP, addToChatTip, hasSelectedDiffLines, OTHER_FILES_LEFT_OUT, selectedDiffNote } from '../src/renderer/state/diffNote.ts';
import type { SessionView } from '../src/shared/ipc.ts';

const line = (className: string, oldNumber: string, newNumber: string, text: string) => ({ className, dataset: { old: oldNumber, new: newNumber }, textContent: text });

test('the selected diff lines are read from the drawn rows: kind from the class, numbers from the row, text as drawn', () => {
  assert.deepEqual(notedLines([line('diff-line line-context', '4', '4', ' const a = 1;'), line('diff-line line-deleted', '5', '', '-old();'), line('diff-line line-added', '', '5', '+fresh();')]), [
    { oldNumber: 4, newNumber: 4, text: ' const a = 1;' },
    { oldNumber: 5, newNumber: null, text: '-old();' },
    { oldNumber: null, newNumber: 5, text: '+fresh();' },
  ]);
});

test('a note names the file and its new line range, and quotes the lines as a diff block; deleted-only lines are named as old lines', () => {
  const lines = [
    { oldNumber: 4, newNumber: 4, text: ' const a = 1;' },
    { oldNumber: 5, newNumber: null, text: '-old();' },
    { oldNumber: null, newNumber: 5, text: '+fresh();' },
  ];
  assert.equal(diffNote('src/a.ts', lines), 'In `src/a.ts`, lines 4-5:\n```diff\n const a = 1;\n-old();\n+fresh();\n```\n');
  assert.equal(diffNote('src/a.ts', [lines[2]!]), 'In `src/a.ts`, line 5:\n```diff\n+fresh();\n```\n');
  assert.equal(diffNote('src/a.ts', [lines[1]!]), 'In `src/a.ts`, old line 5:\n```diff\n-old();\n```\n');
  assert.equal(diffNote('src/a.ts', [{ oldNumber: null, newNumber: null, text: '@@ -1 +1 @@' }]), 'In `src/a.ts`:\n```diff\n@@ -1 +1 @@\n```\n');
  assert.equal(diffNote('src/a.ts', []), null);
});

test('a long selection is cut to the first lines and says how many were left out; a line holding a code fence gets a longer fence', () => {
  const many = Array.from({ length: DIFF_NOTE_MAX_LINES + 3 }, (_, index) => ({ oldNumber: null, newNumber: index + 1, text: `+line ${index + 1}` }));
  const note = diffNote('big.txt', many)!;
  assert.ok(note.startsWith(`In \`big.txt\`, lines 1-${DIFF_NOTE_MAX_LINES} (3 more selected lines left out):\n`));
  assert.equal(note.split('\n').filter((text) => text.startsWith('+line')).length, DIFF_NOTE_MAX_LINES);
  assert.equal(diffNote('a.md', [{ oldNumber: null, newNumber: 1, text: '+```ts' }]), 'In `a.md`, line 1:\n````diff\n+```ts\n````\n');
});

test('a note goes after what is already typed, on its own paragraph, and never replaces it', () => {
  assert.equal(draftWithNote('', 'NOTE\n'), 'NOTE\n');
  assert.equal(draftWithNote('why this?', 'NOTE\n'), 'why this?\n\nNOTE\n');
  assert.equal(draftWithNote('why this?\n\n', 'NOTE\n'), 'why this?\n\nNOTE\n');
});

const session = (id: string, kind: SessionView['kind'], worktreeId: string, phase: 'working' | 'waiting' | 'ended' | 'open'): SessionView =>
  ({ id, kind, worktreeId, label: id, state: phase === 'ended' ? { phase, exitCode: 0 } : phase === 'waiting' ? { phase, estimated: false } : { phase } }) as SessionView;

test('the note goes to the chat on screen when it is a live chat of the worktree, else to the last live chat there; never to a terminal, a shell, an ended chat or another worktree', () => {
  const sessions = [session('c1', 'chat', 'w1', 'waiting'), session('t1', 'terminal', 'w1', 'working'), session('c2', 'chat', 'w1', 'working'), session('c3', 'chat', 'w1', 'ended'), session('c9', 'chat', 'w2', 'waiting'), session('s1', 'shell', 'w1', 'open')];
  assert.equal(chatForDiffNote(sessions, 'w1', 'c1'), 'c1');
  assert.equal(chatForDiffNote(sessions, 'w1', 't1'), 'c2');
  assert.equal(chatForDiffNote(sessions, 'w1', 'c3'), 'c2');
  assert.equal(chatForDiffNote(sessions, 'w2', null), 'c9');
  assert.equal(chatForDiffNote(sessions, 'w3', null), null);
  assert.equal(chatForDiffNote(sessions, null, 'c1'), null);
});

test('the button says why it is off: no live chat first, then no selected lines', () => {
  assert.equal(addToChatTip(false, true), NO_CHAT_FOR_NOTE_TIP);
  assert.equal(addToChatTip(true, false), NO_LINES_SELECTED_TIP);
  assert.equal(addToChatTip(false, false), NO_CHAT_FOR_NOTE_TIP);
  assert.equal(addToChatTip(true, true), 'Put the selected diff lines in the chat box as a note. Nothing is sent until you press Send.');
});

function drawnFile(path: string, lines: Array<{ new: string; text: string; selected: boolean }>, selected: boolean) {
  const rows = lines.map((line) => ({ dataset: { new: line.new }, textContent: line.text, selected: line.selected }));
  return { dataset: { path }, selected, querySelectorAll: () => rows };
}

function drawnSelection(files: Array<ReturnType<typeof drawnFile>>, inDrawer = true) {
  const queries: string[] = [];
  const range = { commonAncestorContainer: 'ancestor', intersectsNode: (node: { selected: boolean }) => node.selected };
  const selection = { isCollapsed: false, rangeCount: 1, getRangeAt: () => range };
  const drawer = {
    contains: () => inDrawer,
    querySelectorAll: (selector: string) => {
      queries.push(selector);
      return files;
    },
  };
  return { selection: selection as never, drawer: drawer as never, queries };
}

test('the selection is read from the first file it touches, wherever it started; a selection that runs into a second file says only the first is quoted', () => {
  const login = drawnFile('src/login.ts', [{ new: '4', text: '+const a = 1;', selected: false }, { new: '5', text: '+const b = 2;', selected: true }], true);
  const other = drawnFile('src/other.ts', [{ new: '1', text: '+x', selected: true }], true);
  const untouched = drawnFile('src/untouched.ts', [{ new: '1', text: '+y', selected: false }], false);

  const one = drawnSelection([untouched, login]);
  assert.equal(selectedDiffNote(one.selection, one.drawer), 'In `src/login.ts`, line 5:\n```diff\n+const b = 2;\n```\n');
  assert.equal(hasSelectedDiffLines(one.selection, one.drawer), true);

  const two = drawnSelection([login, other]);
  assert.equal(selectedDiffNote(two.selection, two.drawer), `In \`src/login.ts\`, line 5:\n\`\`\`diff\n+const b = 2;\n\`\`\`\n${OTHER_FILES_LEFT_OUT}\n`);
});

test('a selection outside the diff drawer, a collapsed one and one touching no file are not diff lines, and none of them reads the files', () => {
  const login = drawnFile('src/login.ts', [{ new: '5', text: '+b', selected: true }], true);
  const outside = drawnSelection([login], false);
  assert.equal(hasSelectedDiffLines(outside.selection, outside.drawer), false);
  assert.equal(selectedDiffNote(outside.selection, outside.drawer), null);
  assert.deepEqual(outside.queries, []);

  const inside = drawnSelection([login]);
  assert.equal(hasSelectedDiffLines({ isCollapsed: true, rangeCount: 1 } as never, inside.drawer), false);
  assert.equal(hasSelectedDiffLines(null, inside.drawer), false);
  assert.deepEqual(inside.queries, []);

  const none = drawnSelection([drawnFile('src/a.ts', [], false)]);
  assert.equal(hasSelectedDiffLines(none.selection, none.drawer), false);
});

test('a visible Codex receives the selection instead of a background Claude', () => {
  const chats = [session('x', 'codex', 'w1', 'waiting'), session('c', 'chat', 'w1', 'waiting')];
  assert.equal(chatForDiffNote(chats, 'w1', 'x'), 'x');
});
