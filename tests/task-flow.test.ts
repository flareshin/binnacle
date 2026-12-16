import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import type { DiffFile } from '../src/shared/diff.ts';
import { inventoryReader, comparedLines, changeStamp, handoffChanged, newLineFile, selectedChanges, draftReview, handoffNote, handoffState, lineLinks, reviewPairs, resumeDraft } from '../src/renderer/state/taskFlow.ts';

const file: DiffFile = { path: 'src/seat.js', change: 'diffed', stage: 'unstaged', deletion: false, added: 1, deleted: 1, binary: false, bodyStamp: '4:10:20' };
const scope = { kind: 'read' as const, base: 'main', files: [file], added: 1, deleted: 1 };

test('a saved test observation follows its worktree inventory and flags subsequent edits, including equal line counts', async () => {
  const stamp = await changeStamp(scope, '123');
  const note = handoffNote(stamp, 'Clamp seats', [file.path], '3 passed', 'Handle oversold?');
  assert.equal(handoffNote(null, 'one\u0000 two', [], '', ''), 'Handoff · one two');
  assert.match(note, /src\/seat.js.*3 passed.*Handle oversold/);
  assert.equal(handoffState(note, stamp), 'same');
  assert.equal(handoffState(note, await changeStamp(scope, '456')), 'changed');
  assert.equal(handoffState(note, await changeStamp({ ...scope, files: [{ ...file, bodyStamp: '4:11:21' }] }, '123')), 'changed');
  assert.equal(handoffState(note, null), 'unknown');
  assert.equal(handoffState('Plain note', stamp), 'unknown');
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
  const { WorktreeTasks } = await importTsx<{ WorktreeTasks: React.FunctionComponent<Record<string, unknown>> }>('src/renderer/components/WorktreeTasks.tsx');
  const render = (command?: string) => renderToStaticMarkup(createElement(WorktreeTasks, {
    api: {}, worktree: { id: 'w', branch: 'fix/oversold', path: '/tmp/w' }, empty: true, summary: scope,
    transcripts: [], activeItems: [], request: command ? { command, worktreeId: 'w' } : null,
  }));
  const start = render();
  assert.match(start, /fix\/oversold/);
  assert.match(start, /Review 1 file/);
  assert.doesNotMatch(start, /Resume task/);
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
