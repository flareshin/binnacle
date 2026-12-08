import assert from 'node:assert/strict';
import fs, { appendFileSync, linkSync, mkdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { ARTIFACT_REFUSALS, readArtifactFile, readRenderSource } from '../src/main/artifactFile.ts';
import { ArtifactReader, changedPaths } from '../src/main/artifacts.ts';
import type { GitRunner } from '../src/main/git.ts';
import { MAX_ARTIFACT_IMAGE_BYTES, MAX_ARTIFACT_IMAGE_PIXELS, type ArtifactContent, type ArtifactList, type ArtifactMeta, type ArtifactType } from '../src/shared/artifacts.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

const OUTSIDE_TEXT = 'text of a file outside the worktree 9c41';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type PromisesHook = 'lstat' | 'realpath';

function hookFsPromises(t: test.TestContext, name: PromisesHook, wrap: (real: (file: string) => Promise<unknown>) => (file: string) => Promise<unknown>): void {
  const promises = fs.promises as unknown as Record<PromisesHook, (file: string) => Promise<unknown>>;
  const real = promises[name];
  promises[name] = wrap(real);
  syncBuiltinESMExports();
  t.after(() => {
    promises[name] = real;
    syncBuiltinESMExports();
  });
}

function sandbox(t: test.TestContext) {
  const box = gitSandbox();
  t.after(box.cleanup);
  const repo = path.join(box.dir, 'work');
  mkdirSync(repo);
  const outside = path.join(box.dir, 'outside');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'report.md'), OUTSIDE_TEXT);
  return { box, repo, outside };
}

function put(folder: string, name: string, content: string | Buffer): string {
  const file = path.join(folder, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

function statusOf(...lines: string[]): GitRunner {
  return async () => ({ ok: true, stdout: lines.map((line) => `${line}\0`).join('') });
}

function names(list: ArtifactList): string[] {
  assert.equal(list.kind, 'read', JSON.stringify(list));
  return list.kind === 'read' ? list.items.map((item) => item.name) : [];
}

function assertRefused(content: ArtifactContent, reason: string | RegExp): void {
  assert.equal(content.kind, 'refused', JSON.stringify(content).slice(0, 300));
  if (content.kind === 'refused') typeof reason === 'string' ? assert.equal(content.reason, reason) : assert.match(content.reason, reason);
  assert.doesNotMatch(JSON.stringify(content), new RegExp(OUTSIDE_TEXT));
}

function le16(value: number): Buffer {
  const out = Buffer.alloc(2);
  out.writeUInt16LE(value);
  return out;
}

function le24(value: number): Buffer {
  return Buffer.from([value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff]);
}

function le32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value);
  return out;
}

function be16(value: number): Buffer {
  const out = Buffer.alloc(2);
  out.writeUInt16BE(value);
  return out;
}

function be32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
}

function riff(chunk: string, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from('RIFF'), le32(body.length + 12), Buffer.from('WEBP'), Buffer.from(chunk), le32(body.length), body]);
}

const IMAGES: Readonly<Record<string, (width: number, height: number) => Buffer>> = {
  png: (width, height) => Buffer.concat([PNG_SIGNATURE, be32(13), Buffer.from('IHDR'), be32(width), be32(height), Buffer.from([8, 6, 0, 0, 0]), Buffer.alloc(4)]),
  gif: (width, height) => Buffer.concat([Buffer.from('GIF89a'), le16(width), le16(height), Buffer.from([0, 0, 0])]),
  jpeg: (width, height) =>
    Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), be16(16), Buffer.from('JFIF\0'), Buffer.alloc(9), Buffer.from([0xff, 0xc2]), be16(17), Buffer.from([8]), be16(height), be16(width), Buffer.alloc(10), Buffer.from([0xff, 0xd9])]),
  webpVp8x: (width, height) => riff('VP8X', Buffer.concat([Buffer.alloc(4), le24(width - 1), le24(height - 1)])),
  webpVp8l: (width, height) => riff('VP8L', Buffer.concat([Buffer.from([0x2f]), le32((width - 1) | ((height - 1) << 14)), Buffer.alloc(4)])),
  webpVp8: (width, height) => riff('VP8 ', Buffer.concat([Buffer.from([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a]), le16(width), le16(height), Buffer.alloc(4)])),
};

const EXTENSION_OF: Readonly<Record<string, string>> = { png: '.png', gif: '.gif', jpeg: '.jpg', webpVp8x: '.webp', webpVp8l: '.webp', webpVp8: '.webp' };

async function readFrom(root: string, name: string, type: ArtifactType = 'markdown'): Promise<ArtifactContent> {
  return readArtifactFile(root, name, type);
}

