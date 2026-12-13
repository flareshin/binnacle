import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { EMPTY_NOTE_ERROR, ProgressNotes, WorktreeProgress } from '../src/main/progressNotes.ts';

const APP = '/Users/owner/git/app';
const APP_WORKTREE = '/Users/owner/git/app-wt';

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-progress-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'progress');
}

function ticking(start = Date.UTC(2026, 11, 13, 9, 0, 0)): () => Date {
  let next = start;
  return () => {
    const moment = new Date(next);
    next += 60_000;
    return moment;
  };
}

test('each worktree has one notes file outside the repository, named by the first 16 hex of the sha256 of its path', (t) => {
  const dir = tempDir(t);
  const notes = new ProgressNotes(dir, ticking());
  assert.equal(notes.file(APP), path.join(dir, 'f0bc43e8d428ce97.md'));
  assert.equal(notes.file(APP_WORKTREE), path.join(dir, '1b6091c5a4974e8c.md'));
  assert.deepEqual(notes.list(APP), []);
});

test('a note is one line with its time, who wrote it and the text, newest last, and the file is readable only by the owner', (t) => {
  const dir = tempDir(t);
  const notes = new ProgressNotes(dir, ticking());
  assert.deepEqual(notes.add(APP, 'You', 'started the login fix'), { ok: true });
  assert.deepEqual(notes.add(APP, 'Chat 1', 'tests pass · pushed nothing'), { ok: true });
  assert.equal(readFileSync(notes.file(APP), 'utf8'), '- 2026-12-13T09:00:00.000Z · You · started the login fix\n- 2026-12-13T09:01:00.000Z · Chat 1 · tests pass · pushed nothing\n');
  assert.deepEqual(notes.list(APP), [
    { at: '2026-12-13T09:00:00.000Z', who: 'You', text: 'started the login fix' },
    { at: '2026-12-13T09:01:00.000Z', who: 'Chat 1', text: 'tests pass · pushed nothing' },
  ]);
  assert.equal(statSync(notes.file(APP)).mode & 0o777, 0o600);
});

test('the text is made one line: newlines and runs of spaces become one space, other control characters are dropped, and the ends are trimmed', (t) => {
  const notes = new ProgressNotes(tempDir(t), ticking());
  assert.deepEqual(notes.add(APP, 'Chat\n2', '  first line\r\n\tsecond\u0000 line\u001b[31m red end  '), { ok: true });
  assert.deepEqual(notes.list(APP), [{ at: '2026-12-13T09:00:00.000Z', who: 'Chat 2', text: 'first line second line[31m red end' }]);
});

test('an empty note and one over 500 characters are refused with the reason, and nothing is written', (t) => {
  const notes = new ProgressNotes(tempDir(t), ticking());
  assert.deepEqual(notes.add(APP, 'You', ''), { ok: false, error: 'A progress note needs some text.' });
  assert.deepEqual(notes.add(APP, 'You', ' \n\t\u0007 '), { ok: false, error: EMPTY_NOTE_ERROR });
  assert.deepEqual(notes.add(APP, 'You', 'x'.repeat(501)), { ok: false, error: 'A progress note is at most 500 characters; this one has 501.' });
  assert.deepEqual(notes.list(APP), []);
  assert.deepEqual(notes.add(APP, 'You', `${'x'.repeat(500)}\n\n`), { ok: true });
  assert.equal(notes.list(APP)[0]?.text.length, 500);
});

test('the file keeps only the newest 500 lines', (t) => {
  const notes = new ProgressNotes(tempDir(t), ticking());
  for (let index = 1; index <= 502; index += 1) notes.add(APP, 'You', `note ${index}`);
  const listed = notes.list(APP);
  assert.equal(listed.length, 500);
  assert.equal(listed[0]?.text, 'note 3');
  assert.equal(listed.at(-1)?.text, 'note 502');
  assert.equal(readFileSync(notes.file(APP), 'utf8').split('\n').length, 501);
});

test('lines that are not notes are skipped when read', (t) => {
  const dir = tempDir(t);
  const notes = new ProgressNotes(dir, ticking());
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    notes.file(APP),
    [
      '# Progress',
      '- 2026-12-13T08:00:00.000Z · You · kept',
      '- yesterday · You · no time',
      '- 2026-12-13T08:01:00.000Z · You',
      '- 2026-12-13T08:02:00Z · Codex 1 · kept without milliseconds',
      '2026-12-13T08:03:00.000Z · You · no dash',
      '',
    ].join('\n'),
  );
  assert.deepEqual(notes.list(APP), [
    { at: '2026-12-13T08:00:00.000Z', who: 'You', text: 'kept' },
    { at: '2026-12-13T08:02:00Z', who: 'Codex 1', text: 'kept without milliseconds' },
  ]);
});

test('two worktrees keep their notes apart', (t) => {
  const notes = new ProgressNotes(tempDir(t), ticking());
  notes.add(APP, 'You', 'in the project folder');
  notes.add(APP_WORKTREE, 'Chat 1', 'in the worktree');
  assert.deepEqual(notes.list(APP).map((note) => note.text), ['in the project folder']);
  assert.deepEqual(notes.list(APP_WORKTREE).map((note) => note.text), ['in the worktree']);
});

test('by worktree id: an unknown worktree is refused, and only a saved note announces a change for its worktree', (t) => {
  const dir = tempDir(t);
  const changed: string[] = [];
  const progress = new WorktreeProgress(new ProgressNotes(dir, ticking()), (worktreeId) => (worktreeId === 'w1' ? APP : null), (worktreeId) => changed.push(worktreeId));
  assert.deepEqual(progress.view('w9'), { kind: 'failed', error: 'Unknown worktree' });
  assert.deepEqual(progress.add('w9', 'You', 'lost'), { ok: false, error: 'Unknown worktree' });
  assert.equal(progress.file('w9'), null);
  assert.deepEqual(progress.add('w1', 'You', ''), { ok: false, error: EMPTY_NOTE_ERROR });
  assert.deepEqual(changed, []);
  assert.deepEqual(progress.add('w1', 'You', 'saved'), { ok: true });
  assert.deepEqual(changed, ['w1']);
  assert.deepEqual(progress.view('w1'), { kind: 'read', notes: [{ at: '2026-12-13T09:00:00.000Z', who: 'You', text: 'saved' }], file: path.join(dir, 'f0bc43e8d428ce97.md') });
  assert.equal(progress.file('w1'), path.join(dir, 'f0bc43e8d428ce97.md'));
});

test('a notes file that cannot be read or written is reported, not thrown', (t) => {
  const dir = tempDir(t);
  const notes = new ProgressNotes(dir, ticking());
  mkdirSync(notes.file(APP), { recursive: true });
  const progress = new WorktreeProgress(notes, () => APP, () => assert.fail('nothing was saved'));
  const viewed = progress.view('w1');
  assert.equal(viewed.kind, 'failed');
  assert.match(viewed.kind === 'failed' ? viewed.error : '', /^binnacle could not read the progress notes: EISDIR/);
  const added = progress.add('w1', 'You', 'lost');
  assert.equal(added.ok, false);
  assert.match(added.ok ? '' : added.error, /^The progress note was not saved: EISDIR/);
});
