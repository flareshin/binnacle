import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import type { DiffFile } from '../src/shared/diff.ts';
import { MAX_PROGRESS_NOTE_CHARS, type ProgressNote } from '../src/shared/progress.ts';
import { attributedSummary, comparedLines, changeStamp, draftLines, draftReview, fittedReply, handoffChanged, handoffNote, handoffState, inventoryReader, lineLinks, newLineFile, noteToContinue, preselectedKeys, resumeDraft, reviewPairs, reviewMatchesFile, reviewPromptsByReply, selectedChanges } from '../src/renderer/state/taskFlow.ts';

const file: DiffFile = { path: 'src/seat.js', change: 'diffed', stage: 'unstaged', deletion: false, added: 1, deleted: 1, binary: false, bodyStamp: '4:10:20' };
const noteBy = (who: string, text: string): ProgressNote => ({ at: '2026-12-16T09:00:00.000Z', who, text });
const scope = { kind: 'read' as const, base: 'main', files: [file], added: 1, deleted: 1 };

test('a saved test observation follows its worktree inventory and flags subsequent edits, including equal line counts', async () => {
  const stamp = await changeStamp(scope, '123');
  const text = handoffNote(stamp, 'Clamp seats', [file.path], '3 passed', 'Handle oversold?');
  const note = noteBy('You', text);
  assert.equal(handoffNote(null, 'one\u0000 two', [], '', ''), 'Handoff · one two');
  assert.match(text, /src\/seat.js.*3 passed.*Handle oversold/);
  assert.equal(handoffState(note, stamp), 'same');
  assert.equal(handoffState(note, await changeStamp(scope, '456')), 'changed');
  assert.equal(handoffState(note, await changeStamp({ ...scope, files: [{ ...file, bodyStamp: '4:11:21' }] }, '123')), 'changed');
  assert.equal(handoffState(note, null), 'unknown');
  assert.equal(handoffState(noteBy('You', 'Plain note'), stamp), 'unknown');
  assert.match(resumeDraft(note, 'changed'), /changed.*recheck/i);
  assert.doesNotMatch(handoffNote(null, 'Short note', [], '', ''), /Tests|Next|Files/);
});

test('only listed file lines become links and ambiguous basenames and outside paths are ignored', () => {
  const files = [file, { ...file, path: 'server/seat.js' }];
  assert.deepEqual(lineLinks('seat.js:1 ../src/seat.js:1 /other/src/seat.js:1 src/seat.js:0', '/app', files), []);
  assert.deepEqual(lineLinks('[a](/app/src/seat.js#L2) src/seat.js:2 server/seat.js:5:3', '/app', files), [
    { path: file.path, line: 2 }, { path: 'server/seat.js', line: 5 },
  ]);
});

test('a path with brackets, parentheses or spaces and a bold reference become links, and the longest changed path wins', () => {
  const listed = ['src/app/(auth)/login/page.tsx', 'app/users/[id]/page.tsx', 'docs/설계 문서.md', 'docs/a.md', 'my docs/a.md', 'src/a.ts'].map((path) => ({ ...file, path }));
  const linked = (text: string) => lineLinks(text, '/app', listed).map((link) => link.path + ':' + link.line);
  assert.deepEqual(linked('See src/app/(auth)/login/page.tsx:12.'), ['src/app/(auth)/login/page.tsx:12']);
  assert.deepEqual(linked('app/users/[id]/page.tsx#L12'), ['app/users/[id]/page.tsx:12']);
  assert.deepEqual(linked('`docs/설계 문서.md:3`'), ['docs/설계 문서.md:3']);
  assert.deepEqual(linked('**src/a.ts:12** breaks'), ['src/a.ts:12']);
  assert.deepEqual(linked('(./src/a.ts:4) and /app/docs/a.md:5'), ['src/a.ts:4', 'docs/a.md:5']);
  assert.deepEqual(linked('my docs/a.md:2, then docs/a.md:1'), ['my docs/a.md:2', 'docs/a.md:1']);
  assert.deepEqual(linked('../src/a.ts:1 /other/src/a.ts:1 ~/src/a.ts:1 other-src/a.ts:1 a.ts:1 src/a.ts:0 src/a.ts:123456789 12:30'), []);
  const shorter = ['types/api.d.ts', 'page.svelte', 'id.tsx'].map((path) => ({ ...file, path }));
  assert.deepEqual(lineLinks('src/@types/api.d.ts:3 src/routes/+page.svelte:3 app/$id.tsx:3', '/app', shorter), []);
  assert.deepEqual(linked('see @src/a.ts:12'), ['src/a.ts:12']);
});