test('a status line naming ../x.md, ./x.md, a//b.md or docs/../x.md is not listed, and nothing outside the worktree is statted', async (t) => {
  const { box, repo } = sandbox(t);
  put(box.dir, 'escape.md', OUTSIDE_TEXT);
  for (const name of ['dot.md', 'a/b.md', 'inside.md', 'ok.md']) put(repo, name, 'x');
  const statted: string[] = [];
  hookFsPromises(t, 'lstat', (real) => async (file) => {
    statted.push(file);
    return real(file);
  });
  const reader = new ArtifactReader(statusOf('AM ../escape.md', '?? ./dot.md', '?? a//b.md', '?? docs/../inside.md', '?? ok.md', '?? ../outside/report.md'), () => repo);
  assert.deepEqual(names(await reader.list('w1')), ['ok.md']);
  assert.deepEqual(statted.filter((file) => !file.startsWith(`${repo}${path.sep}`)), []);
  assert.deepEqual(statted, [path.join(repo, 'ok.md')]);
});

test('a read of a name with a .. component is refused even when it resolves back inside the worktree', async (t) => {
  const { repo } = sandbox(t);
  put(repo, 'report.md', 'inside');
  mkdirSync(path.join(repo, 'docs'));
  assertRefused(await readFrom(repo, 'docs/../report.md'), ARTIFACT_REFUSALS.outside);
  assertRefused(await readFrom(repo, '../outside/report.md'), ARTIFACT_REFUSALS.outside);
  assertRefused(await readFrom(repo, './report.md'), ARTIFACT_REFUSALS.outside);
  assertRefused(await readFrom(repo, 'docs//report.md'), ARTIFACT_REFUSALS.outside);
});

test('a file whose real path turns out to be outside the worktree is refused even when no link was seen on the way', async (t) => {
  const { repo, outside } = sandbox(t);
  const file = put(repo, 'report.md', 'inside');
  hookFsPromises(t, 'realpath', (real) => async (target) => (target === file ? path.join(outside, 'report.md') : real(target)));
  assertRefused(await readFrom(repo, 'report.md'), ARTIFACT_REFUSALS.outside);
});

test('a hard link made between the open and the last check is refused, not read', async (t) => {
  const { repo, outside } = sandbox(t);
  const file = put(repo, 'report.md', 'inside');
  let calls = 0;
  hookFsPromises(t, 'lstat', (real) => async (target) => {
    if (target === file && ++calls === 3) linkSync(file, path.join(outside, 'second-name.md'));
    return real(target);
  });
  assertRefused(await readFrom(repo, 'report.md'), ARTIFACT_REFUSALS.hardLinked);
  assert.equal(calls, 3);
});

test('a file rewritten after its descriptor was checked and before its bytes were read is refused, for the Source read and the render read alike, so neither can carry the stamp of other bytes', async (t) => {
  const { repo } = sandbox(t);
  const file = put(repo, 'page.html', '<p>first version</p>');
  for (const read of [() => readArtifactFile(repo, 'page.html', 'source'), () => readRenderSource(repo, 'page.html')]) {
    let rewritten = false;
    hookFsPromises(t, 'realpath', (real) => async (target) => {
      if (target.endsWith('page.html') && !rewritten) {
        rewritten = true;
        appendFileSync(file, '<p>more</p>');
      }
      return real(target);
    });
    assert.deepEqual(await read(), { kind: 'refused', reason: ARTIFACT_REFUSALS.changed });
    assert.equal(rewritten, true);
  }
});

test('an image whose bytes grow past 5 MiB after it was opened is refused by the read cap on its own', async (t) => {
  const { repo } = sandbox(t);
  const file = put(repo, 'shot.png', IMAGES.png!(10, 10));
  let calls = 0;
  hookFsPromises(t, 'lstat', (real) => async (target) => {
    if (target === file && ++calls === 3) fs.appendFileSync(file, Buffer.alloc(MAX_ARTIFACT_IMAGE_BYTES));
    return real(target);
  });
  assertRefused(await readFrom(repo, 'shot.png', 'image'), ARTIFACT_REFUSALS.imageTooLarge);
});

test('an image over 5 MiB on disk is refused by the size check before any byte is read', async (t) => {
  const { repo } = sandbox(t);
  const file = put(repo, 'huge.png', Buffer.concat([IMAGES.png!(10, 10), Buffer.alloc(MAX_ARTIFACT_IMAGE_BYTES)]));
  const probe = await fs.promises.open(file, 'r');
  const handlePrototype = Object.getPrototypeOf(probe) as { read: (...args: unknown[]) => Promise<unknown> };
  await probe.close();
  const reads = t.mock.method(handlePrototype, 'read');
  assertRefused(await readFrom(repo, 'huge.png', 'image'), ARTIFACT_REFUSALS.imageTooLarge);
  assert.equal(reads.mock.callCount(), 0);
});

