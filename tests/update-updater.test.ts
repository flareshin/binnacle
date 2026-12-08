import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { UpdateState } from '../src/shared/update.ts';
import { installPlace, removeUpdateLeftovers } from '../src/main/update/bundle.ts';
import type { FetchUrl } from '../src/main/update/download.ts';
import { HELPER_SHELL, installHelperArgs } from '../src/main/update/installHelper.ts';
import { KEPT_RECORD_NAME, keptZipMatches, readKeptRecord, tidyDownloadDir } from '../src/main/update/keptDownload.ts';
import { zipNameFor } from '../src/main/update/manifest.ts';
import { NOTHING_STAGED, REFUSED_BEFORE, Updater, type InstallCheck, type InstallPaths, type UpdaterDeps } from '../src/main/update/updater.ts';
import { updateStatusText } from '../src/renderer/state/updateText.ts';
import { BUNDLE_ID, makeBundle, runTool, zipOf } from './helpers/fakeBundle.ts';

const FEED = 'https://downloads.example/releases';
const KEYS = generateKeyPairSync('ed25519');
const PUBLIC_TEXT = KEYS.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');

interface Release {
  files: Map<string, Uint8Array>;
}

function release(dir: string, version: string, options: { bundleVersion?: string; tamperZip?: boolean; signWith?: typeof KEYS.privateKey; zipBytes?: Buffer } = {}): Release {
  const zipName = zipNameFor(version, 'arm64');
  const zip = options.zipBytes ?? readFileSync(zipOf(makeBundle(path.join(dir, `release-${version}`), options.bundleVersion ?? version), path.join(dir, zipName)));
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

function pathsOf(check: InstallCheck): InstallPaths {
  assert.equal(check.kind, 'install');
  return (check as Extract<InstallCheck, { kind: 'install' }>).paths;
}

function runHelper(root: string, paths: InstallPaths): void {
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
  assert.deepEqual(readdirSync(path.join(app.root, 'userData', 'updates')).sort(), [zipNameFor('0.2.0', 'arm64'), KEPT_RECORD_NAME]);
  assert.match(app.runs(), /echo 0\.1\.0/);
  assert.deepEqual(await updater.installPaths(), NOTHING_STAGED);
  assert.equal(updater.requestInstallOnQuit(), true);
  const check = await updater.installPaths();
  const staged = path.join(app.applications, '.binnacle-update-a1', 'binnacle.app');
  assert.deepEqual(check, { kind: 'install', paths: { installed: app.bundle, staged, previous: path.join(app.applications, '.binnacle-previous.app') } });
  assert.match(app.runs(), /echo 0\.1\.0/);
  runHelper(app.root, pathsOf(check));
  assert.match(app.runs(), /echo 0\.2\.0/);
  assert.ok(app.logged.includes('update.ready'));
});

test('a staged bundle changed after staging is refused at quit: the update shows as failed at install and nothing is handed over', async () => {
  const app = installed();
  const updater = new Updater(app.deps(feed(release(app.root, '0.2.0'))));
  await updater.check();
  assert.equal(updater.requestInstallOnQuit(), true);
  appendFileSync(path.join(app.applications, '.binnacle-update-a1', 'binnacle.app', 'Contents', 'MacOS', 'binnacle'), 'echo planted\n');
  assert.deepEqual(await updater.installPaths(), { kind: 'refused', reason: 'check_failed' });
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'install', reason: 'signature_broken' });
  assert.deepEqual(app.states.at(-1), { phase: 'failed', step: 'install', reason: 'signature_broken' });
  assert.equal(updater.requestInstallOnQuit(), false);
  assert.deepEqual(await updater.installPaths(), NOTHING_STAGED);
  assert.match(app.runs(), /echo 0\.1\.0/);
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
    assert.deepEqual(await updater.installPaths(), NOTHING_STAGED, name);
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

test('a signed release that is not newer than the running app is logged as current with its version', async () => {
  const app = installed();
  const logged: Array<[string, unknown]> = [];
  const updater = new Updater(app.deps(feed(release(app.root, '0.0.9')), { log: (event, fields) => logged.push([event, fields]) }));
  await updater.check();
  assert.deepEqual(logged, [['update.current', { version: '0.0.9' }]]);
  assert.deepEqual(updater.state(), { phase: 'idle', checkedAt: 1_000, foundNothing: false });
});

const ZIP_0_2_0 = `${FEED}/download/v0.2.0/${zipNameFor('0.2.0', 'arm64')}`;

async function nextLaunch(app: ReturnType<typeof installed>, fetchUrl: FetchUrl, overrides: Partial<UpdaterDeps> = {}): Promise<Updater> {
  const deps = app.deps(fetchUrl, overrides);
  await removeUpdateLeftovers(app.applications);
  await tidyDownloadDir(deps.downloadDir, deps.running, deps.log);
  return new Updater(deps);
}

