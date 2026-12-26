import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { historyItems } from '../src/main/chat/chatHistory.ts';
import { fileEditFrom, permissionInputPreview, toolCallItem } from '../src/main/chat/chatItems.ts';
import { fileEditText } from '../src/renderer/chat/fileEditView.ts';
import { FILE_EDIT_PREVIEW_LINES } from '../src/shared/fileEdit.ts';
import { MAX_TOOL_TEXT_CHARS, type ChatItem } from '../src/shared/chat.ts';
import type { FileEdit } from '../src/shared/fileEdit.ts';
import { holdsUnseen, plainShownText } from '../src/shared/shownText.ts';
import { chatHarness, flush } from './helpers/fakeChat.ts';
import { importTsx } from './helpers/renderTsx.ts';

const CSS = readFileSync(path.resolve(import.meta.dirname, '../src/renderer/styles/app.css'), 'utf8');
const { ChatCard } = await importTsx<{ ChatCard: FunctionComponent<Record<string, unknown>> }>('src/renderer/chat/ChatCards.tsx');
const NO_ACTIONS = { permission: () => {}, answer: () => {}, showFull: () => {} };
const NO_VIEW = { openCalls: new Set<string>(), toggleCall: () => {}, findHit: null, answerDrafts: new Map<string, string[]>(), setAnswerDraft: () => {} };
const OPEN_CALL = { ...NO_VIEW, openCalls: new Set(['t1']) };

function renderCard(item: ChatItem, view: Record<string, unknown> = NO_VIEW): string {
  return renderToStaticMarkup(createElement(ChatCard, { item, actions: NO_ACTIONS, view, readOnly: false }));
}

function callOf(tool: string, input: Record<string, unknown>): Extract<ChatItem, { kind: 'tool_call' }> {
  return toolCallItem({ kind: 'tool_use', toolUseId: 't1', tool, input });
}

function permissionOf(tool: string, input: Record<string, unknown>): Extract<ChatItem, { kind: 'permission' }> {
  const edit = fileEditFrom(tool, input);
  return { kind: 'permission', id: 'p1', tool, target: String(input.file_path), detail: null, input: permissionInputPreview(input), ...(edit !== null && { edit }), allowSession: true, resolution: null };
}

function diffRows(markup: string): Array<{ kind: string; text: string }> {
  return [...markup.matchAll(/<div class="chat-edit-line (line-[a-z]+)">([^<]*)<\/div>/g)].map((match) => ({ kind: match[1]!, text: match[2]! }));
}

function cssRule(selector: string): string {
  const start = CSS.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `no CSS rule ${selector}`);
  return CSS.slice(start, CSS.indexOf('}', start));
}

const EDIT = { file_path: '/repo/src/a.ts', old_string: 'one\ntwo\nthree', new_string: 'one\nTWO\nthree' };

test('an Edit becomes the file path and a line diff: unchanged lines as context, the old line removed and the new line added', () => {
  const shown = (text: string) => [{ kind: 'text', text }];
  assert.deepEqual(fileEditFrom('Edit', EDIT), {
    path: shown('/repo/src/a.ts'),
    notes: [],
    hunks: [
      {
        replaceAll: false,
        lines: [
          { kind: 'context', text: shown('one') },
          { kind: 'removed', text: shown('two') },
          { kind: 'added', text: shown('TWO') },
          { kind: 'context', text: shown('three') },
        ],
      },
    ],
  });
  const markup = renderCard(callOf('Edit', EDIT), OPEN_CALL);
  assert.match(markup, /<p class="chat-edit-path mono">\/repo\/src\/a\.ts<\/p>/);
  assert.ok(markup.indexOf('chat-edit-path') < markup.indexOf('chat-edit-line'), 'the path is drawn above the lines');
  assert.match(cssRule('.chat-edit-line'), /white-space: pre;/, 'the sign and indentation keep their spaces');
  assert.deepEqual(diffRows(markup), [
    { kind: 'line-context', text: ' one' },
    { kind: 'line-deleted', text: '-two' },
    { kind: 'line-added', text: '+TWO' },
    { kind: 'line-context', text: ' three' },
  ]);
});

