import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { UpdateState, UpdateView } from '../src/shared/update.ts';
import { removeUpdateLeftovers } from '../src/main/update/bundle.ts';
import { fetchSmall } from '../src/main/update/download.ts';
import {
  APP_BUNDLE_ID,
  bodyChunks,
  canWrite,
  fetchOver,
  removeLeftoversBeside,
  runTool,
  swapThenRelaunch,
  updatePlace,
  updaterDeps,
  type UpdaterHost,
} from '../src/main/update/electronUpdater.ts';
import { RELEASE_FEED, RELEASE_KEYS } from '../src/main/update/releaseKeys.ts';
import { FIRST_CHECK_DELAY_MS, RECHECK_INTERVAL_MS, startUpdateSchedule } from '../src/main/update/schedule.ts';
import { updateControls, type UpdaterLike } from '../src/main/update/updateControls.ts';
import { zipNameFor } from '../src/main/update/manifest.ts';
import { Updater, type SwapOutcome } from '../src/main/update/updater.ts';
import { BUNDLE_ID, makeBundle, zipOf } from './helpers/fakeBundle.ts';

const ED25519_KEY_BASE64 = /^[A-Za-z0-9+/]{43}=$/;
const FEED = 'https://downloads.example/releases';

function tempDir(): string {
  return realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-update-wiring-')));
}

function streamOf(chunks: Uint8Array[], cancelled: string[] = []): ReadableStream<Uint8Array> {
  let next = 0;
  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = chunks[next++];
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
    cancel: () => void cancelled.push('cancelled'),
  });
}

async function collect(chunks: AsyncIterable<Uint8Array>): Promise<string> {
  let text = '';
  for await (const chunk of chunks) text += Buffer.from(chunk).toString('utf8');
  return text;
}

function host(overrides: Partial<UpdaterHost> = {}): UpdaterHost {
  return {
    isPackaged: false,
    execPath: '/Users/owner/git/binnacle/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron',
    userData: '/Users/owner/Library/Application Support/binnacle',
    version: '0.1.0',
    arch: 'arm64',
    netFetch: async () => ({ status: 404, body: null }),
    ...overrides,
  };
}

test('the release feed is https and every release key is a 32-byte ed25519 key in base64', () => {
  assert.ok(RELEASE_FEED.startsWith('https://'));
  for (const key of RELEASE_KEYS) {
    assert.match(key, ED25519_KEY_BASE64, key);
    assert.equal(key.length, 44);
  }
  const generated = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  assert.match(generated, ED25519_KEY_BASE64);
  assert.doesNotMatch(generated.slice(0, 43), ED25519_KEY_BASE64);
  assert.doesNotMatch(`${generated.slice(0, 42)}-=`, ED25519_KEY_BASE64);
});

test('the bundle id the updater expects is the appId the app is built with', () => {
  const builder = JSON.parse(readFileSync(new URL('../electron-builder.json', import.meta.url), 'utf8')) as { appId: string };
  assert.equal(APP_BUNDLE_ID, builder.appId);
});

test('a development build never updates itself; a packaged build updates only where it can write beside its bundle', () => {
  assert.deepEqual(updatePlace(false, '/Applications/binnacle.app/Contents/MacOS/binnacle', () => true), { kind: 'unsupported', reason: 'development_build' });
  const applications = path.join(tempDir(), 'Applications');
  const bundle = path.join(applications, 'binnacle.app');
  mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true });
  const executable = path.join(bundle, 'Contents', 'MacOS', 'binnacle');
  assert.deepEqual(updatePlace(true, executable, canWrite), { kind: 'ok', bundle, parent: applications });
  chmodSync(applications, 0o555);
  try {
    assert.deepEqual(updatePlace(true, executable, canWrite), { kind: 'unsupported', reason: 'not_writable' });
  } finally {
    chmodSync(applications, 0o755);
  }
  assert.equal(canWrite(path.join(applications, 'absent')), false);
});

test('the response body is read chunk by chunk, an absent body is empty, and stopping early cancels the download', async () => {
  assert.equal(await collect(bodyChunks(streamOf([Buffer.from('up'), Buffer.from('date')]))), 'update');
  assert.equal(await collect(bodyChunks(null)), '');

  const cancelled: string[] = [];
  for await (const _chunk of bodyChunks(streamOf([Buffer.from('a'), Buffer.from('b'), Buffer.from('c')], cancelled))) break;
  assert.deepEqual(cancelled, ['cancelled']);

  const tooLarge: string[] = [];
  const fetchUrl = fetchOver(async () => ({ status: 200, body: streamOf([Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8)], tooLarge) }));
  const result = await fetchSmall(fetchUrl, 'https://downloads.example/update.json', 10);
  assert.deepEqual(result, { kind: 'failed', reason: 'too_large', detail: 'more than 10 bytes' });
  assert.deepEqual(tooLarge, ['cancelled']);
});