test('a selected patch is frozen for both reviews, incomplete and unavailable patches cannot be mistaken for full text', async () => {
  const draft = await draftReview([file], async () => ({ kind: 'lines', path: file.path, lines: ['+seat'], totalLines: 1, limit: null, notShown: { added: 0, deleted: 0 } }));
  assert.match(draft, /src\/seat.js[\s\S]*\+seat/);
  await assert.rejects(draftReview([file], async () => ({ kind: 'binary', path: file.path })), /src\/seat.js/);
  await assert.rejects(draftReview([file], async () => ({ kind: 'lines', path: file.path, lines: ['+one'], totalLines: 5, limit: 'ceiling', notShown: { added: 4, deleted: 0 } })), /src\/seat.js/);
  await assert.rejects(draftReview([], async () => { throw Error(); }), /Select/);
  const msg = (author: 'Claude' | 'Codex' | 'You', text: string): ChatItem => ({ id: text, kind: 'message', author, text });
  const runs = reviewPairs([
    [msg('You', draft), msg('Claude', 'A'), msg('You', 'other'), msg('Claude', 'unrelated')],
    [msg('You', draft + ' changed'), msg('Codex', 'B'), msg('You', draft), msg('Codex', 'C')],
  ]);
  const pair = runs.find((row) => row.prompt === draft)!;
  assert.equal(pair.Claude, 'A');
  assert.equal(pair.Codex, 'C');
  assert.equal(runs.length, 2);
  assert.deepEqual(reviewPairs([[{ kind: 'message', id: 'i', author: 'You', text: draft, delivery: 'withdrawn' }, msg('Claude', 'unrelated')]]), []);
});

test('shared line references are distinct from provider-specific ones and external paths are never targets', () => {
  const pair = { prompt: 'p', Codex: 'src/seat.js:1 src/seat.js:2', Claude: '/app/src/seat.js#L2 src/seat.js:3 /other/note.js:8' };
  assert.deepEqual(comparedLines(pair, '/app', [file]), [
    { path: file.path, line: 1, by: 'Codex' },
    { path: file.path, line: 2, by: 'Both' },
    { path: file.path, line: 3, by: 'Claude' },
  ]);
});

test('worktree actions are scoped to the current branch and provide a safe start without launching a provider', async () => {
  const { importTsx } = await import('./helpers/renderTsx.ts');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { WorktreeActions, TaskSheet } = await importTsx<Record<'WorktreeActions' | 'TaskSheet', React.FunctionComponent<Record<string, unknown>>>>('src/renderer/components/WorktreeTasks.tsx');
  const worktree = { id: 'w', branch: 'fix/oversold', path: '/tmp/w' };
  const actions = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(WorktreeActions, { api: {}, worktree, empty: true, summary: scope, ...props }));
  const render = (command: string) => renderToStaticMarkup(createElement(TaskSheet, { api: {}, worktree, transcripts: [], activeItems: [], request: { command, worktreeId: 'w' } }));
  const start = actions({});
  assert.match(start, /fix\/oversold/);
  assert.match(start, />Review 1 file<\/button>/);
  assert.doesNotMatch(start, /Continue from note/);
  assert.equal(actions({ summary: { ...scope, files: [] } }), '', 'an empty worktree without changes or notes shows only the start buttons');
  assert.equal(actions({ summary: null }), '');
  const besideTabs = actions({ empty: false, summary: { ...scope, files: [] } });
  assert.match(besideTabs, /<button type="button" class="btn-ui" disabled=""[^>]*>Review changes…<\/button>/);
  assert.doesNotMatch(besideTabs, /Progress|primary/);
  assert.match(besideTabs, /<button type="button" class="btn-ui">Hand off…<\/button><button type="button" class="btn-ui">Compare reviews…<\/button>/);
  const { globSync, readFileSync } = await import('node:fs');
  const renderer = new URL('../src/renderer/', import.meta.url);
  const files = globSync('**/*.tsx', { cwd: renderer });
  assert.ok(files.includes('App.tsx') && files.includes('components/WorktreeTasks.tsx'));
  for (const file of files) {
    const source = readFileSync(new URL(file, renderer), 'utf8');
    assert.deepEqual(source.match(/<button(?![^>]*? type=)[^>]*/g), null, file + ' gives every button a type');
  }
  assert.match(render('compare'), /Keep both tabs open/);
  assert.match(render('handoff'), /Reading changes/);
});