function updatesDir(app: ReturnType<typeof installed>): string {
  return path.join(app.root, 'userData', 'updates');
}

test('after Later or a plain quit, the next launch stages the kept zip without fetching it again', async () => {
  const app = installed();
  const served = release(app.root, '0.2.0');
  const asked: string[] = [];
  const first = await nextLaunch(app, feed(served, asked));
  await first.check();
  assert.deepEqual(first.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  app.states.length = 0;
  const second = await nextLaunch(app, feed(served, asked));
  await second.check();
  assert.deepEqual(second.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  assert.deepEqual(app.states.map((state) => state.phase), ['checking', 'ready']);
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 1);
  assert.equal(asked.length, 5);
  assert.deepEqual(readdirSync(app.applications).sort(), ['.binnacle-update-a1', 'binnacle.app']);
  assert.equal(second.requestInstallOnQuit(), true);
  runHelper(app.root, pathsOf(await second.installPaths()));
  assert.match(app.runs(), /echo 0\.2\.0/);
});

test('a kept zip that was changed after it was saved is downloaded again', async () => {
  const app = installed();
  const served = release(app.root, '0.2.0');
  const asked: string[] = [];
  await (await nextLaunch(app, feed(served, asked))).check();
  appendFileSync(path.join(updatesDir(app), zipNameFor('0.2.0', 'arm64')), 'x');
  const second = await nextLaunch(app, feed(served, asked));
  await second.check();
  assert.deepEqual(second.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 2);
});

test('a release whose bundle failed its check is not downloaded again, and the state says why', async () => {
  const app = installed();
  const served = release(app.root, '0.2.0', { bundleVersion: '0.3.0' });
  const asked: string[] = [];
  const first = await nextLaunch(app, feed(served, asked));
  await first.check();
  assert.deepEqual(first.state(), { phase: 'failed', step: 'verify', reason: 'other_version' });
  assert.deepEqual(readdirSync(updatesDir(app)), [KEPT_RECORD_NAME]);
  const refusedBefore = { phase: 'failed', step: 'verify', reason: 'refused_before: this release failed its check before, so it was not downloaded again' };
  await first.check();
  assert.deepEqual(first.state(), refusedBefore);
  const second = await nextLaunch(app, feed(served, asked));
  await second.check();
  assert.deepEqual(second.state(), refusedBefore);
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 1);
  assert.deepEqual(readdirSync(app.applications), ['binnacle.app']);
});

test('a manifest with a new hash replaces the record and the kept zip', async () => {
  const app = installed();
  const asked: string[] = [];
  await (await nextLaunch(app, feed(release(app.root, '0.2.0', { bundleVersion: '0.3.0' }), asked))).check();
  const fixed = release(path.join(app.root, 'fixed'), '0.2.1');
  const second = await nextLaunch(app, feed(fixed, asked));
  await second.check();
  assert.deepEqual(second.state(), { phase: 'ready', version: '0.2.1', notes: 'What changed in 0.2.1.' });
  assert.deepEqual(readdirSync(updatesDir(app)).sort(), [zipNameFor('0.2.1', 'arm64'), KEPT_RECORD_NAME]);
  const record = await readKeptRecord(updatesDir(app), () => undefined);
  assert.deepEqual(record, { version: '0.2.1', sha512: createHash('sha512').update(fixed.files.get(`${FEED}/download/v0.2.1/${zipNameFor('0.2.1', 'arm64')}`)!).digest('hex'), outcome: 'verified' });
});

test('a record that is not well formed reads as none, so the release is downloaded as usual', async () => {
  const dir = path.join(installed().root, 'updates');
  mkdirSync(dir);
  const sha = 'a'.repeat(128);
  const bad: unknown[] = [
    'not json',
    null,
    [],
    { version: '0.2.0', sha512: sha },
    { version: '0.2.0', sha512: sha, outcome: 'maybe' },
    { version: '0.2.0-beta', sha512: sha, outcome: 'verified' },
    { version: '0.2.0', sha512: 'A'.repeat(128), outcome: 'verified' },
    { version: '0.2.0', sha512: sha.slice(1), outcome: 'refused' },
    { version: 2, sha512: sha, outcome: 'verified' },
  ];
  for (const value of bad) {
    writeFileSync(path.join(dir, KEPT_RECORD_NAME), typeof value === 'string' ? value : JSON.stringify(value));
    assert.equal(await readKeptRecord(dir, () => undefined), null, JSON.stringify(value));
  }
  writeFileSync(path.join(dir, KEPT_RECORD_NAME), JSON.stringify({ version: '0.2.0', sha512: sha, outcome: 'refused' }));
  assert.deepEqual(await readKeptRecord(dir, () => undefined), { version: '0.2.0', sha512: sha, outcome: 'refused' });

  const app = installed();
  const served = release(app.root, '0.2.0');
  mkdirSync(updatesDir(app), { recursive: true });
  writeFileSync(path.join(updatesDir(app), KEPT_RECORD_NAME), '{"version":"0.2.0","outcome":"refused"');
  const asked: string[] = [];
  const updater = await nextLaunch(app, feed(served, asked));
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 1);
});

