import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { linkSync, mkdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ArtifactReader, MAX_STATTED_ARTIFACT_CANDIDATES } from '../src/main/artifacts.ts';
import { filterFindingFile } from '../src/renderer/state/artifactsView.ts';
import { MAX_ARTIFACT_IMAGE_BYTES, MAX_ARTIFACT_TEXT_BYTES, MAX_LISTED_ARTIFACTS, type ArtifactContent, type ArtifactList, type ArtifactMeta } from '../src/shared/artifacts.ts';
import { gitSandbox } from './helpers/gitFixture.ts';
import type { GitRunner } from '../src/main/git.ts';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const OUTSIDE_TEXT = 'text of a file outside the worktree 7f3a';

function fixture(t: test.TestContext) {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = box.initRepo('work');
  const other = box.initRepo('other');
  const outside = path.join(box.dir, 'outside');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'report.md'), OUTSIDE_TEXT);
  const reader = new ArtifactReader(box.git, (worktreeId) => (worktreeId === 'w1' ? repo : worktreeId === 'w2' ? other : null));
  return { box, repo, other, outside, reader };
}

function write(folder: string, name: string, content: string | Buffer, modifiedSecondsAgo = 0): void {
  const file = path.join(folder, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  const when = new Date(Date.now() - modifiedSecondsAgo * 1000);
  utimesSync(file, when, when);
}

function items(list: ArtifactList): ArtifactMeta[] {
  assert.equal(list.kind, 'read', JSON.stringify(list));
  return list.kind === 'read' ? list.items : [];
}

async function idOf(reader: ArtifactReader, worktreeId: string, name: string): Promise<string> {
  const item = items(await reader.list(worktreeId)).find((candidate) => candidate.name === name);
  assert.ok(item, `${name} is not listed`);
  return item.id;
}

function withoutStamp(content: ArtifactContent): unknown {
  if (content.kind !== 'text') return content;
  const { stamp, ...rest } = content;
  assert.match(stamp, /^\d+:\d+:[\d.]+:[\d.]+$/);
  return rest;
}

function assertRefused(content: ArtifactContent, reason: RegExp): void {
  assert.equal(content.kind, 'refused', JSON.stringify(content).slice(0, 300));
  if (content.kind === 'refused') assert.match(content.reason, reason);
  assert.doesNotMatch(JSON.stringify(content), new RegExp(OUTSIDE_TEXT));
}

test('a clean worktree lists nothing, and an unknown worktree reads as failed', async (t) => {
  const { reader } = fixture(t);
  assert.deepEqual(await reader.list('w1'), { kind: 'read', items: [], more: false, filter: '' });
  assert.deepEqual(await reader.list('w9'), { kind: 'failed', error: 'Unknown worktree' });
});

test('only files with a table extension are listed, newest first, with their type and size; a tracked modified .md is listed and code is not', async (t) => {
  const { repo, reader } = fixture(t);
  write(repo, 'README.md', 'changed readme\n', 50);
  write(repo, 'out/report.md', '# Report\n', 10);
  write(repo, 'out/data.json', '{"a":1}', 20);
  write(repo, 'out/Shot.PNG', PNG_SIGNATURE, 30);
  write(repo, 'page.html', '<script>x</script>', 40);
  write(repo, 'chart.svg', '<svg/>', 60);
  write(repo, 'run.log', 'line\n', 70);
  for (const code of ['main.ts', 'tool.py', 'Makefile', 'lib.rs', '.env']) write(repo, code, 'code', 1);
  const listed = items(await reader.list('w1'));
  assert.deepEqual(
    listed.map(({ name, type, bytes }) => [name, type, bytes]),
    [
      ['out/report.md', 'markdown', 9],
      ['out/data.json', 'text', 7],
      ['out/Shot.PNG', 'image', 8],
      ['page.html', 'source', 18],
      ['README.md', 'markdown', 15],
      ['chart.svg', 'source', 6],
      ['run.log', 'text', 5],
    ],
  );
  for (const item of listed) {
    assert.match(item.id, /^f[0-9a-f]{24}$/);
    assert.ok(!Number.isNaN(Date.parse(item.modifiedAt)));
  }
});

test('the list stops at 200 newest files and says more exist; at exactly 200 it does not', async (t) => {
  const { repo, reader } = fixture(t);
  for (let index = 0; index < MAX_LISTED_ARTIFACTS; index++) write(repo, `notes/n${String(index).padStart(3, '0')}.txt`, 'x', index + 10);
  const exact = await reader.list('w1');
  assert.equal(items(exact).length, MAX_LISTED_ARTIFACTS);
  assert.equal(exact.kind === 'read' && exact.more, false);
  for (let index = 0; index < 5; index++) write(repo, `notes/old${index}.txt`, 'x', 10_000 + index);
  const over = await reader.list('w1');
  assert.equal(items(over).length, MAX_LISTED_ARTIFACTS);
  assert.equal(over.kind === 'read' && over.more, true);
  assert.equal(items(over)[0]!.name, 'notes/n000.txt');
  assert.equal(items(over).some((item) => item.name.startsWith('notes/old')), false);
});

test('a symlink, a file under an ignored folder and a deleted file are not listed', async (t) => {
  const { box, repo, outside, reader } = fixture(t);
  box.commitFile(repo, '.gitignore', 'build/\n');
  box.commitFile(repo, 'gone.md', 'x');
  rmSync(path.join(repo, 'gone.md'));
  write(repo, 'build/report.md', 'ignored');
  symlinkSync(path.join(outside, 'report.md'), path.join(repo, 'link.md'));
  write(repo, 'kept.md', 'kept');
  assert.deepEqual(items(await reader.list('w1')).map((item) => item.name), ['kept.md']);
});

test('ids stay the same for a file that stays listed, and a forged, stale or other-worktree id is refused', async (t) => {
  const { box, repo, other, reader } = fixture(t);
  write(repo, 'report.md', 'hello');
  write(other, 'report.md', 'other');
  const first = await idOf(reader, 'w1', 'report.md');
  assert.equal(await idOf(reader, 'w1', 'report.md'), first);
  await idOf(reader, 'w2', 'report.md');
  assertRefused(await reader.read('w2', first), /not in the current list/);
  assertRefused(await reader.read('w1', `f${'0'.repeat(24)}`), /not in the current list/);
  assertRefused(await reader.read('w9', first), /not in the current list/);
  assert.deepEqual(withoutStamp(await reader.read('w1', first)), { kind: 'text', format: 'markdown', text: 'hello', cut: false });
  box.fixtureGit(repo, 'add', 'report.md');
  box.fixtureGit(repo, 'commit', '-q', '-m', 'report');
  assert.deepEqual(items(await reader.list('w1')), []);
  assertRefused(await reader.read('w1', first), /not in the current list/);
});

test('a listed file swapped for a symlink to an outside file, or read through a parent folder swapped for a symlink, returns no outside bytes', async (t) => {
  const { repo, outside, reader } = fixture(t);
  write(repo, 'report.md', 'inside');
  write(repo, 'docs/report.md', 'inside docs');
  const direct = await idOf(reader, 'w1', 'report.md');
  const nested = await idOf(reader, 'w1', 'docs/report.md');
  rmSync(path.join(repo, 'report.md'));
  symlinkSync(path.join(outside, 'report.md'), path.join(repo, 'report.md'));
  renameSync(path.join(repo, 'docs'), path.join(repo, 'docs-moved'));
  symlinkSync(outside, path.join(repo, 'docs'));
  assertRefused(await reader.read('w1', direct), /symbolic link/);
  assertRefused(await reader.read('w1', nested), /symbolic link/);
});

test('a hard-linked file, a file swapped for a pipe and a folder swapped in are refused without hanging', async (t) => {
  const { repo, outside, reader } = fixture(t);
  write(repo, 'linked.md', 'x');
  write(repo, 'pipe.log', 'x');
  write(repo, 'folder.txt', 'x');
  const linked = await idOf(reader, 'w1', 'linked.md');
  const pipe = await idOf(reader, 'w1', 'pipe.log');
  const folder = await idOf(reader, 'w1', 'folder.txt');
  rmSync(path.join(repo, 'linked.md'));
  linkSync(path.join(outside, 'report.md'), path.join(repo, 'linked.md'));
  rmSync(path.join(repo, 'pipe.log'));
  execFileSync('/usr/bin/mkfifo', [path.join(repo, 'pipe.log')]);
  rmSync(path.join(repo, 'folder.txt'));
  mkdirSync(path.join(repo, 'folder.txt'));
  assertRefused(await reader.read('w1', linked), /more than one hard link/);
  assertRefused(await reader.read('w1', pipe), /not a regular file/);
  assertRefused(await reader.read('w1', folder), /not a regular file/);
});

test('text over 1 MiB is cut at the limit on a character boundary and flagged; a file with NUL bytes is refused as binary', async (t) => {
  const { repo, reader } = fixture(t);
  write(repo, 'big.log', `a${'é'.repeat(MAX_ARTIFACT_TEXT_BYTES / 2)}`);
  write(repo, 'blob.txt', Buffer.from([0x68, 0x69, 0x00, 0x01]));
  const big = await reader.read('w1', await idOf(reader, 'w1', 'big.log'));
  assert.equal(big.kind, 'text');
  if (big.kind === 'text') {
    assert.equal(big.cut, true);
    assert.equal(Buffer.byteLength(big.text), MAX_ARTIFACT_TEXT_BYTES - 1);
    assert.equal(big.text.includes('�'), false);
  }
  assertRefused(await reader.read('w1', await idOf(reader, 'w1', 'blob.txt')), /binary/);
});

test('an image is sent as a data URL with the MIME of its verified signature; a .png that is not a PNG and an image over 5 MiB are refused', async (t) => {
  const { repo, reader } = fixture(t);
  const png = Buffer.concat([PNG_SIGNATURE, Buffer.from([0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 6, 0, 0, 0])]);
  write(repo, 'shot.png', png);
  write(repo, 'photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x02, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9]));
  write(repo, 'anim.gif', Buffer.concat([Buffer.from('GIF89a'), Buffer.from([2, 0, 1, 0, 0, 0, 0])]));
  write(repo, 'pic.webp', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8X'), Buffer.from([10, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0])]));
  write(repo, 'fake.png', Buffer.from('<svg onload="alert(1)"/>'));
  write(repo, 'jpeg-as.png', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]));
  write(repo, 'huge.png', Buffer.concat([PNG_SIGNATURE, Buffer.alloc(MAX_ARTIFACT_IMAGE_BYTES)]));
  assert.deepEqual(await reader.read('w1', await idOf(reader, 'w1', 'shot.png')), { kind: 'image', mime: 'image/png', dataUrl: `data:image/png;base64,${png.toString('base64')}` });
  const mimes = [];
  for (const name of ['photo.jpg', 'anim.gif', 'pic.webp']) {
    const content = await reader.read('w1', await idOf(reader, 'w1', name));
    mimes.push(content.kind === 'image' ? content.mime : content.kind);
  }
  assert.deepEqual(mimes, ['image/jpeg', 'image/gif', 'image/webp']);
  assertRefused(await reader.read('w1', await idOf(reader, 'w1', 'fake.png')), /not a PNG image/);
  assertRefused(await reader.read('w1', await idOf(reader, 'w1', 'jpeg-as.png')), /not a PNG image/);
  assertRefused(await reader.read('w1', await idOf(reader, 'w1', 'huge.png')), /larger than 5 MB/);
});

test('.html and .svg come back as source text, never as an image or a page', async (t) => {
  const { repo, reader } = fixture(t);
  write(repo, 'page.html', '<script>alert(1)</script>');
  write(repo, 'chart.svg', '<svg onload="alert(1)"><circle r="9"/></svg>');
  assert.deepEqual(withoutStamp(await reader.read('w1', await idOf(reader, 'w1', 'page.html'))), { kind: 'text', format: 'source', text: '<script>alert(1)</script>', cut: false });
  assert.deepEqual(withoutStamp(await reader.read('w1', await idOf(reader, 'w1', 'chart.svg'))), { kind: 'text', format: 'source', text: '<svg onload="alert(1)"><circle r="9"/></svg>', cut: false });
});

test('two list calls for one worktree at once share one git status reading', async (t) => {
  const { repo } = fixture(t);
  write(repo, 'report.md', 'x');
  let statusCalls = 0;
  const git: GitRunner = async () => {
    statusCalls++;
    return { ok: true, stdout: '?? report.md\0' };
  };
  const reader = new ArtifactReader(git, () => repo);
  const [first, second] = await Promise.all([reader.list('w1'), reader.list('w1')]);
  assert.equal(statusCalls, 1);
  assert.deepEqual(first, second);
  await reader.list('w1');
  assert.equal(statusCalls, 2);
});

test('a filter matches the path in any letter case before the 200 cut, so an older file can be listed and read', async (t) => {
  const { repo, reader } = fixture(t);
  for (let index = 0; index < MAX_LISTED_ARTIFACTS; index++) write(repo, `notes/n${String(index).padStart(3, '0')}.txt`, 'x', index + 10);
  write(repo, 'archive/Old-Weekly.md', 'old report', 10_000);
  assert.equal(items(await reader.list('w1')).some((item) => item.name === 'archive/Old-Weekly.md'), false);

  const filtered = await reader.list('w1', '  old-WEEKLY ');
  assert.deepEqual(items(filtered).map((item) => item.name), ['archive/Old-Weekly.md']);
  assert.equal(filtered.kind === 'read' && filtered.filter, 'old-WEEKLY');
  assert.equal(filtered.kind === 'read' && filtered.more, false);
  const read = await reader.read('w1', items(filtered)[0]!.id);
  assert.equal(read.kind === 'text' && read.text, 'old report');

  const none = await reader.list('w1', 'no-such-name');
  assert.deepEqual(items(none), []);
});

test('a filter is applied to the changed paths before the cap on files looked at', async (t) => {
  const { repo } = fixture(t);
  write(repo, 'late/target.md', 'found');
  const missing = Array.from({ length: MAX_STATTED_ARTIFACT_CANDIDATES }, (_, index) => `?? gone/g${index}.md`);
  const git: GitRunner = async () => ({ ok: true, stdout: [...missing, '?? late/target.md'].join('\0') + '\0' });
  const reader = new ArtifactReader(git, () => repo);
  const unfiltered = await reader.list('w1');
  assert.deepEqual(items(unfiltered), []);
  assert.equal(unfiltered.kind === 'read' && unfiltered.more, true);
  assert.deepEqual(items(await reader.list('w1', 'target')).map((item) => item.name), ['late/target.md']);
});

test('lists with different filters are not shared, and run one after another so the latest request decides which ids can be read', async (t) => {
  const { repo } = fixture(t);
  write(repo, 'alpha.md', 'a');
  write(repo, 'beta.md', 'b');
  const releases: Array<() => void> = [];
  const git: GitRunner = () =>
    new Promise((resolve) => releases.push(() => resolve({ ok: true, stdout: '?? alpha.md\0?? beta.md\0' })));
  const reader = new ArtifactReader(git, () => repo);
  const alpha = reader.list('w1', 'alpha');
  const beta = reader.list('w1', 'beta');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(releases.length, 1, 'the second list waits for the first');
  releases[0]!();
  assert.deepEqual(items(await alpha).map((item) => item.name), ['alpha.md']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(releases.length, 2);
  releases[1]!();
  const betaItems = items(await beta);
  assert.deepEqual(betaItems.map((item) => item.name), ['beta.md']);
  assert.equal((await reader.read('w1', betaItems[0]!.id)).kind, 'text');
  assertRefused(await reader.read('w1', items(await alpha)[0]!.id), /not in the current list/);
});

test('a list asked again for an earlier filter, while a newer filter waits, runs again after it instead of sharing the earlier read', async (t) => {
  const { repo } = fixture(t);
  write(repo, 'alpha.md', 'a');
  write(repo, 'beta.md', 'b');
  const releases: Array<() => void> = [];
  const git: GitRunner = () => new Promise((resolve) => releases.push(() => resolve({ ok: true, stdout: '?? alpha.md\0?? beta.md\0' })));
  const reader = new ArtifactReader(git, () => repo);
  const first = reader.list('w1', '');
  const filtered = reader.list('w1', 'beta');
  const again = reader.list('w1', '');
  assert.notEqual(again, first);
  assert.equal(reader.list('w1', ''), again, 'the same filter as the newest request shares it');
  for (let step = 0; step < 3; step++) {
    while (releases.length <= step) await new Promise((resolve) => setTimeout(resolve, 5));
    releases[step]!();
  }
  assert.equal(releases.length, 3);
  assert.deepEqual(items(await first).map((item) => item.name).sort(), ['alpha.md', 'beta.md']);
  assert.deepEqual(items(await filtered).map((item) => item.name), ['beta.md']);
  const latest = items(await again);
  assert.deepEqual(latest.map((item) => item.name).sort(), ['alpha.md', 'beta.md']);
  for (const item of latest) assert.equal((await reader.read('w1', item.id)).kind, 'text', item.name);
});

test('the lookup an open file uses, by its own path, finds it past the newest 200 whatever filter is typed, and misses it only once it left the changed files', async (t) => {
  const { repo, reader } = fixture(t);
  for (let index = 0; index < MAX_LISTED_ARTIFACTS; index++) write(repo, `notes/n${String(index).padStart(3, '0')}.txt`, 'x', index + 10);
  write(repo, 'archive/notes.md', 'old', 10_000);
  const found = await reader.list('w1', filterFindingFile('archive/notes.md'));
  assert.ok(items(found).some((item) => item.name === 'archive/notes.md'));
  rmSync(path.join(repo, 'archive/notes.md'));
  assert.equal(items(await reader.list('w1', filterFindingFile('archive/notes.md'))).some((item) => item.name === 'archive/notes.md'), false);
});
