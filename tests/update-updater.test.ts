import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { UpdateState } from '../src/shared/update.ts';
import { installPlace } from '../src/main/update/bundle.ts';
import type { FetchUrl } from '../src/main/update/download.ts';
import { HELPER_SHELL, installHelperArgs } from '../src/main/update/installHelper.ts';
import { zipNameFor } from '../src/main/update/manifest.ts';
import { Updater, type UpdaterDeps } from '../src/main/update/updater.ts';
import { BUNDLE_ID, makeBundle, runTool, zipOf } from './helpers/fakeBundle.ts';

const FEED = 'https://downloads.example/releases';
const KEYS = generateKeyPairSync('ed25519');
const PUBLIC_TEXT = KEYS.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');

interface Release {
  files: Map<string, Uint8Array>;
}

function release(dir: string, version: string, options: { bundleVersion?: string; tamperZip?: boolean; signWith?: typeof KEYS.privateKey } = {}): Release {
  const zipName = zipNameFor(version, 'arm64');
  const zip = readFileSync(zipOf(makeBundle(path.join(dir, `release-${version}`), options.bundleVersion ?? version), path.join(dir, zipName)));
  const manifest = Buffer.from(JSON.stringify({ format: 1, bundleId: BUNDLE_ID, version, arch: 'arm64', notes: `What changed in ${version}.`, zip: { name: zipName, size: zip.byteLength, sha512: createHash('sha512').update(zip).digest('hex') } }));
  const served = options.tamperZip ? Buffer.concat([zip.subarray(0, zip.byteLength - 1), Buffer.from([zip.at(-1)! ^ 1])]) : zip;
  return {
    files: new Map<string, Uint8Array>([
      [`${FEED}/latest/download/update.json`, manifest],
      [`${FEED}/latest/download/update.json.sig`, Buffer.from(sign(null, manifest, options.signWith ?? KEYS.privateKey).toString('base64'))],
      [`${FEED}/download/v${version}/${zipName}`, served],
    ]),
  };
}

function feed(served: Release | null, asked: string[] = []): FetchUrl {
  return async (url) => {
    asked.push(url);
    const body = served?.files.get(url);
    return { status: body ? 200 : 404, chunks: (async function* () { if (body) yield body; })() };
  };
}

function installed(version = '0.1.0') {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-updater-')));
  const applications = path.join(root, 'Applications');
  mkdirSync(applications);
  const bundle = makeBundle(applications, version);
  const states: UpdateState[] = [];
  const logged: string[] = [];
  const deps = (fetchUrl: FetchUrl, overrides: Partial<UpdaterDeps> = {}): UpdaterDeps => ({
    releaseKeys: [PUBLIC_TEXT],
    feedBase: FEED,
    running: { bundleId: BUNDLE_ID, version, arch: 'arm64' },
    place: installPlace(path.join(bundle, 'Contents', 'MacOS', 'binnacle'), () => true),
    downloadDir: path.join(root, 'userData', 'updates'),
    fetchUrl,
    run: runTool,
    now: () => 1_000,
    newId: () => 'a1',
    onChange: (state) => states.push(state),
    log: (event) => logged.push(event),
    ...overrides,
  });
  const runs = () => readFileSync(path.join(bundle, 'Contents', 'MacOS', 'binnacle'), 'utf8');
  return { root, applications, bundle, states, logged, deps, runs };
}

const NO_SUCH_PID = 2 ** 22 + 1;

function runHelper(root: string, paths: { installed: string; staged: string; previous: string }): void {
  const opener = path.join(root, 'opener.sh');
  writeFileSync(opener, '#!/bin/sh\n', { mode: 0o755 });
  execFileSync(HELPER_SHELL, installHelperArgs({ appPid: NO_SUCH_PID, ...paths, failureFile: path.join(root, 'failed.txt'), opener }), { stdio: 'ignore' });
}

test('a newer signed release is fetched, checked, staged beside the app, and handed to the install helper only when the owner asked and the app is quitting', async () => {
  const app = installed();
  const updater = new Updater(app.deps(feed(release(app.root, '0.2.0'))));
  assert.deepEqual(updater.state(), { phase: 'idle', checkedAt: null, foundNothing: false });
  assert.equal(updater.requestInstallOnQuit(), false);
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  assert.deepEqual(app.states.map((state) => state.phase), ['checking', 'downloading', 'downloading', 'ready']);
  assert.deepEqual(readdirSync(app.applications).sort(), ['.binnacle-update-a1', 'binnacle.app']);
  assert.equal(existsSync(path.join(app.root, 'userData', 'updates')), false);
  assert.match(app.runs(), /echo 0\.1\.0/);
  assert.equal(await updater.installPaths(), null);
  assert.equal(updater.requestInstallOnQuit(), true);
  const paths = await updater.installPaths();
  const staged = path.join(app.applications, '.binnacle-update-a1', 'binnacle.app');
  assert.deepEqual(paths, { installed: app.bundle, staged, previous: path.join(app.applications, '.binnacle-previous.app') });
  assert.match(app.runs(), /echo 0\.1\.0/);
  runHelper(app.root, paths!);
  assert.match(app.runs(), /echo 0\.2\.0/);
  assert.ok(app.logged.includes('update.ready'));
});