test('an Edit that replaces every occurrence and a MultiEdit say so above their lines', () => {
  const replaceAll = renderCard(callOf('Edit', { ...EDIT, replace_all: true }), OPEN_CALL);
  assert.equal(diffRows(replaceAll)[0]?.text, 'replaces every occurrence');
  const multi = callOf('MultiEdit', { file_path: '/repo/b.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd', replace_all: true }] });
  assert.deepEqual(diffRows(renderCard(multi, OPEN_CALL)), [
    { kind: 'line-hunk', text: 'edit 1 of 2' },
    { kind: 'line-deleted', text: '-a' },
    { kind: 'line-added', text: '+b' },
    { kind: 'line-hunk', text: 'edit 2 of 2 · replaces every occurrence' },
    { kind: 'line-deleted', text: '-c' },
    { kind: 'line-added', text: '+d' },
  ]);
});

test('a Write reads as every line added, with a note that the current file is not in the input', () => {
  const markup = renderCard(callOf('Write', { file_path: '/repo/new.md', content: '# Title\n\nbody' }), OPEN_CALL);
  assert.deepEqual(diffRows(markup), [
    { kind: 'line-added', text: '+# Title' },
    { kind: 'line-added', text: '+' },
    { kind: 'line-added', text: '+body' },
  ]);
  assert.match(markup, /Writes the whole file: every line below is new content, and the current file, if any, is not in the input\./);
});

test('a NotebookEdit names the cell it replaces or inserts after, and a delete keeps the raw input', () => {
  const notes = (input: Record<string, unknown>) => fileEditFrom('NotebookEdit', input)?.notes.map((note) => note.map((part) => (part.kind === 'text' ? part.text : part.codePoint)).join(''));
  assert.deepEqual(notes({ notebook_path: '/repo/n.ipynb', cell_id: 'c1', new_source: 'x = 1' }), ['Replaces the source of cell c1.', 'The old source of the cell is not in the input.']);
  assert.deepEqual(notes({ notebook_path: '/repo/n.ipynb', cell_id: 'c1', new_source: 'x = 1', cell_type: 'code' })?.[0], 'Replaces the source of cell c1 as a code cell.');
  assert.deepEqual(notes({ notebook_path: '/repo/n.ipynb', new_source: '# Notes', cell_type: 'markdown', edit_mode: 'insert' }), ['Inserts a new markdown cell at the start of the notebook.']);
  assert.equal(fileEditFrom('NotebookEdit', { notebook_path: '/repo/n.ipynb', cell_id: 'c1', new_source: '', edit_mode: 'delete' }), null);
});

test('an input that is not exactly the expected shape falls back to the raw input text', () => {
  const malformed: Array<[string, Record<string, unknown>]> = [
    ['Edit', { ...EDIT, dry_run: true }],
    ['Edit', { ...EDIT, old_string: 2 }],
    ['Edit', { old_string: 'a', new_string: 'b' }],
    ['Edit', { ...EDIT, replace_all: 'yes' }],
    ['MultiEdit', { file_path: '/repo/b.ts', edits: [] }],
    ['MultiEdit', { file_path: '/repo/b.ts', edits: [{ old_string: 'a', new_string: 'b', note: 'x' }] }],
    ['Write', { file_path: '/repo/a.ts', content: ['a'] }],
    ['NotebookEdit', { notebook_path: '/repo/n.ipynb', cell_id: 'c1', new_source: 'x', cell_type: 'raw' }],
    ['Read', { file_path: '/repo/a.ts' }],
    ['constructor', { file_path: '/repo/a.ts', content: 'x' }],
  ];
  for (const [tool, input] of malformed) assert.equal(fileEditFrom(tool, input), null, `${tool} ${JSON.stringify(input)}`);
  const call = callOf('Edit', { ...EDIT, dry_run: true });
  assert.equal('edit' in call, false);
  const markup = renderCard(call, OPEN_CALL);
  assert.doesNotMatch(markup, /chat-edit-line|<details/);
  assert.ok(markup.includes('<pre class="tool-pre">{\n  &quot;file_path&quot;: &quot;/repo/src/a.ts&quot;'));
});