test('at start the updates folder keeps only the kept zip of a newer version and its record; a partial download is removed', async () => {
  const app = installed();
  const served = release(app.root, '0.2.0');
  await (await nextLaunch(app, feed(served))).check();
  writeFileSync(path.join(updatesDir(app), `${zipNameFor('0.2.0', 'arm64')}.partial`), 'half a zip');
  writeFileSync(path.join(updatesDir(app), 'binnacle-0.1.9-arm64-mac.zip'), 'an old zip');
  await nextLaunch(app, feed(served));
  assert.deepEqual(readdirSync(updatesDir(app)).sort(), [zipNameFor('0.2.0', 'arm64'), KEPT_RECORD_NAME]);

  const logged: Array<[string, unknown]> = [];
  await tidyDownloadDir(updatesDir(app), { bundleId: BUNDLE_ID, version: '0.2.0', arch: 'arm64' }, (event, fields) => logged.push([event, fields]));
  assert.deepEqual(readdirSync(updatesDir(app)), []);
  assert.deepEqual(logged, [['update.downloads_tidied', { removed: [zipNameFor('0.2.0', 'arm64'), KEPT_RECORD_NAME] }]]);

  const missing = path.join(app.root, 'never-made');
  await tidyDownloadDir(missing, { bundleId: BUNDLE_ID, version: '0.1.0', arch: 'arm64' }, () => undefined);
  assert.equal(existsSync(missing), false);
});

test('a staging step that throws removes its staging folder and fails under verify, not check', async () => {
  const app = installed();
  const throwing: UpdaterDeps['run'] = async () => {
    throw new Error('ditto could not start');
  };
  const updater = await nextLaunch(app, feed(release(app.root, '0.2.0')), { run: throwing });
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'verify', reason: 'ditto could not start' });
  assert.deepEqual(readdirSync(app.applications), ['binnacle.app']);
});

const PLUTIL = '/usr/bin/plutil';

function plutilNotRunOnce(): UpdaterDeps['run'] {
  let failed = false;
  return async (file, args) => {
    if (file !== PLUTIL || failed) return runTool(file, args);
    failed = true;
    return { exitCode: null, stdout: '' };
  };
}

test('a zip whose download redirects to plain http fails at download with the hop named in the status text, and nothing is staged', async () => {
  const app = installed();
  const served = release(app.root, '0.2.0');
  const plain = 'http://objects.example/binnacle.zip';
  const redirectsZip: FetchUrl = async (url, signal, followHop) => {
    if (url === ZIP_0_2_0 && !followHop(plain)) throw new Error('the request was stopped');
    return feed(served)(url, signal, followHop);
  };
  const updater = new Updater(app.deps(redirectsZip));
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'download', reason: `redirected_off_https: ${plain}` });
  assert.equal(updateStatusText({ runningVersion: '0.1.0', automatic: true, state: updater.state(), installFailure: null }), `Update failed at download: redirected_off_https: ${plain}`);
  assert.deepEqual(readdirSync(app.applications), ['binnacle.app']);
  assert.equal(updater.requestInstallOnQuit(), false);
});

test('a tool that could not run when the staged bundle is checked again at quit is reported as tool_failed, not as a failed check, and nothing is handed over', async () => {
  const app = installed();
  let plutilRuns = true;
  const run: UpdaterDeps['run'] = async (file, args) => (file === PLUTIL && !plutilRuns ? { exitCode: null, stdout: '' } : runTool(file, args));
  const updater = new Updater(app.deps(feed(release(app.root, '0.2.0')), { run }));
  await updater.check();
  assert.equal(updater.requestInstallOnQuit(), true);
  plutilRuns = false;
  assert.deepEqual(await updater.installPaths(), { kind: 'refused', reason: 'tool_failed' });
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'install', reason: 'tool_failed' });
  assert.deepEqual(await updater.installPaths(), NOTHING_STAGED);
  assert.match(app.runs(), /echo 0\.1\.0/);
});

test('a tool that could not run fails the check without refusing the release, so the next check stages it', async () => {
  const app = installed();
  const asked: string[] = [];
  const updater = await nextLaunch(app, feed(release(app.root, '0.2.0'), asked), { run: plutilNotRunOnce() });
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'verify', reason: 'tool_failed' });
  assert.equal((await readKeptRecord(updatesDir(app), () => undefined))?.outcome, 'verified');
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 1);
  assert.equal((await readKeptRecord(updatesDir(app), () => undefined))?.outcome, 'verified');
});