test('the fetch adapter passes the status and the url through unchanged', async () => {
  const asked: string[] = [];
  const fetchUrl = fetchOver(async (url) => {
    asked.push(url);
    return { status: 404, body: null };
  });
  const fetched = await fetchUrl('https://github.com/flareshin/binnacle/releases/latest/download/update.json');
  assert.equal(fetched.status, 404);
  assert.equal(await collect(fetched.chunks), '');
  assert.deepEqual(asked, ['https://github.com/flareshin/binnacle/releases/latest/download/update.json']);
});

test('a tool run gives its exit code and output, a tool that cannot start fails, and no app environment reaches it', async () => {
  assert.deepEqual(await runTool('/bin/sh', ['-c', 'printf hi; exit 3']), { exitCode: 3, stdout: 'hi' });
  assert.deepEqual(await runTool('/bin/sh', ['-c', 'printf "%s|%s" "$HOME" "$PATH"']), { exitCode: 0, stdout: '|/usr/bin:/bin' });
  const missing = await runTool('/usr/bin/binnacle-no-such-tool', []);
  assert.notEqual(missing.exitCode, 0);
});

test('the updater deps carry the fixed feed and keys, the running app and a download folder inside the data folder', async () => {
  const asked: string[] = [];
  const deps = updaterDeps(host({ netFetch: async (url) => (asked.push(url), { status: 404, body: null }) }), { onChange: () => undefined, log: () => undefined });
  assert.equal(deps.feedBase, RELEASE_FEED);
  assert.equal(deps.releaseKeys, RELEASE_KEYS);
  assert.deepEqual(deps.running, { bundleId: APP_BUNDLE_ID, version: '0.1.0', arch: 'arm64' });
  assert.deepEqual(deps.place, { kind: 'unsupported', reason: 'development_build' });
  assert.equal(deps.downloadDir, '/Users/owner/Library/Application Support/binnacle/updates');
  assert.match(deps.newId(), /^[0-9a-f-]{36}$/);
  await deps.fetchUrl('https://downloads.example/x');
  assert.deepEqual(asked, ['https://downloads.example/x']);
  assert.deepEqual(new Updater(deps).state(), { phase: 'off', reason: 'development_build' });
});

test('leftovers beside the app are removed and logged only when the app can update in place', async () => {
  const applications = path.join(tempDir(), 'Applications');
  for (const name of ['binnacle.app', '.binnacle-previous.app', '.binnacle-update-a1', 'Other.app']) mkdirSync(path.join(applications, name), { recursive: true });
  const logged: Array<[string, Record<string, unknown> | undefined]> = [];
  const log = (event: string, fields?: Record<string, unknown>) => void logged.push([event, fields]);
  await removeLeftoversBeside({ kind: 'unsupported', reason: 'development_build' }, removeUpdateLeftovers, log);
  assert.equal(logged.length, 0);
  await removeLeftoversBeside({ kind: 'ok', bundle: path.join(applications, 'binnacle.app'), parent: applications }, removeUpdateLeftovers, log);
  assert.deepEqual(readdirSync(applications).sort(), ['Other.app', 'binnacle.app']);
  assert.equal(logged.length, 1);
  const [event, fields] = logged[0]!;
  assert.equal(event, 'update.leftovers_removed');
  assert.equal(fields?.parent, applications);
  assert.deepEqual([...(fields?.removed as string[])].sort(), ['.binnacle-previous.app', '.binnacle-update-a1']);
  await removeLeftoversBeside({ kind: 'ok', bundle: '/x/binnacle.app', parent: '/x' }, async () => Promise.reject(new Error('EACCES')), log);
  assert.deepEqual(logged.at(-1), ['update.leftovers_not_removed', { parent: '/x', message: 'EACCES' }]);
});

test('the app relaunches only when the new bundle was swapped in', async () => {
  for (const [outcome, relaunches] of [['swapped', 1], ['failed', 0], ['nothing_to_install', 0]] as Array<[SwapOutcome, number]>) {
    let relaunched = 0;
    assert.equal(await swapThenRelaunch(async () => outcome, () => void relaunched++), outcome);
    assert.equal(relaunched, relaunches, outcome);
  }
});

function fakeTimer() {
  const pending: Array<{ run: () => void; delayMs: number }> = [];
  return {
    pending,
    timer: { set: (run: () => void, delayMs: number) => void pending.push({ run, delayMs }) },
    fire: () => pending.shift()!.run(),
  };
}

test('the first automatic check runs 15 s after start and then every 6 hours, only while the preference is on', () => {
  const clock = fakeTimer();
  let automatic = true;
  let checks = 0;
  startUpdateSchedule({ check: async () => void checks++, automatic: () => automatic, timer: clock.timer });
  assert.deepEqual(clock.pending.map((entry) => entry.delayMs), [FIRST_CHECK_DELAY_MS]);
  assert.equal(FIRST_CHECK_DELAY_MS, 15_000);
  assert.equal(RECHECK_INTERVAL_MS, 6 * 60 * 60 * 1000);
  assert.equal(checks, 0);
  clock.fire();
  assert.equal(checks, 1);
  assert.deepEqual(clock.pending.map((entry) => entry.delayMs), [RECHECK_INTERVAL_MS]);
  automatic = false;
  clock.fire();
  assert.equal(checks, 1);
  assert.deepEqual(clock.pending.map((entry) => entry.delayMs), [RECHECK_INTERVAL_MS]);
  automatic = true;
  clock.fire();
  assert.equal(checks, 2);
});