test('a staged bundle changed after staging is refused at quit: the update shows as failed at install and nothing is handed over', async () => {
  const app = installed();
  const updater = new Updater(app.deps(feed(release(app.root, '0.2.0'))));
  await updater.check();
  assert.equal(updater.requestInstallOnQuit(), true);
  appendFileSync(path.join(app.applications, '.binnacle-update-a1', 'binnacle.app', 'Contents', 'MacOS', 'binnacle'), 'echo planted\n');
  assert.equal(await updater.installPaths(), null);
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'install', reason: 'signature_broken' });
  assert.deepEqual(app.states.at(-1), { phase: 'failed', step: 'install', reason: 'signature_broken' });
  assert.equal(updater.requestInstallOnQuit(), false);
  assert.equal(await updater.installPaths(), null);
  assert.match(app.runs(), /echo 0\.1\.0/);
});

test('an install that failed last time starts the updater in that failure, a later check proceeds from it, and off still wins', async () => {
  const app = installed();
  const updater = new Updater(app.deps(feed(release(app.root, '0.2.0')), { installFailure: 'new_not_moved' }));
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'install', reason: 'new_not_moved' });
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  const off = new Updater(app.deps(feed(null), { installFailure: 'still_running', place: { kind: 'unsupported', reason: 'development_build' } }));
  assert.deepEqual(off.state(), { phase: 'off', reason: 'development_build' });
  assert.deepEqual(new Updater(app.deps(feed(null), { installFailure: null })).state(), { phase: 'idle', checkedAt: null, foundNothing: false });
});

test('a tampered zip, a manifest signed by someone else, a downgrade and a zip holding another version each leave the installed app as it was', async () => {
  const stranger = generateKeyPairSync('ed25519').privateKey;
  const cases: Array<[string, (dir: string) => Release, UpdateState['phase'], string | null]> = [
    ['tampered zip', (dir) => release(dir, '0.2.0', { tamperZip: true }), 'failed', 'hash_mismatch'],
    ['wrong signer', (dir) => release(dir, '0.2.0', { signWith: stranger }), 'failed', 'signature_not_ours'],
    ['downgrade', (dir) => release(dir, '0.0.9'), 'idle', null],
    ['same version', (dir) => release(dir, '0.1.0'), 'idle', null],
    ['other version inside', (dir) => release(dir, '0.2.0', { bundleVersion: '0.3.0' }), 'failed', 'other_version'],
  ];
  for (const [name, build, phase, reason] of cases) {
    const app = installed();
    const updater = new Updater(app.deps(feed(build(app.root))));
    await updater.check();
    const state = updater.state();
    assert.equal(state.phase, phase, name);
    if (state.phase === 'failed') assert.ok(state.reason.includes(reason!), `${name}: ${state.reason}`);
    assert.equal(updater.requestInstallOnQuit(), false, name);
    assert.equal(await updater.installPaths(), null, name);
    assert.match(app.runs(), /echo 0\.1\.0/, name);
    assert.deepEqual(readdirSync(app.applications), ['binnacle.app'], name);
  }
});

test('with no release key, in a development build or where the app cannot replace itself, nothing is ever fetched', async () => {
  const offCases: Array<[Partial<UpdaterDeps>, string]> = [
    [{ releaseKeys: [] }, 'no_release_key'],
    [{ place: { kind: 'unsupported', reason: 'development_build' } }, 'development_build'],
    [{ place: installPlace('/Volumes/binnacle/binnacle.app/Contents/MacOS/binnacle', () => true) }, 'on_a_volume'],
    [{ place: installPlace('/Applications/binnacle.app/Contents/MacOS/binnacle', () => false) }, 'not_writable'],
  ];
  for (const [overrides, reason] of offCases) {
    const app = installed();
    const asked: string[] = [];
    const updater = new Updater(app.deps(feed(release(app.root, '0.2.0'), asked), overrides));
    assert.deepEqual(updater.state(), { phase: 'off', reason });
    await updater.check();
    assert.deepEqual(asked, [], reason);
    assert.deepEqual(app.states, [], reason);
  }
});

test('a feed with no release yet is quiet, any other feed failure is shown, and a second check while one is ready does nothing', async () => {
  const empty = installed();
  const none = new Updater(empty.deps(feed(null)));
  await none.check();
  assert.deepEqual(none.state(), { phase: 'idle', checkedAt: 1_000, foundNothing: true });

  const broken = installed();
  const failing = new Updater(broken.deps(async () => { throw new Error('getaddrinfo ENOTFOUND'); }));
  await failing.check();
  assert.deepEqual(failing.state(), { phase: 'failed', step: 'check', reason: 'network: getaddrinfo ENOTFOUND' });

  const app = installed();
  const asked: string[] = [];
  const updater = new Updater(app.deps(feed(release(app.root, '0.2.0'), asked)));
  await updater.check();
  const afterFirst = asked.length;
  await updater.check();
  assert.equal(asked.length, afterFirst);
  assert.equal(afterFirst, 3);
});
