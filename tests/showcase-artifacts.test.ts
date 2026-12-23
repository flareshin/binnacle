import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import { artifactTypeOf, isArtifactId, MAX_ARTIFACT_IMAGE_BYTES, MAX_ARTIFACT_TEXT_BYTES, MAX_LISTED_ARTIFACTS, type ArtifactMeta } from '../src/shared/artifacts.ts';
import { BASES, SCENES, SNAPSHOT, WORKTREE } from '../scripts/showcase/fixtures.ts';
import { binaryCandidates } from '../src/main/binaries.ts';
import { isStartableBase } from '../src/main/worktreeOps.ts';
import { showcaseApi } from '../scripts/showcase/showcaseApi.ts';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const workspace = sceneOrThrow('workspace');
const api = showcaseApi(workspace);

function sceneOrThrow(name: string) {
  const scene = SCENES[name];
  if (scene === undefined) throw new Error(`the showcase has no ${name} scene`);
  return scene;
}

async function listedItems(): Promise<ArtifactMeta[]> {
  const list = await api.artifactsList(workspace.worktreeId, '');
  assert.equal(list.kind, 'read');
  if (list.kind !== 'read') return [];
  assert.equal(list.more, false);
  return list.items;
}

test('the workspace worktree lists a report, an image, data files and a page, each with a real id, the type its name gives and newest first', async () => {
  const items = await listedItems();
  assert.ok(items.length > 0 && items.length <= MAX_LISTED_ARTIFACTS);
  for (const item of items) {
    assert.ok(isArtifactId(item.id), `${item.name} has id ${item.id}`);
    assert.equal(item.type, artifactTypeOf(item.name), item.name);
    assert.equal(new Date(item.modifiedAt).toISOString(), item.modifiedAt);
  }
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
  const times = items.map((item) => Date.parse(item.modifiedAt));
  assert.deepEqual(times, [...times].sort((left, right) => right - left));
  assert.deepEqual([...new Set(items.map((item) => item.type))].sort(), ['image', 'markdown', 'source', 'text']);
});

test('every listed file reads as the kind its type says, with exactly as many bytes as the list reports', async () => {
  for (const item of await listedItems()) {
    const content = await api.artifactsRead(workspace.worktreeId, item.id);
    if (item.type === 'image') {
      assert.equal(content.kind, 'image', item.name);
      if (content.kind !== 'image') continue;
      assert.equal(content.mime, 'image/png');
      const prefix = 'data:image/png;base64,';
      assert.ok(content.dataUrl.startsWith(prefix));
      const bytes = Buffer.from(content.dataUrl.slice(prefix.length), 'base64');
      assert.equal(bytes.length, item.bytes);
      assert.ok(bytes.length <= MAX_ARTIFACT_IMAGE_BYTES);
      assert.ok(bytes.subarray(0, 8).equals(PNG_SIGNATURE));
    } else {
      assert.equal(content.kind, 'text', item.name);
      if (content.kind !== 'text') continue;
      assert.equal(content.format, item.type);
      assert.equal(content.cut, false);
      assert.equal(Buffer.byteLength(content.text, 'utf8'), item.bytes);
      assert.ok(item.bytes <= MAX_ARTIFACT_TEXT_BYTES);
    }
  }
});

test('the showcase image is a PNG a decoder accepts: every chunk checksum holds and the pixel data fills the declared size', async () => {
  const image = (await listedItems()).find((item) => item.type === 'image');
  assert.ok(image);
  const content = await api.artifactsRead(workspace.worktreeId, image.id);
  assert.equal(content.kind, 'image');
  if (content.kind !== 'image') return;
  const png = Buffer.from(content.dataUrl.split(',')[1] ?? '', 'base64');
  const chunks: Array<{ type: string; data: Buffer }> = [];
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    const typed = png.subarray(offset + 4, offset + 8 + length);
    assert.equal(png.readUInt32BE(offset + 8 + length), crc32(typed), `checksum of chunk at ${offset}`);
    chunks.push({ type: typed.subarray(0, 4).toString('latin1'), data: typed.subarray(4) });
    offset += length + 12;
  }
  assert.deepEqual(chunks.map((chunk) => chunk.type), ['IHDR', 'IDAT', 'IEND']);
  const header = chunks[0]?.data ?? Buffer.alloc(0);
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  assert.deepEqual([...header.subarray(8)], [8, 2, 0, 0, 0]);
  const pixels = inflateSync(chunks[1]?.data ?? Buffer.alloc(0));
  assert.equal(pixels.length, height * (1 + width * 3));
});