function fakeUpdater(initial: UpdateState) {
  let state = initial;
  let onChange: (next: UpdateState) => void = () => undefined;
  const calls: string[] = [];
  const updater: UpdaterLike = {
    state: () => state,
    check: async () => void calls.push('check'),
    requestInstallOnQuit: () => state.phase === 'ready',
    swapIfRequested: async () => 'nothing_to_install',
  };
  return {
    calls,
    make: (listener: (next: UpdateState) => void) => {
      onChange = listener;
      return updater;
    },
    change: (next: UpdateState) => {
      state = next;
      onChange(next);
    },
  };
}

test('the update view carries the running version, the preference and the state, and every state change is published as a view', () => {
  const fake = fakeUpdater({ phase: 'idle', checkedAt: null, foundNothing: false });
  const published: UpdateView[] = [];
  let automatic = true;
  const controls = updateControls({ makeUpdater: fake.make, runningVersion: '0.1.0', automatic: () => automatic, publish: (view) => published.push(view), quit: () => undefined, log: () => undefined });
  assert.deepEqual(controls.view(), { runningVersion: '0.1.0', automatic: true, state: { phase: 'idle', checkedAt: null, foundNothing: false } });
  automatic = false;
  fake.change({ phase: 'checking' });
  assert.deepEqual(published, [{ runningVersion: '0.1.0', automatic: false, state: { phase: 'checking' } }]);
});

test('a manual check runs even with automatic checks off, and install quits only when an update is ready', async () => {
  const fake = fakeUpdater({ phase: 'idle', checkedAt: 1, foundNothing: false });
  const quits: string[] = [];
  const logged: string[] = [];
  const controls = updateControls({ makeUpdater: fake.make, runningVersion: '0.1.0', automatic: () => false, publish: () => undefined, quit: () => quits.push('quit'), log: (event) => logged.push(event) });
  await controls.check();
  assert.deepEqual(fake.calls, ['check']);
  assert.equal(controls.install(), false);
  assert.deepEqual(quits, []);
  fake.change({ phase: 'ready', version: '0.2.0', notes: '' });
  assert.equal(controls.install(), true);
  assert.deepEqual(quits, ['quit']);
  assert.deepEqual(logged, ['update.install_requested']);
});

test('through the adapter, a signed release is fetched as web streams, checked with the real ditto, plutil and codesign, staged and swapped in', async () => {
  const keys = generateKeyPairSync('ed25519');
  const root = tempDir();
  const applications = path.join(root, 'Applications');
  mkdirSync(applications);
  const bundle = makeBundle(applications, '0.1.0');
  const zipName = zipNameFor('0.2.0', 'arm64');
  const zip = readFileSync(zipOf(makeBundle(path.join(root, 'release'), '0.2.0'), path.join(root, zipName)));
  const manifest = Buffer.from(JSON.stringify({ format: 1, bundleId: BUNDLE_ID, version: '0.2.0', arch: 'arm64', notes: 'n', zip: { name: zipName, size: zip.byteLength, sha512: createHash('sha512').update(zip).digest('hex') } }));
  const served = new Map<string, Uint8Array>([
    [`${FEED}/latest/download/update.json`, manifest],
    [`${FEED}/latest/download/update.json.sig`, Buffer.from(sign(null, manifest, keys.privateKey).toString('base64'))],
    [`${FEED}/download/v0.2.0/${zipName}`, zip],
  ]);
  const half = Math.floor(zip.byteLength / 2);
  const fetchUrl = fetchOver(async (url) => {
    const body = served.get(url);
    if (body === undefined) return { status: 404, body: null };
    return { status: 200, body: streamOf([body.subarray(0, half), body.subarray(half)]) };
  });
  const updater = new Updater({
    releaseKeys: [keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')],
    feedBase: FEED,
    running: { bundleId: APP_BUNDLE_ID, version: '0.1.0', arch: 'arm64' },
    place: updatePlace(true, path.join(bundle, 'Contents', 'MacOS', 'binnacle'), canWrite),
    downloadDir: path.join(root, 'userData', 'updates'),
    fetchUrl,
    run: runTool,
    now: () => 1,
    newId: () => 'a1',
    onChange: () => undefined,
    log: () => undefined,
  });
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'ready', version: '0.2.0', notes: 'n' });
  assert.equal(updater.requestInstallOnQuit(), true);
  let relaunched = 0;
  assert.equal(await swapThenRelaunch(() => updater.swapIfRequested(), () => void relaunched++), 'swapped');
  assert.equal(relaunched, 1);
  assert.match(readFileSync(path.join(bundle, 'Contents', 'MacOS', 'binnacle'), 'utf8'), /echo 0\.2\.0/);
});