test(`each image format is read up to ${MAX_ARTIFACT_IMAGE_PIXELS / 1_000_000} megapixels from its header and refused above, and an unreadable header is refused`, async (t) => {
  const { repo } = sandbox(t);
  assert.equal(MAX_ARTIFACT_IMAGE_PIXELS, 64_000_000);
  for (const [format, build] of Object.entries(IMAGES)) {
    const extension = EXTENSION_OF[format]!;
    put(repo, `fits-${format}${extension}`, build(8000, 8000));
    put(repo, `over-${format}${extension}`, build(8001, 8000));
    const fits = await readFrom(repo, `fits-${format}${extension}`, 'image');
    assert.equal(fits.kind, 'image', `${format}: ${JSON.stringify(fits).slice(0, 200)}`);
    assertRefused(await readFrom(repo, `over-${format}${extension}`, 'image'), 'The image is 8001 × 8000 pixels; binnacle shows images up to 64 megapixels.');
  }
  put(repo, 'no-frame.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]));
  put(repo, 'short.png', PNG_SIGNATURE);
  put(repo, 'odd.webp', riff('VP8Z', Buffer.alloc(10)));
  for (const name of ['no-frame.jpg', 'short.png', 'odd.webp']) assertRefused(await readFrom(repo, name, 'image'), ARTIFACT_REFUSALS.imageSizeUnknown);
});

test('the MIME comes from the bytes: each format named with another format\'s extension is refused, never sent under the wrong type', async (t) => {
  const { repo } = sandbox(t);
  const disguises: Array<[name: string, bytes: Buffer, label: string]> = [
    ['jpeg-as.png', IMAGES.jpeg!(4, 4), 'PNG'],
    ['png-as.jpg', IMAGES.png!(4, 4), 'JPEG'],
    ['webp-as.gif', IMAGES.webpVp8x!(4, 4), 'GIF'],
    ['gif-as.webp', IMAGES.gif!(4, 4), 'WebP'],
  ];
  for (const [name, bytes, label] of disguises) {
    put(repo, name, bytes);
    assertRefused(await readFrom(repo, name, 'image'), new RegExp(`not a ${label} image`));
  }
});

test('a path through a folder ending in .asar is neither listed nor read, and a name with an unseen character is not listed', async (t) => {
  const { repo } = sandbox(t);
  put(repo, 'tool.asar/notes.md', 'x');
  put(repo, 'evil‮gnp.md', 'x');
  put(repo, 'ok.md', 'x');
  const reader = new ArtifactReader(statusOf('?? tool.asar/notes.md', '?? evil‮gnp.md', '?? ok.md'), () => repo);
  assert.deepEqual(names(await reader.list('w1')), ['ok.md']);
  assertRefused(await readFrom(repo, 'tool.asar/notes.md'), ARTIFACT_REFUSALS.asarPath);
});

test('a rename lists its new path only, and the entry after it is still read', () => {
  assert.deepEqual(changedPaths('R  docs/new.md\0docs/old.md\0?? out/next.md\0'), ['docs/new.md', 'out/next.md']);
  assert.deepEqual(changedPaths('C  copy.md\0source.md\0 D gone.md\0 M kept.md\0'), ['copy.md', 'kept.md']);
});

test('reads run one at a time across a worktree, and the same file asked for twice at once is read once', async (t) => {
  const { repo } = sandbox(t);
  for (const name of ['a.md', 'b.md', 'c.md']) put(repo, name, name);
  let active = 0;
  let mostActive = 0;
  const started: string[] = [];
  const reader = new ArtifactReader(statusOf('?? a.md', '?? b.md', '?? c.md'), () => repo, async (_root, name) => {
    started.push(name);
    active++;
    mostActive = Math.max(mostActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    return { kind: 'text', format: 'markdown', text: name, cut: false, stamp: 'stamp-1' };
  });
  const list = await reader.list('w1');
  const ids = new Map((list.kind === 'read' ? list.items : ([] as ArtifactMeta[])).map((item) => [item.name, item.id]));
  const reads = await Promise.all(['a.md', 'a.md', 'b.md', 'c.md', 'a.md'].map((name) => reader.read('w1', ids.get(name)!)));
  assert.deepEqual(reads.map((content) => (content.kind === 'text' ? content.text : content.kind)), ['a.md', 'a.md', 'b.md', 'c.md', 'a.md']);
  assert.equal(mostActive, 1);
  assert.deepEqual([...started].sort(), ['a.md', 'b.md', 'c.md']);
});