test('another worktree lists nothing, and an id that is not listed is refused as the real reader refuses it', async () => {
  assert.deepEqual(await api.artifactsList(WORKTREE.docsNav, ''), { kind: 'read', items: [], more: false, filter: '' });
  const [first] = await listedItems();
  assert.ok(first);
  assert.deepEqual(await api.artifactsRead(WORKTREE.docsNav, first.id), { kind: 'refused', reason: 'This file is not in the current list; refresh the list.' });
  assert.deepEqual(await api.artifactsRead(workspace.worktreeId, `f${'0'.repeat(24)}`), { kind: 'refused', reason: 'This file is not in the current list; refresh the list.' });
});

test('the showcase has a New worktree sheet for each state of the .worktreeinclude note: three files, more files than it lists, and a refusal', async () => {
  const included = async (scene: string) => {
    const bases = await showcaseApi(SCENES[scene]!).listBases('p1');
    assert.ok(bases.ok);
    return bases.included;
  };
  assert.deepEqual(await included('workspace'), { kind: 'copy', count: 3, paths: ['.env', '.env.local', 'config/local.json'] });
  const many = await included('includeMany');
  assert.ok(many?.kind === 'copy');
  assert.deepEqual([many.count, many.paths.length], [11, 8]);
  assert.deepEqual(await included('includeRefused'), { kind: 'refused', reason: '.worktreeinclude names more than 500 git-ignored files. None is copied.' });
});

test('the setup scene has no claude and names the paths binnacle looks in, and every other scene has claude', async () => {
  sceneOrThrow('setup');
  for (const [name, scene] of Object.entries(SCENES)) {
    const { binaries } = await showcaseApi(scene).snapshot();
    const claude = binaries.find((binary) => binary.name === 'claude')!;
    assert.equal(claude.path === null, name === 'setup', name);
    assert.deepEqual(binaries.map((binary) => binary.name), ['claude', 'keel', 'node']);
    if (name === 'setup') assert.deepEqual(claude.searched, binaryCandidates('/Users/dev').claude);
  }
});

test('the banners scene sends its notices once the window listens and offers an update, and other scenes do neither', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const heard = (name: string) => {
    const texts: string[] = [];
    const stop = showcaseApi(sceneOrThrow(name)).onNoticeBanner((notice) => texts.push(notice.text));
    return { texts, stop };
  };
  const [banners, stopped, plain] = [heard('banners'), heard('banners'), heard('workspace')];
  assert.deepEqual(banners.texts, []);
  stopped.stop();
  t.mock.timers.tick(1000);
  assert.deepEqual(banners.texts, ['web-app rv-20261207T101712Z-f58ac8: review PASS. Still needs your approval in Terminal.app.', 'fix-cart-total: finished a turn']);
  assert.deepEqual([stopped.texts, plain.texts], [[], []]);
  assert.equal((await showcaseApi(sceneOrThrow('banners')).updateView()).state.phase, 'ready');
  assert.equal((await showcaseApi(workspace).updateView()).state.phase, 'off');
});

test('the showcase offers only base branches the New worktree sheet would list', () => {
  assert.ok(BASES.ok);
  const { source, bases, notListed } = BASES;
  assert.equal(bases.length, 3);
  assert.deepEqual(bases.filter((base) => !isStartableBase(source, base)), []);
  assert.equal(notListed, 0);
});

