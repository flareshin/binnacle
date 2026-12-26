import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { CodexChange } from '../src/main/codex/codexChanges.ts';
import { editTargets, sameTargets } from '../src/main/codex/editTargets.ts';

function folders(t: TestContext, inside = 'wt') {
  const box = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-targets-')));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const cwd = path.join(box, inside);
  mkdirSync(path.join(cwd, 'src'), { recursive: true });
  writeFileSync(path.join(cwd, 'src/a.ts'), 'a');
  writeFileSync(path.join(box, 'outside.ts'), 'o');
  return { box, cwd };
}

const change = (file: string, movePath: string | null = null): CodexChange => ({ path: file, kind: 'update', movePath, diff: '' });
const reasonFor = (cwd: string, file: string, movePath: string | null = null): string | null => {
  const checked = editTargets(cwd, [change(file, movePath)]);
  return checked.ok ? null : checked.reason;
};

test('files in the worktree are accepted, new or not, also in folders still to be made', (t) => {
  const { cwd } = folders(t);
  const files = ['src/a.ts', 'src/new.ts', 'deep/er/new.ts', '.github/x.yml', '..odd'].map((name) => path.join(cwd, name));
  assert.deepEqual(editTargets(cwd, files.map((file) => change(file))), { ok: true, targets: files.map((file, index) => ({ file, real: file, exists: index === 0 })) });
});

test('a path outside the worktree is refused, as written, through a link, through a link to nothing or as the place a file moves to', (t) => {
  const { box, cwd } = folders(t);
  symlinkSync(box, path.join(cwd, 'up'));
  symlinkSync(path.join(box, 'outside.ts'), path.join(cwd, 'link.ts'));
  symlinkSync(path.join(box, 'not-there.ts'), path.join(cwd, 'dangling.ts'));
  for (const file of ['../outside.ts', '../wt-other/a.ts', 'up/outside.ts', 'up/new/x.ts', 'link.ts', 'dangling.ts', 'dangling.ts/x', 'src/a.ts/x', '.']) {
    assert.match(reasonFor(cwd, path.join(cwd, file)) ?? 'accepted', /outside the worktree/, file);
  }
  assert.match(reasonFor(cwd, path.join(cwd, 'src/a.ts'), path.join(box, 'x.ts')) ?? 'accepted', /outside the worktree/);
});

test('a path that is relative or not in its shortest form is refused', (t) => {
  const { cwd } = folders(t);
  for (const file of ['src/a.ts', `${cwd}/src/../src/a.ts`, `${cwd}//src/a.ts`, '']) assert.match(reasonFor(cwd, file) ?? 'accepted', /not a full path/, file);
});

test('git, claude, Codex and MCP settings are refused at any depth, in any letter case and through a link', (t) => {
  const { cwd } = folders(t);
  mkdirSync(path.join(cwd, '.git/hooks'), { recursive: true });
  symlinkSync(path.join(cwd, '.git'), path.join(cwd, 'innocent'));
  symlinkSync(path.join(cwd, 'src'), path.join(cwd, '.claude'));
  for (const file of ['.git', '.git/hooks/pre-commit', '.GIT/config', 'sub/.git/config', '.claude/settings.json', '.codex/config.toml', '.agents/skills/x', '.mcp.json', 'src/.Mcp.json', '.g\u200cit/config', 'innocent/hooks/x']) {
    assert.match(reasonFor(cwd, path.join(cwd, file)) ?? 'accepted', /never lets Codex change/, file);
  }
  assert.match(reasonFor(cwd, path.join(cwd, 'src/a.ts'), path.join(cwd, '.git/hooks/post-commit')) ?? 'accepted', /never lets Codex change/);
});

test('a worktree that itself lies under a refused name still takes edits', (t) => {
  const { cwd } = folders(t, '.claude/worktrees/one');
  assert.equal(reasonFor(cwd, path.join(cwd, 'src/a.ts')), null);
});

test('a worktree reached through a link takes edits named either way', (t) => {
  const { box, cwd } = folders(t);
  const linked = path.join(box, 'linked');
  symlinkSync(cwd, linked);
  for (const file of [path.join(linked, 'src/a.ts'), path.join(cwd, 'src/a.ts')]) assert.equal(reasonFor(linked, file), null);
});

test('a folder and a file with a second name on the disk are refused', (t) => {
  const { box, cwd } = folders(t);
  linkSync(path.join(box, 'outside.ts'), path.join(cwd, 'hard.ts'));
  assert.match(reasonFor(cwd, path.join(cwd, 'src')) ?? 'accepted', /not a regular file/);
  assert.match(reasonFor(cwd, path.join(cwd, 'hard.ts')) ?? 'accepted', /another name/);
});

test('a missing worktree folder refuses every edit', (t) => {
  const { box } = folders(t);
  const gone = path.join(box, 'gone', 'deeper');
  symlinkSync(path.join(box, 'nowhere'), path.join(box, 'gone'));
  assert.match(reasonFor(gone, path.join(gone, 'a.ts')) ?? 'accepted', /worktree folder cannot be read/);
});

test('targets count as the same only with the same files, places and existence', () => {
  const target = { file: '/w/a', real: '/w/a', exists: true };
  assert.equal(sameTargets([target], [{ ...target }]), true);
  for (const now of [[], [{ ...target, real: '/w/b' }], [{ ...target, exists: false }], [{ ...target, file: '/w/b' }], [target, target]]) assert.equal(sameTargets([target], now), false);
});
