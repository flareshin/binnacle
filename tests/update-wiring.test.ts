import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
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
  installOnExit,
  removeLeftoversBeside,
  runTool,
  spawnDetachedHelper,
  tidyUpdatesAtStart,
  updatePlace,
  updaterDeps,
  type UpdaterHost,
} from '../src/main/update/electronUpdater.ts';
import { BUNDLE_OPENER, clearInstallFailure, INSTALL_FAILURE_FILE, readInstallFailure, writeInstallFailure, type InstallFailureReason } from '../src/main/update/installHelper.ts';
import { RELEASE_FEED, RELEASE_KEYS, updateOverrides } from '../src/main/update/releaseKeys.ts';
import { FIRST_CHECK_DELAY_MS, RECHECK_INTERVAL_MS, startUpdateSchedule } from '../src/main/update/schedule.ts';
import { updateControls, type UpdaterLike } from '../src/main/update/updateControls.ts';
import { zipNameFor } from '../src/main/update/manifest.ts';
import { Updater, type InstallPaths } from '../src/main/update/updater.ts';
import { BUNDLE_ID, makeBundle, zipOf } from './helpers/fakeBundle.ts';

const ED25519_KEY_BASE64 = /^[A-Za-z0-9+/]{43}=$/;
const FEED = 'https://downloads.example/releases';
const POLL_MS = 100;
const HELPER_WAIT_MS = 10_000;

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
    netFetch: async (url) => ({ status: 404, url, body: null }),
    overrides: updateOverrides(false, {}),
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
  const fetchUrl = fetchOver(async (url) => ({ status: 200, url, body: streamOf([Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8)], tooLarge) }));
  const result = await fetchSmall(fetchUrl, 'https://downloads.example/update.json', 10);
  assert.deepEqual(result, { kind: 'failed', reason: 'too_large', detail: 'more than 10 bytes' });
  assert.deepEqual(tooLarge, ['cancelled']);
});