test('an edit whose input is over the tool text cap keeps the capped raw input instead of a diff', () => {
  assert.equal(fileEditFrom('Write', { file_path: '/repo/big.txt', content: 'x'.repeat(MAX_TOOL_TEXT_CHARS) }), null);
  const pretty = { file_path: '/repo/big.txt', content: 'x'.repeat(MAX_TOOL_TEXT_CHARS - JSON.stringify({ file_path: '/repo/big.txt', content: '' }).length) };
  assert.ok(JSON.stringify(pretty).length <= MAX_TOOL_TEXT_CHARS && JSON.stringify(pretty, null, 2).length > MAX_TOOL_TEXT_CHARS);
  assert.equal(fileEditFrom('Write', pretty), null, 'measured on the same pretty-printed text the raw input is cut from');
});

test('a finished edit call keeps its change, live and when the conversation is read back', async () => {
  const editCall = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'toolu_e', name: 'Edit', input: EDIT }] } };
  const editResult = { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_e', content: 'ok', is_error: false }] } };
  const expected = fileEditFrom('Edit', EDIT);
  const { session, query, latest } = chatHarness();
  session.send('edit it');
  query.emit(editCall);
  query.emit(editResult);
  await flush();
  const live = latest('toolu_e');
  assert.equal(live?.kind === 'tool_call' && live.status, 'ok');
  assert.deepEqual(live?.kind === 'tool_call' && live.edit, expected);
  const replayed = historyItems([editCall, editResult]).find((item) => item.id === 'toolu_e');
  assert.equal(replayed?.kind === 'tool_call' && replayed.status, 'ok');
  assert.deepEqual(replayed?.kind === 'tool_call' && replayed.edit, expected);
});

test('the tool card keeps the whole raw input behind Show raw input, opened when Find marks the call', () => {
  const call = callOf('Edit', EDIT);
  const closed = renderCard(call, OPEN_CALL);
  assert.ok(closed.includes(`<details class="chat-raw-input"><summary>Show raw input</summary><pre class="tool-pre">${escapeHtml(call.input)}</pre></details>`));
  const hit = renderCard(call, { ...OPEN_CALL, findHit: { query: 'old_string', callIds: new Set(['t1']) } });
  assert.match(hit, /class="tool-card status-running tool-card-hit"/);
  assert.match(hit, /<details class="chat-raw-input" open="">/);
});

test('the permission card shows the diff and keeps the raw input on the same card, still saying when it is truncated', () => {
  const content = Array.from({ length: 300 }, (_, index) => `line ${index}`).join('\n');
  const card = permissionOf('Write', { file_path: '/repo/long.txt', content });
  assert.match(card.input, /… \(first 2000 characters\)$/);
  const markup = renderCard(card);
  assert.ok(withoutTextSeams(markup).includes('<p class="permission-target mono">Write /repo/long.txt</p>'));
  assert.doesNotMatch(markup, /chat-edit-path/, 'the target line already shows the path');
  assert.equal(diffRows(markup)[0]?.text, '+line 0');
  assert.ok(markup.includes(`<details class="chat-raw-input"><summary>Show raw input</summary><pre class="permission-input">${escapeHtml(card.input)}</pre></details>`));
  assert.ok(markup.indexOf('chat-raw-input') < markup.indexOf('Allow once'), 'the raw input sits above the decision buttons');
});