test('a zip that does not extract fails the check without refusing the release, so the next check tries it again', async () => {
  const app = installed();
  const asked: string[] = [];
  const updater = await nextLaunch(app, feed(release(app.root, '0.2.0', { zipBytes: Buffer.from('not a zip') }), asked));
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'verify', reason: 'extract_failed' });
  assert.equal((await readKeptRecord(updatesDir(app), () => undefined))?.outcome, 'verified');
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'verify', reason: 'extract_failed' });
  assert.deepEqual(readdirSync(app.applications), ['binnacle.app']);
});

test('a manual check tries a refused release again once; an automatic check after it stops at the refusal', async () => {
  const app = installed();
  const asked: string[] = [];
  const updater = await nextLaunch(app, feed(release(app.root, '0.2.0', { bundleVersion: '0.3.0' }), asked));
  await updater.check();
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'verify', reason: 'other_version' });
  await updater.check('automatic');
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'verify', reason: REFUSED_BEFORE });
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 1);
  await updater.check('manual');
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'verify', reason: 'other_version' });
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 2);
  assert.ok(app.logged.includes('update.refused_record_ignored'));
  await updater.check('automatic');
  assert.deepEqual(updater.state(), { phase: 'failed', step: 'verify', reason: REFUSED_BEFORE });
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 2);
});

test('a kept zip of the same size with one byte changed is downloaded again', async () => {
  const app = installed();
  const served = release(app.root, '0.2.0');
  const asked: string[] = [];
  await (await nextLaunch(app, feed(served, asked))).check();
  const kept = path.join(updatesDir(app), zipNameFor('0.2.0', 'arm64'));
  const bytes = readFileSync(kept);
  const middle = bytes.byteLength >> 1;
  bytes.writeUInt8(bytes.readUInt8(middle) ^ 1, middle);
  writeFileSync(kept, bytes);
  const second = await nextLaunch(app, feed(served, asked));
  await second.check();
  assert.deepEqual(second.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 2);
});

test('a kept zip that is a link, even to the right bytes, is not used: the zip is downloaded again and the link target is left alone', async () => {
  const app = installed();
  const served = release(app.root, '0.2.0');
  const asked: string[] = [];
  await (await nextLaunch(app, feed(served, asked))).check();
  const kept = path.join(updatesDir(app), zipNameFor('0.2.0', 'arm64'));
  const elsewhere = path.join(app.root, 'elsewhere.zip');
  renameSync(kept, elsewhere);
  symlinkSync(elsewhere, kept);
  const second = await nextLaunch(app, feed(served, asked));
  await second.check();
  assert.deepEqual(second.state(), { phase: 'ready', version: '0.2.0', notes: 'What changed in 0.2.0.' });
  assert.equal(asked.filter((url) => url === ZIP_0_2_0).length, 2);
  assert.equal(lstatSync(kept).isFile(), true);
  assert.deepEqual(readFileSync(elsewhere), served.files.get(ZIP_0_2_0));
});

test('a kept zip matches only when both its size and its sha512 are the signed ones', async () => {
  const dir = installed().root;
  const file = path.join(dir, 'kept.zip');
  const bytes = Buffer.from('the kept zip');
  writeFileSync(file, bytes);
  const sha512 = createHash('sha512').update(bytes).digest('hex');
  assert.equal(await keptZipMatches(file, { size: bytes.byteLength, sha512 }), true);
  assert.equal(await keptZipMatches(file, { size: bytes.byteLength + 1, sha512 }), false);
  assert.equal(await keptZipMatches(file, { size: bytes.byteLength, sha512: createHash('sha512').update('other').digest('hex') }), false);
});

test('an updates folder that is a link is removed as a link at start; the folder it points to keeps its files', async () => {
  const app = installed();
  const target = path.join(app.root, 'precious');
  mkdirSync(target);
  writeFileSync(path.join(target, 'sentinel.txt'), 'keep me');
  mkdirSync(path.join(app.root, 'userData'));
  symlinkSync(target, updatesDir(app));
  const logged: string[] = [];
  await tidyDownloadDir(updatesDir(app), { bundleId: BUNDLE_ID, version: '0.1.0', arch: 'arm64' }, (event) => logged.push(event));
  assert.equal(existsSync(updatesDir(app)), false);
  assert.equal(lstatSync(path.join(app.root, 'userData')).isDirectory(), true);
  assert.deepEqual(readdirSync(path.join(app.root, 'userData')), []);
  assert.deepEqual(readdirSync(target), ['sentinel.txt']);
  assert.deepEqual(logged, ['update.downloads_link_removed']);
});
