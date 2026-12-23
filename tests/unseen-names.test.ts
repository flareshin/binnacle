import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DiffFile, FileDiff } from '../src/shared/diff.ts';
import type { ProjectView, SessionView } from '../src/shared/ipc.ts';
import { shownWorktreeName, worktreeName, worktreeRailName } from '../src/shared/worktreeName.ts';
import { paletteEntries } from '../src/renderer/state/palette.ts';
import { DIFF_FILTER_MIN_FILES, shownFiles } from '../src/renderer/state/diffList.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const { Sidebar } = await importTsx<{ Sidebar: Component }>('src/renderer/components/Sidebar.tsx');
const { SidebarRail } = await importTsx<{ SidebarRail: Component }>('src/renderer/components/Rails.tsx');
const { DiffFileList } = await importTsx<{ DiffFileList: Component }>('src/renderer/components/DiffFileList.tsx');

const RIGHT_TO_LEFT_OVERRIDE = '‮';
const SPOOF_BRANCH = `feat/${RIGHT_TO_LEFT_OVERRIDE}exe.gnp`;
const ESCAPED_BRANCH = 'feat/[U+202E]exe.gnp';
const SPOOF_PATH = `src/${RIGHT_TO_LEFT_OVERRIDE}fdp.exe`;
const ESCAPED_PATH = 'src/[U+202E]fdp.exe';
const PROJECTS: ProjectView[] = [
  {
    id: 'p1',
    name: 'web-app',
    root: '/repos/web-app',
    problem: null,
    worktrees: [
      { id: 'w1', path: '/repos/web-app', branch: 'main', head: null },
      { id: 'w2', path: '/repos/web-app-spoof', branch: SPOOF_BRANCH, head: null },
    ],
  },
];
const SESSION: SessionView = { id: 's1', worktreeId: 'w2', kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } };
const ignore = () => {};

function holdsRawOverride(markup: string): boolean {
  return markup.includes(RIGHT_TO_LEFT_OVERRIDE);
}

test('a branch name with a direction-changing character is drawn with its code point in the sidebar, the narrow rail, the palette and the accessible names, and stays raw as data', () => {
  assert.equal(shownWorktreeName({ branch: SPOOF_BRANCH, head: null }), ESCAPED_BRANCH);
  assert.equal(worktreeName({ branch: SPOOF_BRANCH, head: null }), SPOOF_BRANCH);
  assert.equal(worktreeRailName({ branch: SPOOF_BRANCH, head: null }), '?e…np');

  const sidebar = renderToStaticMarkup(
    createElement(Sidebar, { projects: PROJECTS, sessions: [SESSION], unseen: new Set(), worktreeTitles: {}, selectedWorktreeId: 'w1', collapsedRoots: [], addProjectError: null, gates: new Map(), keelLessBadge: null, queue: [], showUnread: [], approvalError: null, onOpenApproval: ignore, onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore, onNewWorktree: ignore, onRemoveWorktree: ignore, onRemoveProject: ignore }),
  );
  assert.ok(sidebar.includes(`<span class="wt-name">${ESCAPED_BRANCH}</span>`));
  assert.ok(sidebar.includes(`aria-label="${ESCAPED_BRANCH}, waiting for your input`));
  assert.equal(holdsRawOverride(sidebar), false);

  const rail = renderToStaticMarkup(createElement(SidebarRail, { projects: PROJECTS, sessions: [SESSION], unseen: new Set(), gates: new Map(), keelLessBadge: null, queue: [], selectedWorktreeId: 'w1', collapsedRoots: [], onSelectWorktree: ignore, onToggleProject: ignore, onAddProject: ignore }));
  assert.ok(rail.includes(`data-tip="${ESCAPED_BRANCH}, waiting for your input`));
  assert.equal(holdsRawOverride(rail), false);

  const palette = paletteEntries(PROJECTS, [SESSION]);
  assert.ok(palette.some((entry) => entry.verb === 'Go to worktree: ' && entry.label === `web-app / ${ESCAPED_BRANCH}`));
  assert.ok(palette.some((entry) => entry.verb === 'Go to tab: ' && entry.label === `Chat 1 in web-app / ${ESCAPED_BRANCH}`));
  assert.ok(palette.some((entry) => entry.searchText.includes('exe.gnp')));
});

test('the past chats title draws the branch with its code point', () => {
  const pastChats = readFileSync(new URL('../src/renderer/components/PastChatsSheet.tsx', import.meta.url), 'utf8');
  assert.match(pastChats, /<Sheet title=\{`\$\{PAST_CHATS_LABEL\} · \$\{withUnseenEscaped\(worktree\.branch \?\? worktree\.path\)\}`\}/);
});

function diffFile(path: string): DiffFile {
  return { path, change: 'diffed', stage: 'unstaged', deletion: false, added: 1, deleted: 0, binary: false, bodyStamp: null };
}

test('a diff path with a direction-changing character is drawn and named with its code point, while the path kept on the row and read back stays raw', () => {
  const diff: FileDiff = { kind: 'lines', path: SPOOF_PATH, lines: ['@@ -0,0 +1 @@', '+x'], totalLines: 2, limit: null, notShown: { added: 0, deleted: 0 } };
  const list = renderToStaticMarkup(createElement(DiffFileList, { files: [diffFile(SPOOF_PATH)], expanded: { path: SPOOF_PATH, change: 'diffed', full: false, diff }, wrapped: false, finderNote: null, rowRefs: new Map(), onToggleFile: ignore, onShowFull: ignore, onShowInFinder: ignore }));
  assert.ok(list.includes(`<span class="diff-file-path"><span class="diff-directory">src/</span>[U+202E]fdp.exe</span>`));
  assert.ok(list.includes(`aria-label="Diff of ${ESCAPED_PATH}"`));
  assert.ok(list.includes(`data-path="${SPOOF_PATH}"`));
  assert.equal(holdsRawOverride(list.replace(`data-path="${SPOOF_PATH}"`, '')), false);

  const allFiles = readFileSync(new URL('../src/renderer/components/DiffAllFiles.tsx', import.meta.url), 'utf8');
  assert.match(allFiles, /data-key=\{key\} aria-label=\{withUnseenEscaped\(file\.path\)\} style=\{minHeight === undefined \? undefined : \{ minHeight \}\}>/);
  const drawer = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');
  assert.match(drawer, /const diff = await limitedDiffRead\(\(\) => api\.diffFile\(worktreeId, file\.path, file\.change, full\)\);/);
});

test('the diff filter finds a path by its raw text and by the code point text drawn on screen', () => {
  const listed = [...Array.from({ length: DIFF_FILTER_MIN_FILES }, (_unused, index) => diffFile(`src/part${index}.ts`)), diffFile(SPOOF_PATH)];
  assert.deepEqual(shownFiles(listed, 'U+202E').map((file) => file.path), [SPOOF_PATH]);
  assert.deepEqual(shownFiles(listed, '[u+202e]fdp').map((file) => file.path), [SPOOF_PATH]);
  assert.deepEqual(shownFiles(listed, `${RIGHT_TO_LEFT_OVERRIDE}fdp`).map((file) => file.path), [SPOOF_PATH]);
  assert.deepEqual(shownFiles(listed, 'fdp.exe').map((file) => file.path), [SPOOF_PATH]);
});