test('the showcase hands a chat item dispatched on the window to the chat listener until the listener is removed', (t) => {
  const page = new EventTarget();
  const holder = globalThis as { window?: unknown };
  const before = holder.window;
  holder.window = page;
  t.after(() => {
    holder.window = before;
  });
  const item = { kind: 'notice', id: 'n1', text: 'appended' } as const;
  const seen: unknown[] = [];
  const stop = api.onChatItem((sessionId, received) => seen.push([sessionId, received]));
  page.dispatchEvent(new CustomEvent('showcase-chat-item', { detail: { sessionId: 'chat-cards', item } }));
  assert.deepEqual(seen, [['chat-cards', item]]);
  stop();
  page.dispatchEvent(new CustomEvent('showcase-chat-item', { detail: { sessionId: 'chat-cards', item } }));
  assert.equal(seen.length, 1);
});

test('each registry-change scene lists registry changes on every worktree of its own project, as one registry row covers the repo, and other scenes list none', async () => {
  for (const [name, kinds, gated] of [['registryChanged', ['changed', 'removed'], false], ['registryChangedGated', ['changed'], true]] as const) {
    const scene = sceneOrThrow(name);
    const gates = (await showcaseApi(scene).gateSnapshot()).gates;
    const listed = gates.filter((view) => view.registryChanges.length > 0);
    const project = SNAPSHOT.projects.find((candidate) => candidate.worktrees.some((worktree) => worktree.id === scene.worktreeId))!;
    assert.deepEqual(listed.map((view) => view.worktreeId).sort(), gates.map((view) => view.worktreeId).filter((id) => project.worktrees.some((worktree) => worktree.id === id)).sort());
    assert.ok(listed.length > 1);
    const focused = listed.find((view) => view.worktreeId === scene.worktreeId)!;
    assert.deepEqual(focused.registryChanges.map((change) => change.kind), kinds);
    assert.equal(focused.check?.kind === 'read' && focused.check.gated, gated);
  }
  assert.ok((await api.gateSnapshot()).gates.every((view) => view.registryChanges.length === 0));
});

test('the showcase has a diff scene whose list carries one file of each mode change, on top of the usual files', async () => {
  const usual = await showcaseApi(workspace).diffSummary(workspace.worktreeId);
  const summary = await showcaseApi(sceneOrThrow('diffModes')).diffSummary(workspace.worktreeId);
  assert.equal(usual.kind, 'read');
  assert.equal(summary.kind, 'read');
  if (usual.kind !== 'read' || summary.kind !== 'read') return;
  assert.deepEqual(usual.files.filter((file) => file.mode !== undefined), []);
  assert.deepEqual(
    summary.files.filter((file) => file.mode !== undefined).map((file) => [file.path, file.mode]),
    [
      ['bin/dev', 'symlink'],
      ['config/current.json', 'was-symlink'],
      ['scripts/release.sh', 'executable-added'],
      ['scripts/legacy.sh', 'executable-removed'],
    ],
  );
  assert.equal(summary.files.length, usual.files.length + 4);
});

test('the big diff scene puts a 2999-line file first and adds its lines to the totals', async () => {
  const usual = await showcaseApi(workspace).diffSummary(workspace.worktreeId);
  const summary = await showcaseApi(sceneOrThrow('bigDiff')).diffSummary(workspace.worktreeId);
  assert.equal(usual.kind, 'read');
  assert.equal(summary.kind, 'read');
  if (usual.kind !== 'read' || summary.kind !== 'read') return;
  assert.deepEqual([summary.files[0]?.path, summary.files[0]?.added, summary.files[0]?.deleted], ['big.txt', 2999, 2999]);
  assert.deepEqual(summary.files.slice(1), usual.files);
  assert.deepEqual([summary.added, summary.deleted], [108 + 2999, 1 + 2999]);
});
