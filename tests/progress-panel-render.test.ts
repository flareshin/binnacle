import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProgressList } from '../src/shared/progress.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const { ProgressNotesView, noteAddable } = await importTsx<{
  ProgressNotesView: Component;
  noteAddable: (worktreeId: string | null, text: string, adding: boolean) => boolean;
}>('src/renderer/components/ProgressPanel.tsx');

const NOW = new Date(2026, 11, 13, 15, 30);
const TODAY = new Date(2026, 11, 13, 9, 5).toISOString();
const EARLIER = new Date(2026, 11, 12, 18, 40).toISOString();
const FILE = '/Users/owner/Library/Application Support/binnacle/progress/f0bc43e8d428ce97.md';
const EMPTY: ProgressList = { kind: 'read', notes: [], file: FILE };

const BASE = {
  worktreeId: 'w1',
  worktreeName: 'feat-login',
  folderGone: false,
  list: EMPTY,
  now: NOW,
  text: '',
  addable: false,
  refusal: null,
  onText: () => {},
  onAdd: () => {},
  onReadAgain: () => {},
};

function render(props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(ProgressNotesView, { ...BASE, ...props }));
}

const LIVE_MARKUP = /<(script|img|iframe|a|b|svg|style|object|embed|link|meta)[\s>/]/i;

test('with no notes the panel says so, offers the Add field, and names the notes file and the variable a Codex chat reads it from', () => {
  const html = render({ onClose: () => {} });
  assert.match(html, /^<div class="gp-title-row"><div class="gp-section-title">PROGRESS · feat-login<\/div><button type="button" class="link-btn">Close<\/button><\/div>/);
  assert.match(html, /<div class="gp-detail">No progress notes yet\. A note you add here, or one a claude chat in this worktree adds, shows here for every session to see\.<\/div>/);
  assert.doesNotMatch(html, /progress-list/);
  assert.match(html, /<form class="artifact-toolbar"><input type="text" class="artifact-filter" aria-label="Progress note" placeholder="Add a note for the other sessions" spellCheck="false" autoComplete="off" value=""\/><button type="submit" class="btn-ui" disabled="">Add<\/button><\/form>/);
  assert.match(
    html,
    /<div class="artifact-rule">A Codex chat can read these notes at <code>\$BINNACLE_PROGRESS_FILE<\/code>, which is this file:<div class="progress-file">\/Users\/owner\/Library\/Application Support\/binnacle\/progress\/f0bc43e8d428ce97\.md<\/div><\/div>$/,
  );
  assert.doesNotMatch(html, /role="alert"/);
});

test('notes are listed oldest first with a short time, who wrote each, and the text', () => {
  const list: ProgressList = {
    kind: 'read',
    notes: [
      { at: EARLIER, who: 'Chat 1', text: 'redirect fixed, 14 tests pass' },
      { at: TODAY, who: 'You', text: 'gateway case still open' },
    ],
    file: FILE,
  };
  const html = render({ list });
  assert.match(html, /<ol class="progress-list" aria-label="Progress notes">/);
  assert.deepEqual(
    [...html.matchAll(/<li class="progress-note"><span class="progress-meta">([^<]+)<\/span> <span class="progress-text">([^<]+)<\/span><\/li>/g)].map((match) => [match[1], match[2]]),
    [
      ['2026-12-12 · Chat 1', 'redirect fixed, 14 tests pass'],
      ['09:05 · You', 'gateway case still open'],
    ],
  );
  assert.doesNotMatch(html, /No progress notes yet/);
});

test('note text and its author are drawn as text: markup and a markdown link stay characters, never elements or links', () => {
  const list: ProgressList = {
    kind: 'read',
    notes: [{ at: TODAY, who: '<b>Chat 1</b>', text: '<b>bold</b> see [the docs](https://evil.example/) <img src=x onerror=alert(1)>' }],
    file: FILE,
  };
  const html = render({ list });
  assert.match(html, /<span class="progress-meta">09:05 · &lt;b&gt;Chat 1&lt;\/b&gt;<\/span>/);
  assert.match(html, /<span class="progress-text">&lt;b&gt;bold&lt;\/b&gt; see \[the docs\]\(https:\/\/evil\.example\/\) &lt;img src=x onerror=alert\(1\)&gt;<\/span>/);
  assert.doesNotMatch(html, LIVE_MARKUP);
  assert.doesNotMatch(html, /href=/);
});

test('Add is enabled once there is text and not while adding, and a refusal shows under the field', () => {
  assert.match(render({ text: 'pushed nothing', addable: true }), /<button type="submit" class="btn-ui">Add<\/button>/);
  assert.match(render({ text: 'pushed nothing', addable: false }), /<button type="submit" class="btn-ui" disabled="">Add<\/button>/);
  assert.deepEqual(
    [noteAddable('w1', 'pushed nothing', false), noteAddable('w1', '   ', false), noteAddable('w1', 'pushed nothing', true), noteAddable(null, 'pushed nothing', false)],
    [true, false, false, false],
  );
  const refused = render({ text: 'x'.repeat(501), refusal: 'A progress note is at most 500 characters; this one has 501.' });
  assert.match(refused, /<\/form><p class="inline-error progress-error" role="alert">A progress note is at most 500 characters; this one has 501\.<\/p><div class="artifact-rule">/);
});

