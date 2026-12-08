import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { restoredSelection, selectionToStore } from '../src/main/selection.ts';

const WORKTREES = [
  { id: 'w1', path: '/Users/owner/git/app' },
  { id: 'w2', path: '/Users/owner/git/app-feat' },
];
const CHAT = '0f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10';
const OTHER = '1a2b3c4d-3b5f-4f53-9d55-3b2a6a3c1e10';
const SESSIONS = [
  { id: CHAT, worktreeId: 'w2' },
  { id: OTHER, worktreeId: 'w1' },
];

test('a selection is stored by the worktree path main knows, keeping the tab only when it is in that worktree', () => {
  assert.deepEqual(selectionToStore('w2', CHAT, WORKTREES, SESSIONS), { worktreePath: '/Users/owner/git/app-feat', sessionId: CHAT });
  assert.deepEqual(selectionToStore('w2', OTHER, WORKTREES, SESSIONS), { worktreePath: '/Users/owner/git/app-feat', sessionId: null });
  assert.deepEqual(selectionToStore('w1', null, WORKTREES, SESSIONS), { worktreePath: '/Users/owner/git/app', sessionId: null });
  assert.equal(selectionToStore('w9', CHAT, WORKTREES, SESSIONS), null);
});

test('at launch the stored worktree and tab are selected again when they still exist, and otherwise nothing is restored', () => {
  assert.deepEqual(restoredSelection({ worktreePath: '/Users/owner/git/app-feat', sessionId: CHAT }, WORKTREES, SESSIONS), { kind: 'restored', worktreeId: 'w2', sessionId: CHAT });
  assert.deepEqual(restoredSelection({ worktreePath: '/Users/owner/git/app-feat', sessionId: OTHER }, WORKTREES, SESSIONS), { kind: 'restored', worktreeId: 'w2', sessionId: null });
  assert.deepEqual(restoredSelection({ worktreePath: '/Users/owner/git/app-feat', sessionId: '9f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10' }, WORKTREES, SESSIONS), { kind: 'restored', worktreeId: 'w2', sessionId: null });
  assert.deepEqual(restoredSelection({ worktreePath: '/Users/owner/git/gone', sessionId: CHAT }, WORKTREES, SESSIONS), { kind: 'none' });
  assert.deepEqual(restoredSelection(null, WORKTREES, SESSIONS), { kind: 'none' });
});

test('the window applies the stored selection once main has read it, picks no default before that, and saves each later selection', () => {
  const app = readFileSync(path.join(import.meta.dirname, '../src/renderer/App.tsx'), 'utf8');
  const restore = app.indexOf('const last = snapshot.lastSelection;');
  const defaulting = app.indexOf('const worktrees = projects.flatMap((project) => project.worktrees);');
  assert.ok(restore > 0 && defaulting > restore);
  assert.match(app, /if \(selectionRestored \|\| snapshot === null\) return;\n\s+const last = snapshot\.lastSelection;\n\s+if \(last\.kind === 'starting'\) return;\n\s+if \(last\.kind === 'restored'\) \{\n\s+setSelectedWorktreeId\(last\.worktreeId\);\n\s+setActiveSessionId\(last\.sessionId\);\n\s+\}\n\s+setSelectionRestored\(true\);/);
  assert.match(app, /if \(!selectionRestored\) return;\n\s+const worktrees = projects\.flatMap/);
  assert.match(app, /if \(!selectionRestored \|\| selectedWorktreeId === null\) return;\n\s+void api\.setSelection\(selectedWorktreeId, activeSessionId\);/);
});
