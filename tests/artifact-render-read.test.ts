import assert from 'node:assert/strict';
import { mkdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ARTIFACT_REFUSALS, readArtifactFile, readRenderSource } from '../src/main/artifactFile.ts';
import { RENDER_REFUSALS, type RenderedKind, type RenderRead } from '../src/main/artifactRender.ts';
import { ArtifactReader } from '../src/main/artifacts.ts';
import { MAX_RENDER_WIDTH, MAX_RENDERED_SOURCE_BYTES, MIN_RENDER_WIDTH, type ArtifactList } from '../src/shared/artifacts.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

const OUTSIDE_TEXT = '<p>outside the worktree 51d0</p>';

function fixture(t: test.TestContext) {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('work');
  const outside = path.join(box.dir, 'outside');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'page.html'), OUTSIDE_TEXT);
  const painted: Array<{ kind: RenderedKind; width: number; read: RenderRead }> = [];
  const painter = {
    paint: async (read: RenderRead, kind: RenderedKind, width: number) => {
      painted.push({ kind, width, read });
      return { kind: 'picture' as const, dataUrl: 'data:image/png;base64,', width, height: 1, cut: false, stamp: 'stamp' };
    },
  };
  const reader = new ArtifactReader(box.git, (worktreeId) => (worktreeId === 'w1' ? repo : null), undefined, { painter });
  return { repo, outside, reader, painted };
}

async function idOf(reader: ArtifactReader, name: string): Promise<string> {
  const list: ArtifactList = await reader.list('w1');
  const item = list.kind === 'read' ? list.items.find((candidate) => candidate.name === name) : undefined;
  assert.ok(item, `${name} is not listed`);
  return item.id;
}

test('render asks the painter for a listed HTML or SVG file by its id, with the width clamped by main, and reads only that file', async (t) => {
  const { repo, reader, painted } = fixture(t);
  writeFileSync(path.join(repo, 'report.html'), '<h1>report</h1>');
  writeFileSync(path.join(repo, 'flow.SVG'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  await reader.render('w1', await idOf(reader, 'report.html'), 287.6);
  await reader.render('w1', await idOf(reader, 'flow.SVG'), 99999);
  await reader.render('w1', await idOf(reader, 'report.html'), -5);
  assert.deepEqual(painted.map(({ kind, width }) => [kind, width]), [['html', 288], ['svg', MAX_RENDER_WIDTH], ['html', MIN_RENDER_WIDTH]]);
  const read = await painted[0]!.read();
  assert.equal(read.kind === 'source' && read.text, '<h1>report</h1>');
});

test('render refuses an id that is not listed, an id from another worktree and a file that is not HTML or SVG, before any read', async (t) => {
  const { repo, reader, painted } = fixture(t);
  writeFileSync(path.join(repo, 'notes.md'), '# notes');
  const notes = await idOf(reader, 'notes.md');
  assert.deepEqual(await reader.render('w1', notes, 300), { kind: 'refused', reason: RENDER_REFUSALS.notRendered });
  assert.deepEqual(await reader.render('w1', `f${'0'.repeat(24)}`, 300), { kind: 'refused', reason: 'This file is not in the current list; refresh the list.' });
  assert.deepEqual(await reader.render('w2', notes, 300), { kind: 'refused', reason: 'This file is not in the current list; refresh the list.' });
  assert.equal(painted.length, 0);
});

test('a file over the render cap is refused whole, never rendered from its first bytes; exactly the cap is read whole', async (t) => {
  const { repo } = fixture(t);
  writeFileSync(path.join(repo, 'big.html'), Buffer.alloc(MAX_RENDERED_SOURCE_BYTES + 1, 0x61));
  writeFileSync(path.join(repo, 'fits.html'), Buffer.alloc(MAX_RENDERED_SOURCE_BYTES, 0x61));
  assert.deepEqual(await readRenderSource(repo, 'big.html'), { kind: 'refused', reason: ARTIFACT_REFUSALS.renderTooLarge });
  const fits = await readRenderSource(repo, 'fits.html');
  assert.equal(fits.kind === 'source' && fits.text.length, MAX_RENDERED_SOURCE_BYTES);
  assert.equal(ARTIFACT_REFUSALS.renderTooLarge, 'The file is larger than 4 MB; binnacle renders HTML and SVG files up to 4 MB.');
});

test('the render read keeps the checks of the text read: a symlink, a link through a parent folder and a NUL byte are refused', async (t) => {
  const { repo, outside } = fixture(t);
  symlinkSync(path.join(outside, 'page.html'), path.join(repo, 'linked.html'));
  symlinkSync(outside, path.join(repo, 'folder'));
  writeFileSync(path.join(repo, 'binary.html'), Buffer.from('<p>a\u0000b</p>'));
  for (const name of ['linked.html', 'folder/page.html', 'binary.html', '../outside/page.html']) {
    const read = await readRenderSource(repo, name);
    assert.equal(read.kind, 'refused', name);
    assert.doesNotMatch(JSON.stringify(read), /51d0/);
  }
});

test('the Source read and the render read of one file carry the same stamp, and a rewrite that puts the old modification time back still changes it', async (t) => {
  const { repo } = fixture(t);
  const file = path.join(repo, 'page.html');
  const fixedTime = 1_765_190_000;
  writeFileSync(file, '<p>first</p>');
  utimesSync(file, fixedTime, fixedTime);
  const source = await readArtifactFile(repo, 'page.html', 'source');
  const rendered = await readRenderSource(repo, 'page.html');
  assert.equal(source.kind, 'text');
  assert.equal(rendered.kind, 'source');
  if (source.kind !== 'text' || rendered.kind !== 'source') return;
  assert.equal(source.stamp, rendered.stamp);
  const before = statSync(file);
  writeFileSync(file, '<p>other</p>');
  utimesSync(file, fixedTime, fixedTime);
  assert.equal(statSync(file).mtimeMs, before.mtimeMs);
  assert.equal(statSync(file).size, before.size);
  const again = await readRenderSource(repo, 'page.html');
  assert.notEqual(again.kind === 'source' && again.stamp, source.stamp);
});

test('Source and the picture decode the same bytes the same way: a UTF-16 byte order mark, a UTF-8 one and an invalid sequence give the text Source shows', async (t) => {
  const { repo } = fixture(t);
  const cases: Array<[string, Buffer]> = [
    ['utf16.html', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('ＡＰＰＲＯＶＥ承認승인', 'utf16le')])],
    ['utf8bom.html', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<p>승인</p>')])],
    ['invalid.html', Buffer.from([0x3c, 0x70, 0x3e, 0xc3, 0x28, 0x3c, 0x2f, 0x70, 0x3e])],
  ];
  for (const [name, bytes] of cases) {
    writeFileSync(path.join(repo, name), bytes);
    const source = await readArtifactFile(repo, name, 'source');
    const rendered = await readRenderSource(repo, name);
    assert.ok(source.kind === 'text' && rendered.kind === 'source', name);
    if (source.kind !== 'text' || rendered.kind !== 'source') continue;
    assert.equal(rendered.text, source.text, name);
  }
});