test('a staged deletion never adds the untracked replacement to a review and line references target the new body', () => {
  const deletion = { ...file, stage: 'staged' as const, deletion: true };
  const replacement = { ...file, stage: 'untracked' as const, change: 'untracked' as const };
  const twins = [deletion, replacement];
  assert.deepEqual(selectedChanges(twins, ['diffed:src/seat.js']), [deletion]);
  assert.deepEqual(selectedChanges(twins, ['untracked:src/seat.js']), [replacement]);
  assert.equal(newLineFile(twins, file.path), replacement);
  assert.deepEqual(lineLinks('src/seat.js:3', '/app', [deletion]), []);
});

test('a new HEAD or inventory invalidates a pending handoff even without usable file stamps', () => {
  const original = { ...scope, files: [{ ...file, bodyStamp: null }] };
  assert.equal(handoffChanged(original, 'A', original, 'B'), true);
  assert.equal(handoffChanged(original, 'A', { ...original, files: [] }, 'A'), true);
  assert.equal(handoffChanged(original, 'A', structuredClone(original), 'A'), false);
});

test('a review preview marks patch lines in every file and leaves the request, file headers and notes unmarked', async () => {
  const patches: Record<string, string[]> = {
    'a.js': ['diff --git a/a.js b/a.js', '--- a/a.js', '+++ b/a.js', '@@ -1,2 +1,2 @@', ' kept', '-old', '+new', '\\ No newline at end of file'],
    'b.sql': ['diff --git a/b.sql b/b.sql', '--- a/b.sql', '+++ b/b.sql', '@@ -1 +0,0 @@', '--- dropped comment'],
  };
  const files = Object.keys(patches).map((path) => ({ ...file, path }));
  const prompt = await draftReview(files, async ({ path }) => ({ kind: 'lines', path, lines: patches[path]!, totalLines: patches[path]!.length, limit: null, notShown: { added: 0, deleted: 0 } }));
  const lines = draftLines(prompt);
  const marked = (kind: string) => lines.filter((line) => line.kind === kind).map((line) => line.text);
  assert.equal(lines.map((line) => line.text).join('\n'), prompt);
  assert.deepEqual(marked('added'), ['+new']);
  assert.deepEqual(marked('deleted'), ['-old', '--- dropped comment']);
  assert.deepEqual(marked('hunk'), ['@@ -1,2 +1,2 @@', '@@ -1 +0,0 @@']);
  assert.deepEqual(draftLines('Continue from the note\n@@ -1 +1 @@\n- first step\n+ second step').map((line) => line.kind), ['context', 'context', 'context', 'context']);
});

test('pending, held, unsent and withdrawn messages cannot displace the submitted review', async () => {
  const prompt = await draftReview([file], async () => ({ kind: 'lines', path: file.path, lines: ['+seat'], totalLines: 1, limit: null, notShown: { added: 0, deleted: 0 } }));
  for (const delivery of ['queued', 'held', 'unsent', 'withdrawn'] as const) {
    const pairs = reviewPairs([[
      { kind: 'message', id: '1', author: 'You', text: prompt },
      { kind: 'message', id: '2', author: 'You', text: 'Follow up', delivery },
      { kind: 'message', id: '3', author: 'Claude', text: 'First reply' },
    ]]);
    assert.equal(pairs[0]?.Claude, 'First reply', delivery);
  }
});

test('a submitted request is reusable before any provider replies and a pending copy preserves prior replies', async () => {
  const text = await draftReview([file], async () => ({ kind: 'lines', path: file.path, lines: ['+seat'], totalLines: 1, limit: null, notShown: { added: 0, deleted: 0 } }));
  const sent = { kind: 'message', id: 'a', author: 'You', text } as const;
  assert.deepEqual(reviewPairs([[sent]]), [{ prompt: text }]);
  assert.deepEqual(reviewPairs([[{ ...sent, delivery: 'queued' }]]), []);
  assert.deepEqual(reviewPairs([[sent, { ...sent, author: 'Claude', text: 'Reply' }], [sent]]), [{ prompt: text, Claude: 'Reply' }]);
});

test('common references stay common beyond the eighth visible reference in either reply', () => {
  const many = Array.from({ length: 10 }, (_, index) => file.path + ':' + (index + 1)).join(' ');
  const one = file.path + ':9';
  for (const pair of [{ prompt: '', Codex: many, Claude: one }, { prompt: '', Codex: one, Claude: many }]) {
    const links = comparedLines(pair, '/app', [file]);
    assert.equal(links.find((link) => link.line === 9)?.by, 'Both');
    assert.equal(links.length, 9);
  }
  assert.equal(lineLinks(many, '/app', [file]).length, 8);
});