test('a body that is never read is cancelled when its request is aborted, as after a refused status', async () => {
  const cancelled: string[] = [];
  const abort = new AbortController();
  const fetchUrl = fetchOver(async (url) => ({ status: 404, url, body: streamOf([Buffer.from('not found')], cancelled) }));
  const fetched = await fetchUrl('https://downloads.example/update.json', abort.signal);
  assert.equal(fetched.status, 404);
  abort.abort();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(cancelled, ['cancelled']);
  const refused = await fetchSmall(fetchOver(async (url) => ({ status: 500, url, body: streamOf([Buffer.from('error page')], cancelled) })), 'https://downloads.example/update.json', 64);
  assert.deepEqual(refused, { kind: 'failed', reason: 'http_status', detail: '500' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(cancelled, ['cancelled', 'cancelled']);
});

test('the fetch adapter passes the status, the asked url and the final url after redirects through unchanged', async () => {
  const asked: string[] = [];
  const fetchUrl = fetchOver(async (url) => {
    asked.push(url);
    return { status: 404, url: 'https://objects.githubusercontent.example/update.json', body: null };
  });
  const fetched = await fetchUrl('https://github.com/flareshin/binnacle/releases/latest/download/update.json');
  assert.equal(fetched.status, 404);
  assert.equal(fetched.url, 'https://objects.githubusercontent.example/update.json');
  assert.equal(await collect(fetched.chunks), '');
  assert.deepEqual(asked, ['https://github.com/flareshin/binnacle/releases/latest/download/update.json']);
});

test('the fetch adapter reads the empty url Electron net.fetch reports as no final url, not as a redirect off https', async () => {
  const fetched = await fetchOver(async () => ({ status: 200, url: '', body: null }))('https://github.com/flareshin/binnacle/releases/latest/download/update.json');
  assert.equal(fetched.url, null);
  assert.equal(fetched.status, 200);
});

test('a tool run gives its exit code and output, a tool that cannot start fails, and no app environment reaches it', async () => {
  assert.deepEqual(await runTool('/bin/sh', ['-c', 'printf hi; exit 3']), { exitCode: 3, stdout: 'hi' });
  assert.deepEqual(await runTool('/bin/sh', ['-c', 'printf "%s|%s" "$HOME" "$PATH"']), { exitCode: 0, stdout: '|/usr/bin:/bin' });
  assert.deepEqual(await runTool('/usr/bin/binnacle-no-such-tool', []), { exitCode: null, stdout: '' });
  assert.deepEqual(await runTool('/bin/sh', ['-c', 'kill -9 $$']), { exitCode: null, stdout: '' });
});

test('the updater deps carry the fixed feed and keys, the running app and a download folder inside the data folder', async () => {
  const asked: string[] = [];
  const deps = updaterDeps(host({ netFetch: async (url) => (asked.push(url), { status: 404, url, body: null }) }), { onChange: () => undefined, log: () => undefined });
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
    check: async (trigger) => void calls.push(`check:${trigger}`),
    requestInstallOnQuit: () => state.phase === 'ready',
    installPaths: async () => null,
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
  const controls = updateControls({ makeUpdater: fake.make, runningVersion: '0.1.0', automatic: () => automatic, installFailure: null, clearInstallFailure: async () => undefined, publish: (view) => published.push(view), quit: () => undefined, log: () => undefined });
  assert.deepEqual(controls.view(), { runningVersion: '0.1.0', automatic: true, state: { phase: 'idle', checkedAt: null, foundNothing: false }, installFailure: null });
  automatic = false;
  fake.change({ phase: 'checking' });
  assert.deepEqual(published, [{ runningVersion: '0.1.0', automatic: false, state: { phase: 'checking' }, installFailure: null }]);
});

test('a manual check runs even with automatic checks off, and install quits only when an update is ready', async () => {
  const fake = fakeUpdater({ phase: 'idle', checkedAt: 1, foundNothing: false });
  const quits: string[] = [];
  const logged: string[] = [];
  const controls = updateControls({ makeUpdater: fake.make, runningVersion: '0.1.0', automatic: () => false, installFailure: null, clearInstallFailure: async () => undefined, publish: () => undefined, quit: () => quits.push('quit'), log: (event) => logged.push(event) });
  await controls.check();
  assert.deepEqual(fake.calls, ['check:manual']);
  assert.equal(controls.install(), false);
  assert.equal(controls.installRequested(), false);
  assert.deepEqual(quits, []);
  fake.change({ phase: 'ready', version: '0.2.0', notes: '' });
  assert.equal(controls.install(), true);
  assert.equal(controls.installRequested(), true);
  assert.deepEqual(quits, ['quit']);
  assert.deepEqual(logged, ['update.install_requested']);
});

test('the install failure from last time stays in the view and its file through automatic checks and state changes; a manual check clears both', async () => {
  const fake = fakeUpdater({ phase: 'idle', checkedAt: null, foundNothing: false });
  const published: UpdateView[] = [];
  const cleared: string[] = [];
  const controls = updateControls({ makeUpdater: fake.make, runningVersion: '0.1.0', automatic: () => true, installFailure: 'new_not_moved', clearInstallFailure: async () => void cleared.push('cleared'), publish: (view) => published.push(view), quit: () => undefined, log: () => undefined });
  assert.equal(controls.view().installFailure, 'new_not_moved');
  await controls.automaticCheck();
  fake.change({ phase: 'idle', checkedAt: 2, foundNothing: false });
  assert.deepEqual(fake.calls, ['check:automatic']);
  assert.equal(controls.view().installFailure, 'new_not_moved');
  assert.equal(published.at(-1)!.installFailure, 'new_not_moved');
  assert.deepEqual(cleared, []);
  await controls.check();
  assert.deepEqual(fake.calls, ['check:automatic', 'check:manual']);
  assert.equal(controls.view().installFailure, null);
  assert.equal(published.at(-1)!.installFailure, null);
  assert.deepEqual(cleared, ['cleared']);
  await controls.check();
  assert.deepEqual(cleared, ['cleared']);
});

test('dismissing the install failure clears it from the view and its file once, and runs no check', async () => {
  const fake = fakeUpdater({ phase: 'idle', checkedAt: null, foundNothing: false });
  const published: UpdateView[] = [];
  const cleared: string[] = [];
  const controls = updateControls({ makeUpdater: fake.make, runningVersion: '0.1.0', automatic: () => true, installFailure: 'still_running', clearInstallFailure: async () => void cleared.push('cleared'), publish: (view) => published.push(view), quit: () => undefined, log: () => undefined });
  await controls.dismissInstallFailure();
  assert.equal(controls.view().installFailure, null);
  assert.equal(published.at(-1)!.installFailure, null);
  assert.deepEqual(cleared, ['cleared']);
  assert.deepEqual(fake.calls, []);
  await controls.dismissInstallFailure();
  assert.deepEqual(cleared, ['cleared']);
  assert.equal(published.length, 1);
});

test('a development build or a build with updates off shows no install failure', () => {
  const fake = fakeUpdater({ phase: 'off', reason: 'development_build' });
  const controls = updateControls({ makeUpdater: fake.make, runningVersion: '0.1.0', automatic: () => true, installFailure: 'still_running', clearInstallFailure: async () => undefined, publish: () => undefined, quit: () => undefined, log: () => undefined });
  assert.equal(controls.view().installFailure, null);
});

test('a manual check while updates are off keeps the install failure it never showed, in memory and in its file', async () => {
  const fake = fakeUpdater({ phase: 'off', reason: 'on_a_volume' });
  const cleared: string[] = [];
  const published: UpdateView[] = [];
  const controls = updateControls({ makeUpdater: fake.make, runningVersion: '0.1.0', automatic: () => true, installFailure: 'still_running', clearInstallFailure: async () => void cleared.push('cleared'), publish: (view) => published.push(view), quit: () => undefined, log: () => undefined });
  await controls.check();
  assert.deepEqual(cleared, []);
  assert.deepEqual(published, []);
  assert.deepEqual(fake.calls, ['check:manual']);
  fake.change({ phase: 'idle', checkedAt: null, foundNothing: false });
  assert.equal(controls.view().installFailure, 'still_running');
});

test('through the adapter, a signed release is fetched as web streams, checked with the real ditto, plutil and codesign, staged, and installed by the detached helper after the app exits', async () => {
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
    if (body === undefined) return { status: 404, url, body: null };
    return { status: 200, url, body: streamOf([body.subarray(0, half), body.subarray(half)]) };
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
  const app = spawn('/bin/sleep', ['1'], { stdio: 'ignore' });
  const opened = path.join(root, 'opened.txt');
  const opener = path.join(root, 'opener.sh');
  writeFileSync(opener, `#!/bin/sh\nprintf '%s' "$1" > "${opened}"\n`, { mode: 0o755 });
  const outcome = await installOnExit(true, {
    installRequested: () => true,
    writeFailure: async () => undefined,
    installPaths: () => updater.installPaths(),
    spawnHelper: (args) => spawnDetachedHelper(args, () => undefined),
    appPid: app.pid!,
    failureFile: path.join(root, INSTALL_FAILURE_FILE),
    opener,
    log: () => undefined,
  });
  assert.equal(outcome, 'helper_started');
  assert.match(readFileSync(path.join(bundle, 'Contents', 'MacOS', 'binnacle'), 'utf8'), /echo 0\.1\.0/);
  assert.ok(await eventually(() => existsSync(opened), HELPER_WAIT_MS));
  assert.equal(app.exitCode, 0);
  assert.equal(readFileSync(opened, 'utf8'), bundle);
  assert.match(readFileSync(path.join(bundle, 'Contents', 'MacOS', 'binnacle'), 'utf8'), /echo 0\.2\.0/);
  assert.equal(existsSync(path.join(root, INSTALL_FAILURE_FILE)), false);
});

async function eventually(condition: () => boolean, timeoutMs: number): Promise<boolean> {
  for (let waited = 0; waited < timeoutMs; waited += POLL_MS) {
    if (condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return condition();
}

test('at quit, the helper starts only after the sessions closed cleanly and only when there is something to install; a requested install that does not start writes why', async () => {
  const paths: InstallPaths = { installed: '/Applications/binnacle.app', staged: '/Applications/.binnacle-update-a1/binnacle.app', previous: '/Applications/.binnacle-previous.app' };
  const spawned: string[][] = [];
  const logged: string[] = [];
  const failures: InstallFailureReason[] = [];
  let asked = 0;
  const deps = (found: InstallPaths | null, requested = true) => ({
    installRequested: () => requested,
    writeFailure: async (reason: InstallFailureReason) => void failures.push(reason),
    installPaths: async () => {
      asked++;
      return found;
    },
    spawnHelper: (args: string[]) => void spawned.push(args),
    appPid: 4242,
    failureFile: '/Users/owner/Library/Application Support/binnacle/update-install-failed.txt',
    opener: BUNDLE_OPENER,
    log: (event: string) => void logged.push(event),
  });
  assert.equal(await installOnExit(false, deps(paths, false)), 'nothing_to_install');
  assert.equal(await installOnExit(true, deps(paths, false)), 'nothing_to_install');
  assert.equal(asked, 0);
  assert.deepEqual(failures, []);
  assert.equal(await installOnExit(false, deps(paths)), 'sessions_not_closed');
  assert.equal(asked, 0);
  assert.deepEqual(failures, ['sessions_not_closed']);
  assert.equal(await installOnExit(true, deps(null)), 'check_failed');
  assert.deepEqual(failures, ['sessions_not_closed', 'check_failed']);
  assert.equal(spawned.length, 0);
  assert.equal(await installOnExit(true, deps(paths)), 'helper_started');
  assert.equal(failures.length, 2);
  assert.deepEqual(spawned.map((args) => args.slice(3)), [['4242', paths.installed, paths.staged, paths.previous, '/Users/owner/Library/Application Support/binnacle/update-install-failed.txt', '/usr/bin/open', '0.2', '300']]);
  assert.deepEqual(logged, ['update.install_skipped', 'update.install_check_failed', 'update.helper_started']);
});

test('the install failure the helper left is read at every start until it is cleared, and named only by a known word; a broken file never throws', async () => {
  const dir = tempDir();
  const file = path.join(dir, INSTALL_FAILURE_FILE);
  const logged: Array<[string, Record<string, unknown> | undefined]> = [];
  const log = (event: string, fields?: Record<string, unknown>) => void logged.push([event, fields]);
  assert.equal(await readInstallFailure(file, log), null);
  assert.equal(logged.length, 0);
  const cases: Array<[string, string]> = [['still_running\n', 'still_running'], ['old_not_moved', 'old_not_moved'], ['new_not_moved\n', 'new_not_moved'], ['not_restored\n', 'not_restored'], ['check_failed\n', 'check_failed'], ['sessions_not_closed\n', 'sessions_not_closed'], ['rm -rf ~', 'unknown'], ['', 'unknown']];
  for (const [written, reason] of cases) {
    writeFileSync(file, written);
    assert.equal(await readInstallFailure(file, log), reason, written);
    assert.equal(await readInstallFailure(file, log), reason, `${written} at the next start`);
  }
  await writeInstallFailure(file, 'check_failed', log);
  assert.equal(readFileSync(file, 'utf8'), 'check_failed\n');
  assert.equal(await readInstallFailure(file, log), 'check_failed');
  await clearInstallFailure(file, log);
  assert.equal(existsSync(file), false);
  assert.equal(await readInstallFailure(file, log), null);
  await clearInstallFailure(file, log);
  assert.equal(logged.at(-1)![0], 'update.install_failure_cleared');
  mkdirSync(file);
  assert.equal(await readInstallFailure(file, log), null);
  assert.equal(logged.at(-1)![0], 'update.install_failure_unread');
  await writeInstallFailure(file, 'sessions_not_closed', log);
  assert.equal(logged.at(-1)![0], 'update.install_failure_not_written');
});

test('outside a smoke build the feed, keys, opener and http rule are fixed whatever the environment says', () => {
  const hostile = {
    BINNACLE_SMOKE_UPDATE_FEED: 'http://127.0.0.1:8765/releases',
    BINNACLE_SMOKE_UPDATE_KEY: 'A'.repeat(43) + '=',
    BINNACLE_SMOKE_UPDATE_OPENER: '/tmp/evil.sh',
  };
  assert.deepEqual(updateOverrides(false, hostile), { feedBase: RELEASE_FEED, releaseKeys: RELEASE_KEYS, opener: '/usr/bin/open', allowLoopbackHttp: false });
  assert.deepEqual(updateOverrides(true, hostile), { feedBase: 'http://127.0.0.1:8765/releases', releaseKeys: ['A'.repeat(43) + '='], opener: '/tmp/evil.sh', allowLoopbackHttp: true });
  const malformed = { BINNACLE_SMOKE_UPDATE_FEED: 'http://127.0.0.1:1@evil.example', BINNACLE_SMOKE_UPDATE_KEY: 'short', BINNACLE_SMOKE_UPDATE_OPENER: 'open' };
  assert.deepEqual(updateOverrides(true, malformed), { feedBase: RELEASE_FEED, releaseKeys: RELEASE_KEYS, opener: '/usr/bin/open', allowLoopbackHttp: false });
  assert.deepEqual(updateOverrides(true, { BINNACLE_SMOKE_UPDATE_FEED: 'https://evil.example/releases' }).feedBase, RELEASE_FEED);
});

test('nothing in main relaunches the app: the helper outside it opens the new version', () => {
  const mainDir = new URL('../src/main/', import.meta.url);
  const files = (readdirSync(mainDir, { recursive: true, encoding: 'utf8' }) as string[]).filter((file) => file.endsWith('.ts'));
  assert.ok(files.length > 30);
  for (const file of files) assert.doesNotMatch(readFileSync(new URL(file, mainDir), 'utf8'), /relaunch/, file);
});

test('the smoke step update starts one check, waits up to 120 s for ready or failed, logs the state, and installs through the same path as Restart to Update', () => {
  const smoke = readFileSync(new URL('../src/main/smoke.ts', import.meta.url), 'utf8');
  assert.match(smoke, /const SMOKE_STEPS = \[[^\]]*'update'\] as const;/);
  assert.ok(smoke.includes("    else if (request.step === 'update') await updateScenario(context);"));
  assert.ok(smoke.includes('const UPDATE_SETTLE_TIMEOUT_MS = 120_000;'));
  const scenario = smoke.slice(smoke.indexOf('async function updateScenario('), smoke.indexOf('async function persistedScenario('));
  assert.deepEqual([...scenario.matchAll(/log\('(smoke\.[a-z_]+)'/g)].map((match) => match[1]), ['smoke.update_view', 'smoke.update_state', 'smoke.update_not_ready', 'smoke.update_install']);
  assert.ok(scenario.includes('  void updates.check();'));
  assert.ok(scenario.includes("waitFor(() => ['ready', 'failed'].includes(updates.view().state.phase), UPDATE_SETTLE_TIMEOUT_MS)"));
  assert.ok(scenario.includes('requested: updates.install()'));
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes("quit: () => app.quit(), updates });"));
  const startup = readFileSync(new URL('../src/main/startup.ts', import.meta.url), 'utf8');
  assert.ok(startup.includes('    updateInstall: async () => (await ready()).updates.install(),'));
});

test('in a smoke build the loopback feed, its key and the last install failure reach the updater, and outside one the same environment fetches nothing', async () => {
  const keys = generateKeyPairSync('ed25519');
  const key = keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  const feed = 'http://127.0.0.1:8765/releases';
  const env = { BINNACLE_SMOKE_UPDATE_FEED: feed, BINNACLE_SMOKE_UPDATE_KEY: key, BINNACLE_SMOKE_UPDATE_OPENER: '/bin/echo' };
  const root = tempDir();
  const bundle = makeBundle(path.join(root, 'Applications'), '0.1.0');
  const zipName = zipNameFor('0.2.0', 'arm64');
  const zip = readFileSync(zipOf(makeBundle(path.join(root, 'release'), '0.2.0'), path.join(root, zipName)));
  const manifest = Buffer.from(JSON.stringify({ format: 1, bundleId: BUNDLE_ID, version: '0.2.0', arch: 'arm64', notes: 'n', zip: { name: zipName, size: zip.byteLength, sha512: createHash('sha512').update(zip).digest('hex') } }));
  const served = new Map<string, Uint8Array>([
    [`${feed}/latest/download/update.json`, manifest],
    [`${feed}/latest/download/update.json.sig`, Buffer.from(sign(null, manifest, keys.privateKey).toString('base64'))],
    [`${feed}/download/v0.2.0/${zipName}`, zip],
  ]);
  const asked: string[] = [];
  const netFetch = async (url: string) => {
    asked.push(url);
    const body = served.get(url);
    return body === undefined ? { status: 404, url, body: null } : { status: 200, url, body: streamOf([body]) };
  };
  const smokeHost = host({ isPackaged: true, execPath: path.join(bundle, 'Contents', 'MacOS', 'binnacle'), userData: path.join(root, 'userData'), netFetch, overrides: updateOverrides(true, env) });
  const updater = new Updater(updaterDeps(smokeHost, { onChange: () => undefined, log: () => undefined }));
  assert.deepEqual(updater.state(), { phase: 'idle', checkedAt: null, foundNothing: false });
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'ready', version: '0.2.0', notes: 'n' });
  assert.deepEqual(asked, [...served.keys()]);

  asked.length = 0;
  const shipped = new Updater(updaterDeps({ ...smokeHost, overrides: updateOverrides(false, env) }, { onChange: () => undefined, log: () => undefined }));
  assert.deepEqual(shipped.state(), { phase: 'off', reason: 'no_release_key' });
  await shipped.check();
  assert.deepEqual(asked, []);
});

test('at start the leftovers beside the app and the partial downloads go, but the previous app stays while the last install says it could not be put back', async () => {
  for (const [installFailure, besideApp] of [[null, ['binnacle.app']], ['not_restored', ['.binnacle-previous.app', 'binnacle.app']]] as const) {
    const root = tempDir();
    const applications = path.join(root, 'Applications');
    const bundle = makeBundle(applications, '0.1.0', { sign: false });
    makeBundle(applications, '0.0.9', { name: '.binnacle-previous.app', sign: false });
    mkdirSync(path.join(applications, '.binnacle-update-a1'));
    const userData = path.join(root, 'userData');
    mkdirSync(path.join(userData, 'updates'), { recursive: true });
    writeFileSync(path.join(userData, 'updates', 'binnacle-0.2.0-arm64-mac.zip.partial'), 'half');
    const logged: string[] = [];
    await tidyUpdatesAtStart(host({ isPackaged: true, execPath: path.join(bundle, 'Contents', 'MacOS', 'binnacle'), userData }), installFailure, (event) => logged.push(event));
    assert.deepEqual(readdirSync(applications).sort(), besideApp, String(installFailure));
    assert.deepEqual(readdirSync(path.join(userData, 'updates')), [], String(installFailure));
    assert.deepEqual(logged, ['update.leftovers_removed', 'update.downloads_tidied']);
  }
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes('  const installFailure = await readInstallFailure(failureFile, log);\n  await tidyUpdatesAtStart(host, installFailure, log);\n'));
});