test('without a worktree, with its folder gone, while reading and when the notes cannot be read, the panel says only that', () => {
  assert.match(render({ worktreeId: null, worktreeName: null }), /^<div class="gp-title-row"><div class="gp-section-title">PROGRESS<\/div><\/div><div class="placeholder-note">Select a worktree<\/div>$/);
  assert.match(render({ folderGone: true }), /<\/div><div class="placeholder-note">The folder is not there<\/div>$/);
  assert.match(render({ list: null }), /<\/div><div class="placeholder-note">reading…<\/div>$/);
  assert.match(render({ list: { kind: 'failed', error: 'Unknown worktree' } }), /<\/div><div class="inline-error progress-error" role="alert">Unknown worktree<\/div><button type="button" class="btn-ui read-again">Try again<\/button>$/);
  for (const html of [render({ folderGone: true }), render({ list: null }), render({ list: { kind: 'failed', error: 'Unknown worktree' } })]) assert.doesNotMatch(html, /<form/);
});

test('the panel reads the notes of the shown worktree on mount and on a change to that worktree only, and adds through main, which signs the note', () => {
  const panel = readFileSync(new URL('../src/renderer/components/ProgressPanel.tsx', import.meta.url), 'utf8');
  assert.equal(panel.match(/readProgressList\(api, /g)?.length, 1);
  assert.match(panel, /api\.onProgressChanged\(\(changedWorktreeId\) => \{\n\s+if \(changedWorktreeId === worktreeId\) void load\(\);/);
  assert.doesNotMatch(panel, /dangerouslySetInnerHTML|MarkdownTree|marked/);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("      ) : (\n        <ProgressPanel\n          api={api}\n          worktreeId={selectedWorktreeId}\n          worktreeName={selectedWorktree ? shownWorktreeName(selectedWorktree) : null}\n          folderGone={goneFolder !== null}\n          text={worktreeText(progressDrafts, selectedWorktreeId)}\n          onText={(text) => setProgressDrafts((drafts) => withWorktreeText(drafts, selectedWorktreeId, text))}\n          onClose={closePanel}\n        />\n      )}\n    </SidePanel>"));
});

test('a Progress read that main does not answer becomes a failed list, so the panel never stays on reading', async () => {
  const { readProgressList } = await import('../src/renderer/state/progressRead.ts');
  assert.deepEqual(await readProgressList({ progressList: () => Promise.reject(new Error('gone')) }, 'w1'), { kind: 'failed', error: 'Could not read Progress.' });
  assert.equal(await readProgressList({ progressList: async () => EMPTY }, 'w1'), EMPTY);
});

test('main wires one progress service: notes under the data folder, worktrees by id, a change event for the window, and the same service for chats and Codex', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(
    main.includes(
      '  const progress = new WorktreeProgress(\n    new ProgressNotes(path.join(dataDir, PROGRESS_DIR_NAME), () => new Date()),\n    (worktreeId) => projects.worktreePath(worktreeId),\n    (worktreeId) => currentWindow()?.webContents.send(EVENT_CHANNELS.progressChanged, worktreeId),\n  );',
    ),
  );
  const sessionDeps = main.slice(main.indexOf('new SessionManager('), main.indexOf('startCodex: (request, events)'));
  assert.match(sessionDeps, /\n\s+progress,\n/);
  assert.match(main, /return \{ runtime, controller, sessions, gate, diff, showDiffFileInFinder: showDiffFile, worktreeFiles, artifacts, progress, titles,/);
});

test('pressing Add puts focus in the note field before the button turns off, so focus is not lost', () => {
  const panel = readFileSync(new URL('../src/renderer/components/ProgressPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /event\.preventDefault\(\);\n\s+noteField\.current\?\.focus\(\);\n\s+props\.onAdd\(\);/);
  assert.match(panel, /<input\n\s+ref=\{noteField\}\n\s+type="text"/);
});

test('the panel reads the notes of the shown worktree only, starts clean on another worktree, and one add runs at a time', () => {
  const panel = readFileSync(new URL('../src/renderer/components/ProgressPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /useLayoutEffect\(\(\) => \{\n\s+shownWorktree\.current = worktreeId;\n\s+\}, \[worktreeId\]\);/);
  assert.match(panel, /if \(worktreeId === null\) return;\n\s+const read = await readProgressList\(api, worktreeId\);\n\s+if \(shownWorktree\.current === worktreeId\) setList\(read\);/);
  assert.match(panel, /useEffect\(\(\) => \{\n\s+setList\(null\);\n\s+setRefusal\(null\);\n\s+void load\(\);\n\s+\}, \[load\]\);/);
  assert.match(
    panel,
    /if \(worktreeId === null \|\| !noteAddable\(worktreeId, text, adding\)\) return;\n\s+setAdding\(true\);\n\s+const added = await api\.progressAdd\(worktreeId, text\)\.catch\(\(\) => \(\{ ok: false as const, error: NOTE_NOT_SAVED \}\)\);\n\s+setAdding\(false\);\n\s+if \(added\.ok\) onText\(''\);\n\s+if \(shownWorktree\.current === worktreeId\) setRefusal\(added\.ok \? null : added\.error\);/,
  );
  assert.match(panel, /return \(\n\s+<ProgressNotesView\n\s+worktreeId=\{worktreeId\}/);
  assert.match(panel, /addable=\{noteAddable\(worktreeId, text, adding\)\}/);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /\) : panelTab === 'artifacts' \? \(\n\s+<ArtifactsPanel\n[\s\S]*?\n\s+\) : \(\n\s+<ProgressPanel\n\s+api=\{api\}/);
});