test(`a long edit draws its first ${FILE_EDIT_PREVIEW_LINES} lines, says how many are not shown and offers Show all with every line`, () => {
  const lines = Array.from({ length: FILE_EDIT_PREVIEW_LINES + 50 }, (_, index) => `row ${index}`);
  const call = callOf('Write', { file_path: '/repo/long.txt', content: lines.join('\n') });
  const markup = renderCard(call, OPEN_CALL);
  assert.equal(diffRows(markup).length, 200);
  assert.equal(diffRows(markup).at(-1)?.text, '+row 199');
  assert.match(markup, /50 more lines not shown\. <button type="button" class="btn-ui">Show all<\/button>/);
  const full = fileEditText(call.edit!).split('\n');
  assert.equal(full[0], '/repo/long.txt');
  assert.equal(full.at(-1), '+row 249');
  assert.equal(full.filter((line) => line.startsWith('+row ')).length, 250);
  assert.doesNotMatch(renderCard(callOf('Write', { file_path: '/repo/short.txt', content: 'a' }), OPEN_CALL), /not shown|Show all/);
});

test('the chat edit rules add no colour of their own', () => {
  const chatEditRules = [...CSS.matchAll(/\n(\.chat-(?:edit|raw-input)[^{]*)\{([^}]*)\}/g)];
  assert.ok(chatEditRules.length >= 5, 'the chat edit rules are present');
  for (const [, selector, body] of chatEditRules) assert.doesNotMatch(body!, /green|rose|crimson|red|#[0-9a-f]{3,6}/i, selector);
});

const RLO = '‮';
const LRI = '⁦';
const ZWSP = '​';
const ESC = '\u001B';
const TRICKED_PATH = `/repo/src/evil${RLO}st.ts`;
const TRICKED_EDIT = { file_path: TRICKED_PATH, old_string: 'const admin = false;', new_string: `const admin = false; ${RLO}// } if (isAdmin) {\n${LRI}x${ZWSP}y\n${ESC}[31mred` };
const UNSEEN_RAW = new RegExp(`[${RLO}${LRI}${ZWSP}${ESC}]`, 'u');
const marker = (codePoint: string) => `<span class="unseen-char" role="img" aria-label="invisible or direction-changing character ${codePoint}">${codePoint}</span>`;

function outsideRawInput(markup: string): string {
  return markup.replace(/<details class="chat-raw-input"[^>]*>[\s\S]*?<\/details>/, '');
}

function withoutTextSeams(markup: string): string {
  return markup.replaceAll('<!-- -->', '');
}

test('an edit holding bidi, zero-width and control characters draws each as its code point in the path and the lines, on the tool card and the permission card, and says so once', () => {
  const edit = fileEditFrom('Edit', TRICKED_EDIT)!;
  assert.deepEqual(edit.path, [{ kind: 'text', text: '/repo/src/evil' }, { kind: 'unseen', codePoint: 'U+202E' }, { kind: 'text', text: 'st.ts' }]);
  assert.deepEqual(edit.hunks[0]!.lines.map((line) => line.text), [
    [{ kind: 'text', text: 'const admin = false;' }],
    [{ kind: 'text', text: 'const admin = false; ' }, { kind: 'unseen', codePoint: 'U+202E' }, { kind: 'text', text: '// } if (isAdmin) {' }],
    [{ kind: 'unseen', codePoint: 'U+2066' }, { kind: 'text', text: 'x' }, { kind: 'unseen', codePoint: 'U+200B' }, { kind: 'text', text: 'y' }],
    [{ kind: 'unseen', codePoint: 'U+001B' }, { kind: 'text', text: '[31mred' }],
  ]);
  const cards = { tool: renderCard(callOf('Edit', TRICKED_EDIT), OPEN_CALL), permission: renderCard(permissionOf('Edit', TRICKED_EDIT)) };
  for (const [card, markup] of Object.entries(cards)) {
    const shown = outsideRawInput(markup);
    assert.doesNotMatch(shown, UNSEEN_RAW, `${card}: no raw invisible or direction-changing character outside the raw input`);
    assert.ok(shown.includes(`<div class="chat-edit-line line-added">+const admin = false; ${marker('U+202E')}// } if (isAdmin) {</div>`), card);
    assert.ok(shown.includes(`<div class="chat-edit-line line-added">+${marker('U+2066')}x${marker('U+200B')}y</div>`), card);
    assert.ok(shown.includes(`<div class="chat-edit-line line-added">+${marker('U+001B')}[31mred</div>`), card);
    assert.equal(shown.match(/This edit holds invisible or direction-changing characters/g)?.length, 1, card);
    assert.match(shown, /aria-label="Change to \/repo\/src\/evil\[U\+202E\]st\.ts"/, card);
  }
  assert.ok(cards.tool.includes(`<p class="chat-edit-path mono">/repo/src/evil${marker('U+202E')}st.ts</p>`));
  assert.ok(cards.tool.includes(`<span class="tool-summary mono">/repo/src/evil${marker('U+202E')}st.ts</span>`));
  assert.ok(withoutTextSeams(cards.permission).includes(`<p class="permission-target mono">Edit /repo/src/evil${marker('U+202E')}st.ts</p>`));
  const resolved = renderCard({ ...permissionOf('Edit', TRICKED_EDIT), resolution: 'deny' });
  assert.doesNotMatch(resolved, UNSEEN_RAW);
  assert.ok(withoutTextSeams(resolved).includes(`Edit /repo/src/evil${marker('U+202E')}st.ts</p>`));
  const full = fileEditText(edit);
  assert.doesNotMatch(full, UNSEEN_RAW);
  assert.equal(full.split('\n')[0], '/repo/src/evil[U+202E]st.ts');
  assert.match(full, /\n\+\[U\+2066\]x\[U\+200B\]y\n/);
});

test('Korean text, emoji joined by U+200D, emoji with U+FE0F, a keycap and a tab are drawn as they are and flagged nowhere; a joiner or selector outside an emoji is marked', () => {
  const ordinary = ['// 한글 주석입니다', 'const dev = "👩‍💻";', 'const family = "👨‍👩‍👧";', 'const love = "❤️";', 'const flag = "🏳️‍🌈";', 'const one = "1️⃣";', '\tindented'].join('\n');
  const edit = fileEditFrom('Write', { file_path: '/repo/메모.md', content: ordinary })!;
  assert.deepEqual(edit.path, [{ kind: 'text', text: '/repo/메모.md' }]);
  assert.deepEqual(edit.hunks[0]!.lines.map((line) => line.text), ordinary.split('\n').map((text) => [{ kind: 'text', text }]));
  const markup = renderCard(callOf('Write', { file_path: '/repo/메모.md', content: ordinary }), OPEN_CALL);
  assert.doesNotMatch(markup, /unseen-char|This edit holds invisible/);

  const stray = fileEditFrom('Write', { file_path: '/repo/a.ts', content: `a‍b e️ 👩‍z 1️;` })!;
  assert.deepEqual(stray.hunks[0]!.lines[0]!.text, [
    { kind: 'text', text: 'a' },
    { kind: 'unseen', codePoint: 'U+200D' },
    { kind: 'text', text: 'b e' },
    { kind: 'unseen', codePoint: 'U+FE0F' },
    { kind: 'text', text: ' 👩' },
    { kind: 'unseen', codePoint: 'U+200D' },
    { kind: 'text', text: 'z 1' },
    { kind: 'unseen', codePoint: 'U+FE0F' },
    { kind: 'text', text: ';' },
  ]);
});

test('every format character is marked, as one code point from each group a review found unmarked shows', () => {
  const content = 'a\u{FFF9}b\u{13430}c\u{0600}d';
  const edit = fileEditFrom('Write', { file_path: '/repo/a.ts', content })!;
  assert.deepEqual(edit.hunks[0]!.lines[0]!.text, [
    { kind: 'text', text: 'a' },
    { kind: 'unseen', codePoint: 'U+FFF9' },
    { kind: 'text', text: 'b' },
    { kind: 'unseen', codePoint: 'U+13430' },
    { kind: 'text', text: 'c' },
    { kind: 'unseen', codePoint: 'U+0600' },
    { kind: 'text', text: 'd' },
  ]);
  assert.equal(renderCard(callOf('Write', { file_path: '/repo/a.ts', content }), OPEN_CALL).match(/This edit holds invisible or direction-changing characters/g)?.length, 1);
});

const CRLF_EDIT = { file_path: '/repo/win.ts', old_string: 'one\r\ntwo\r\nthree', new_string: 'one\r\nTWO\r\nthree' };
const notesOf = (edit: FileEdit) => edit.notes.map(plainShownText);

test('an edit to a file with CRLF endings draws no carriage return on any line, raises no invisible-characters notice and says once that lines end with CRLF', () => {
  const shown = (text: string) => [{ kind: 'text', text }];
  const edit = fileEditFrom('Edit', CRLF_EDIT)!;
  assert.deepEqual(edit.hunks[0]!.lines, [
    { kind: 'context', text: shown('one') },
    { kind: 'removed', text: shown('two') },
    { kind: 'added', text: shown('TWO') },
    { kind: 'context', text: shown('three') },
  ]);
  assert.deepEqual(notesOf(edit), ['Lines end with CRLF.']);
  for (const markup of [renderCard(callOf('Edit', CRLF_EDIT), OPEN_CALL), renderCard(permissionOf('Edit', CRLF_EDIT))]) {
    const shownMarkup = outsideRawInput(markup);
    assert.doesNotMatch(shownMarkup, /unseen-char|This edit holds invisible|\r/);
    assert.equal(shownMarkup.match(/<p class="chat-edit-note">Lines end with CRLF\.<\/p>/g)?.length, 1);
  }
  assert.deepEqual(notesOf(fileEditFrom('Edit', { file_path: '/repo/win.ts', old_string: 'a\r\nb', new_string: 'c' })!), ['Removed lines end with CRLF.']);
  assert.deepEqual(notesOf(fileEditFrom('Edit', { file_path: '/repo/win.ts', old_string: 'c', new_string: 'a\r\nb' })!), ['Added lines end with CRLF.']);
  assert.deepEqual(notesOf(fileEditFrom('Edit', EDIT)!), [], 'LF endings need no note');
});

const shownPermissionCard = (tool: string, input: Record<string, unknown>) => outsideRawInput(renderCard(permissionOf(tool, input)));

test('the line-ending note never claims CRLF that is not there and always tells the two directions apart', () => {
  const edit = (old_string: string, new_string: string) => ({ file_path: '/repo/run.sh', old_string, new_string });
  const endsWithCr = (side: string) => `${side} text ends with a carriage return (CR) and no line feed.`;
  const probes = [
    { forward: edit('foo', 'foo\r'), backward: edit('foo\r', 'foo'), forwardNotes: [endsWithCr('Added')], backwardNotes: [endsWithCr('Removed')] },
    { forward: edit('echo hi', 'echo hi; evil #\r'), backward: edit('echo hi; evil #\r', 'echo hi'), forwardNotes: [endsWithCr('Added')], backwardNotes: [endsWithCr('Removed')] },
    { forward: edit('a\r\nb', 'c'), backward: edit('c', 'a\r\nb'), forwardNotes: ['Removed lines end with CRLF.'], backwardNotes: ['Added lines end with CRLF.'] },
    { forward: edit('x', 'a\rb\r'), backward: edit('a\rb\r', 'x'), forwardNotes: [endsWithCr('Added')], backwardNotes: [endsWithCr('Removed')] },
  ];
  for (const { forward, backward, forwardNotes, backwardNotes } of probes) {
    assert.deepEqual(notesOf(fileEditFrom('Edit', forward)!), forwardNotes, JSON.stringify(forward));
    assert.deepEqual(notesOf(fileEditFrom('Edit', backward)!), backwardNotes, JSON.stringify(backward));
    assert.notEqual(shownPermissionCard('Edit', forward), shownPermissionCard('Edit', backward), `the permission card tells ${JSON.stringify(forward)} from its reverse`);
    const claimsCrlf = [...forwardNotes, ...backwardNotes].some((note) => note.includes('CRLF'));
    if (!claimsCrlf) assert.doesNotMatch(shownPermissionCard('Edit', forward) + shownPermissionCard('Edit', backward), /CRLF/);
  }
  const lone = fileEditFrom('Write', { file_path: '/repo/a.txt', content: '\r' })!;
  assert.deepEqual(notesOf(lone).slice(1), [endsWithCr('Added')]);
  const crInside = fileEditFrom('Write', { file_path: '/repo/a.txt', content: 'a\rb\r' })!;
  assert.deepEqual(crInside.hunks[0]!.lines[0]!.text, [{ kind: 'text', text: 'a' }, { kind: 'unseen', codePoint: 'U+000D' }, { kind: 'text', text: 'b' }]);
  assert.deepEqual(notesOf(crInside).slice(1), [endsWithCr('Added')]);
  const crlfAndLoneCr = fileEditFrom('Edit', edit('one\r\ntwo', 'one\r\ntwo\r'))!;
  assert.deepEqual(notesOf(crlfAndLoneCr), ['Lines end with CRLF.', endsWithCr('Added')]);
  const multi = fileEditFrom('MultiEdit', { file_path: '/repo/run.sh', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd\r' }] })!;
  assert.deepEqual(notesOf(multi), ['Added text of edit 2 of 2 ends with a carriage return (CR) and no line feed.']);
});

test('an edit that changes line endings keeps the change visible: the line is removed and added, and the note names the side with CRLF', () => {
  const toCrlf = fileEditFrom('Edit', { file_path: '/repo/win.ts', old_string: 'one\ntwo', new_string: 'one\r\ntwo' })!;
  assert.deepEqual(diffRows(renderCard(callOf('Edit', { file_path: '/repo/win.ts', old_string: 'one\ntwo', new_string: 'one\r\ntwo' }), OPEN_CALL)), [
    { kind: 'line-deleted', text: '-one' },
    { kind: 'line-added', text: '+one' },
    { kind: 'line-context', text: ' two' },
  ]);
  assert.deepEqual(notesOf(toCrlf), ['Added lines end with CRLF.']);
  const toLf = fileEditFrom('Edit', { file_path: '/repo/win.ts', old_string: 'one\r\ntwo', new_string: 'one\ntwo' })!;
  assert.deepEqual(notesOf(toLf), ['Removed lines end with CRLF.']);
});

test('a side whose lines end both ways says that it mixes line endings', () => {
  const write = fileEditFrom('Write', { file_path: '/repo/mixed.txt', content: 'a\r\nb\nc\r\n' })!;
  assert.deepEqual(write.hunks[0]!.lines.map((line) => plainShownText(line.text)), ['a', 'b', 'c', '']);
  assert.deepEqual(notesOf(write).at(-1), 'Added lines mix CRLF and LF line endings.');
  const edit = fileEditFrom('Edit', { file_path: '/repo/mixed.txt', old_string: 'a\r\nb\r\nc', new_string: 'a\r\nb\nc' })!;
  assert.deepEqual(notesOf(edit), ['Removed lines end with CRLF.', 'Added lines mix CRLF and LF line endings.']);
});

test('on a side that mixes line endings each CRLF line keeps its carriage return as a marker, so an edit and its reverse differ, without the invisible-characters notice', () => {
  const forward = { file_path: '/repo/mixed.txt', old_string: 'a\r\nb\n', new_string: 'a\nb\r\n' };
  const backward = { file_path: '/repo/mixed.txt', old_string: 'a\nb\r\n', new_string: 'a\r\nb\n' };
  const mixedNotes = ['Removed lines mix CRLF and LF line endings.', 'Added lines mix CRLF and LF line endings.'];
  assert.deepEqual(notesOf(fileEditFrom('Edit', forward)!), mixedNotes);
  assert.deepEqual(notesOf(fileEditFrom('Edit', backward)!), mixedNotes);
  const markersInBrackets = (markup: string) => markup.replace(/<span class="unseen-char"[^>]*>([^<]*)<\/span>/g, '[$1]');
  assert.deepEqual(diffRows(markersInBrackets(renderCard(callOf('Edit', forward), OPEN_CALL))), [
    { kind: 'line-deleted', text: '-a[U+000D]' },
    { kind: 'line-deleted', text: '-b' },
    { kind: 'line-added', text: '+a' },
    { kind: 'line-added', text: '+b[U+000D]' },
    { kind: 'line-context', text: ' ' },
  ]);
  assert.notEqual(shownPermissionCard('Edit', forward), shownPermissionCard('Edit', backward));
  for (const markup of [shownPermissionCard('Edit', forward), outsideRawInput(renderCard(callOf('Edit', backward), OPEN_CALL))]) {
    assert.ok(markup.includes(`a${marker('U+000D')}`));
    assert.doesNotMatch(markup, /This edit holds invisible/, 'the mixed-endings note explains the marker');
  }
  const innerCr = { file_path: '/repo/mixed.txt', old_string: 'x', new_string: 'a\r\r\nb\n' };
  assert.match(outsideRawInput(renderCard(callOf('Edit', innerCr), OPEN_CALL)), /This edit holds invisible/, 'a carriage return before the line-end one still raises the notice');
  const crlfOnly = fileEditFrom('Edit', { file_path: '/repo/win.ts', old_string: 'a\r\nb\r\n', new_string: 'a\r\nc\r\n' })!;
  assert.ok(crlfOnly.hunks[0]!.lines.every((line) => !holdsUnseen(line.text) && line.endsWithCarriageReturn === undefined), 'a side with CRLF endings only keeps dropping them');
});

test('a carriage return inside a line is still marked, beside the CRLF note', () => {
  const input = { file_path: '/repo/a.txt', content: 'x\ry\r\nz\r\n' };
  const edit = fileEditFrom('Write', input)!;
  assert.deepEqual(edit.hunks[0]!.lines[0]!.text, [{ kind: 'text', text: 'x' }, { kind: 'unseen', codePoint: 'U+000D' }, { kind: 'text', text: 'y' }]);
  assert.deepEqual(edit.hunks[0]!.lines.slice(1).map((line) => line.text), [[{ kind: 'text', text: 'z' }], []]);
  assert.deepEqual(notesOf(edit).at(-1), 'Added lines end with CRLF.');
  const markup = outsideRawInput(renderCard(callOf('Write', input), OPEN_CALL));
  assert.ok(markup.includes(`<div class="chat-edit-line line-added">+x${marker('U+000D')}y</div>`));
  assert.equal(markup.match(/This edit holds invisible or direction-changing characters/g)?.length, 1);
});

test('a notebook cell id with a direction-changing character is marked in the note that names it, and the card says so', () => {
  const input = { notebook_path: '/repo/n.ipynb', cell_id: `c1${RLO}2c`, new_source: 'x = 1' };
  const edit = fileEditFrom('NotebookEdit', input)!;
  assert.deepEqual(edit.notes[0], [{ kind: 'text', text: 'Replaces the source of cell c1' }, { kind: 'unseen', codePoint: 'U+202E' }, { kind: 'text', text: '2c.' }]);
  const markup = outsideRawInput(renderCard(callOf('NotebookEdit', input), OPEN_CALL));
  assert.doesNotMatch(markup, UNSEEN_RAW);
  assert.ok(markup.includes(`<p class="chat-edit-note">Replaces the source of cell c1${marker('U+202E')}2c.</p>`));
  assert.equal(markup.match(/This edit holds invisible or direction-changing characters/g)?.length, 1);
  assert.doesNotMatch(fileEditText(edit), UNSEEN_RAW);
});

test('the confirmation window and the edit view name a code point the same way', async () => {
  const { codePointName } = await import('../src/shared/shownText.ts');
  assert.equal(codePointName('‮'), 'U+202E');
  assert.equal(codePointName('\u{E0067}'), 'U+E0067');
  const owner = readFileSync(path.resolve(import.meta.dirname, '../src/main/ownerConfirm.ts'), 'utf8');
  assert.match(owner, /import \{ codePointName \} from '\.\.\/shared\/shownText\.ts';/);
  assert.doesNotMatch(owner, /function codePointName/);
});

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