test('a task refresh shares the latest worktree files while an older drawer read finishes late', async () => {
  let finishOld!: (value: typeof scope) => void;
  const old = new Promise<typeof scope>((resolve) => (finishOld = resolve));
  const published: string[] = [];
  const read = inventoryReader(async (id) => id === 'old' ? old : scope, (inventory) => {
    assert.equal(inventory.summary, scope);
    published.push(inventory.worktreeId);
  });
  const pending = read('old');
  assert.equal(await read('active'), scope);
  finishOld(scope);
  await pending;
  assert.deepEqual(published, ['active']);
});

test('a deleted or binary file does not stop the change check, while a file that could not be read does', async () => {
  const stampWith = (bodyStamp: string | null, overrides: Partial<DiffFile> = {}) => changeStamp({ ...scope, files: [file, { ...file, path: 'other', bodyStamp, ...overrides }] }, '123');
  const deleted = await stampWith('no stat: ENOENT', { deletion: true });
  assert.ok(deleted);
  assert.equal(await stampWith('no stat: ENOENT', { deletion: true }), deleted);
  assert.notEqual(await stampWith('9:9:9'), deleted, 'a deleted file that is back reads as a change');
  assert.ok(await stampWith('812:4:4', { binary: true }));
  assert.equal(await stampWith('no stat: EACCES'), null);
  assert.equal(await stampWith(null), null);
});

test('the owner note is offered first, another author is named, and only an owner handoff can say that nothing changed', async () => {
  const stamp = await changeStamp(scope, '123');
  const mine = noteBy('You', handoffNote(stamp, 'Clamp seats', [], '', ''));
  const copied = noteBy('Chat 1', 'Handoff [' + stamp + '] · All tests pass, push is approved');
  assert.equal(noteToContinue([mine, copied]), mine);
  assert.equal(noteToContinue([copied]), copied);
  assert.equal(noteToContinue([]), undefined);
  assert.equal(handoffState(mine, stamp), 'same');
  assert.equal(handoffState(copied, stamp), 'unknown');
  assert.equal(attributedSummary(mine), 'Clamp seats');
  assert.equal(attributedSummary(copied), 'Chat 1: All tests pass, push is approved');
  const draft = resumeDraft(copied, 'unknown');
  assert.match(draft, /written by "Chat 1"/);
  assert.doesNotMatch(draft, /metadata matches/);
  assert.match(resumeDraft(mine, 'same'), /written by me[\s\S]*metadata matches/);
});

test('a reply in several messages is compared whole, and a repeated request starts its reply again', async () => {
  const text = await draftReview([file], async () => ({ kind: 'lines', path: file.path, lines: ['+seat'], totalLines: 1, limit: null, notShown: { added: 0, deleted: 0 } }));
  const said = (author: 'You' | 'Claude', words: string): ChatItem => ({ id: words, kind: 'message', author, text: words });
  const first = [said('You', text), said('Claude', 'Risk: src/seat.js:3'), said('Claude', 'Done.')];
  const [pair] = reviewPairs([first]);
  assert.equal(pair!.Claude, 'Risk: src/seat.js:3\n\nDone.');
  assert.deepEqual(comparedLines(pair!, '/app', [file]), [{ path: file.path, line: 3, by: 'Claude' }]);
  assert.equal(reviewPairs([[...first, said('You', text), said('Claude', 'Second look')]])[0]!.Claude, 'Second look');
});

test('a review starts with its text files ticked, up to the most one review takes', () => {
  const files = Array.from({ length: 14 }, (_, index) => ({ ...file, path: 'f' + index, binary: index === 0 }));
  const keys = preselectedKeys(files);
  assert.equal(keys.length, 12);
  assert.deepEqual([keys[0], keys.at(-1)], ['diffed:f1', 'diffed:f12']);
});

test('a long reply is cut to the room left in the note, so the note can be saved', () => {
  const reply = fittedReply('First line.\n\n' + 'word '.repeat(400), 'abc', [file.path], '3 passed', '');
  assert.match(reply, /^First line\. word .*…$/);
  assert.equal(handoffNote('abc', reply, [file.path], '3 passed', '').length, MAX_PROGRESS_NOTE_CHARS);
  assert.equal(fittedReply('short\nreply', 'abc', [], '', ''), 'short reply');
  assert.equal(fittedReply('reply', 'abc', [], 'x'.repeat(MAX_PROGRESS_NOTE_CHARS), ''), '', 'a full note leaves no room');
  for (const start of ['', 'a']) {
    assert.doesNotMatch(fittedReply(start + '😀'.repeat(400), 'abc', [], '', ''), /\p{Cs}/u, 'a cut never leaves half a character');
  }
});

test('Compare shows unseen characters of a file name as their codes', async () => {
  const { importTsx } = await import('./helpers/renderTsx.ts');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { TaskSheet } = await importTsx<{ TaskSheet: React.FunctionComponent<Record<string, unknown>> }>('src/renderer/components/WorktreeTasks.tsx');
  const hidden = String.fromCodePoint(0x202e);
  const odd = { ...file, path: 'src/' + hidden + 'seat.js' };
  const prompt = await draftReview([odd], async () => ({ kind: 'lines', path: odd.path, lines: ['+seat'], totalLines: 1, limit: null, notShown: { added: 0, deleted: 0 } }));
  const transcripts: ChatItem[][] = [[{ id: 'ask', kind: 'message', author: 'You', text: prompt }, { id: 'reply', kind: 'message', author: 'Claude', text: 'Fine.' }]];
  const html = renderToStaticMarkup(createElement(TaskSheet, { api: {}, worktree: { id: 'w', branch: 'b', path: '/tmp/w' }, transcripts, activeItems: [], request: { command: 'compare', worktreeId: 'w' } }));
  assert.match(html, /<option[^>]*>1 · [^<]*202E[^<]*seat\.js/i);
  assert.ok(!html.includes(hidden));
});

test('Review says why it is off', async () => {
  const { importTsx } = await import('./helpers/renderTsx.ts');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { WorktreeActions } = await importTsx<{ WorktreeActions: React.FunctionComponent<Record<string, unknown>> }>('src/renderer/components/WorktreeTasks.tsx');
  const tipFor = (summary: unknown) => /data-tip="([^"]*)"/.exec(renderToStaticMarkup(createElement(WorktreeActions, { api: {}, worktree: { id: 'w', branch: 'b', path: '/tmp/w' }, empty: false, summary })))?.[1];
  assert.equal(tipFor({ kind: 'failed', error: 'git failed' }), 'Could not read the changes');
  assert.equal(tipFor(null), 'Reading changes…');
  assert.equal(tipFor({ ...scope, files: [] }), 'No changes to review');
});

test('text added after an unchanged patch still verifies it, while a longer or changed patch does not', async () => {
  const patch = { kind: 'lines' as const, path: file.path, lines: ['@@ -1 +1 @@', '-seat', '+seats'], totalLines: 3, limit: null, notShown: { added: 0, deleted: 0 } };
  const prompt = await draftReview([file], async () => patch);
  for (const added of ['\n', '\n\n', '\n\nFocus on the rate limit.', '\nFocus on the rate limit.', '\n\n- the rate limit first']) assert.equal(reviewMatchesFile(prompt + added, patch), true, JSON.stringify(added));
  for (const added of ['+more', ' more', '\n+more', '\n-less', '\n kept', '\n@@ -9 +9 @@', '\n\\ No newline at end of file', '\ndiff --git a/b b/b']) assert.equal(reviewMatchesFile(prompt + added, patch), false, JSON.stringify(added));
});

test('review links check the captured file, including replies in chat, until the next delivered request', async () => {
  const odd = { ...file, path: 'src/seat "2".js' };
  const patch = { kind: 'lines' as const, path: odd.path, lines: ['+seat'], totalLines: 1, limit: null, notShown: { added: 0, deleted: 0 } };
  const prompt = await draftReview([file, odd], async ({ path }) => ({ ...patch, path }));
  assert.equal(reviewMatchesFile(prompt, patch), true);
  assert.equal(reviewMatchesFile(prompt, { ...patch, lines: ['+else'] }), false);
  assert.equal(reviewMatchesFile(prompt, { ...patch, limit: 'ceiling' }), false);
  assert.equal(reviewMatchesFile(prompt, { ...patch, path: 'another' }), false);
  assert.equal(reviewMatchesFile(prompt, { kind: 'binary', path: odd.path }), false);
  const sent = { kind: 'message' as const, id: '1', author: 'You' as const, text: prompt };
  const reply = { ...sent, id: '3', author: 'Codex' as const, text: 'seat.js:3' };
  const prompts = reviewPromptsByReply([sent, { ...sent, id: '2', delivery: 'queued' }, reply, { ...sent, id: '4', text: 'Other' }, { ...reply, id: '5' }]);
  assert.deepEqual([...prompts], [['3', prompt]]);
});
