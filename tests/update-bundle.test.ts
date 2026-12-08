import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { installPlace, removeUpdateLeftovers, stageBundle, swapBundles } from '../src/main/update/bundle.ts';
import { BUNDLE_ID, makeBundle, runTool, zipOf } from './helpers/fakeBundle.ts';

const EXPECTED = { bundleId: BUNDLE_ID, version: '0.2.0' };

function scratch(): string {
  return realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-bundle-')));
}

test('the app can replace itself only where it is a real bundle the user can write, not translocated and not on a mounted image', () => {
  const writable = () => true;
  assert.deepEqual(installPlace('/Applications/binnacle.app/Contents/MacOS/binnacle', writable), { kind: 'ok', bundle: '/Applications/binnacle.app', parent: '/Applications' });
  assert.deepEqual(installPlace('/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', writable), { kind: 'unsupported', reason: 'not_a_bundle' });
  assert.deepEqual(installPlace('/usr/local/bin/binnacle', writable), { kind: 'unsupported', reason: 'not_a_bundle' });
  assert.deepEqual(installPlace('/private/var/folders/x/T/AppTranslocation/1234/d/binnacle.app/Contents/MacOS/binnacle', writable), { kind: 'unsupported', reason: 'translocated' });
  assert.deepEqual(installPlace('/Volumes/binnacle 0.1.0/binnacle.app/Contents/MacOS/binnacle', writable), { kind: 'unsupported', reason: 'on_a_volume' });
  assert.deepEqual(installPlace('/Applications/binnacle.app/Contents/MacOS/binnacle', (target) => target !== '/Applications'), { kind: 'unsupported', reason: 'not_writable' });
  assert.deepEqual(installPlace('/Applications/binnacle.app/Contents/MacOS/binnacle', (target) => target === '/Applications'), { kind: 'unsupported', reason: 'not_writable' });
});

test('a zip holding one signed binnacle.app of the expected id and version is staged', async () => {
  const dir = scratch();
  const zip = zipOf(makeBundle(path.join(dir, 'src'), '0.2.0'), path.join(dir, 'update.zip'));
  const stagingDir = path.join(dir, '.binnacle-update-a');
  assert.deepEqual(await stageBundle(zip, stagingDir, EXPECTED, runTool), { kind: 'staged', bundle: path.join(stagingDir, 'binnacle.app'), stagingDir });
});

test('a zip that is not exactly that bundle is refused and its staging folder is removed', async () => {
  const cases: Array<[string, (dir: string) => string]> = [
    ['extract_failed', (dir) => {
      writeFileSync(path.join(dir, 'broken.zip'), 'not a zip');
      return path.join(dir, 'broken.zip');
    }],
    ['unexpected_contents', (dir) => zipOf(makeBundle(path.join(dir, 'src'), '0.2.0', { name: 'other.app' }), path.join(dir, 'u.zip'))],
    ['unexpected_contents', (dir) => {
      makeBundle(path.join(dir, 'src'), '0.2.0');
      writeFileSync(path.join(dir, 'src', 'extra.command'), '#!/bin/sh\n');
      return zipOf(path.join(dir, 'src'), path.join(dir, 'u.zip'), false);
    }],
    ['not_a_real_bundle', (dir) => {
      mkdirSync(path.join(dir, 'src'));
      makeBundle(path.join(dir, 'elsewhere'), '0.2.0');
      symlinkSync(path.join(dir, 'elsewhere', 'binnacle.app'), path.join(dir, 'src', 'binnacle.app'));
      return zipOf(path.join(dir, 'src'), path.join(dir, 'u.zip'), false);
    }],
    ['other_app', (dir) => zipOf(makeBundle(path.join(dir, 'src'), '0.2.0', { bundleId: 'com.example.other' }), path.join(dir, 'u.zip'))],
    ['other_version', (dir) => zipOf(makeBundle(path.join(dir, 'src'), '0.3.0'), path.join(dir, 'u.zip'))],
    ['signature_broken', (dir) => {
      const bundle = makeBundle(path.join(dir, 'src'), '0.2.0');
      appendFileSync(path.join(bundle, 'Contents', 'MacOS', 'binnacle'), 'echo added after signing\n');
      return zipOf(bundle, path.join(dir, 'u.zip'));
    }],
    ['signature_broken', (dir) => zipOf(makeBundle(path.join(dir, 'src'), '0.2.0', { sign: false }), path.join(dir, 'u.zip'))],
  ];
  for (const [reason, build] of cases) {
    const dir = scratch();
    const stagingDir = path.join(dir, '.binnacle-update-a');
    assert.deepEqual(await stageBundle(build(dir), stagingDir, EXPECTED, runTool), { kind: 'failed', reason }, reason);
    assert.equal(existsSync(stagingDir), false, reason);
  }
});

test('the swap puts the staged bundle where the installed one was and keeps the old one beside it until the next start', async () => {
  const dir = scratch();
  const installed = makeBundle(path.join(dir, 'Applications'), '0.1.0');
  const staged = makeBundle(path.join(dir, 'Applications', '.binnacle-update-a'), '0.2.0');
  await swapBundles(installed, staged);
  assert.match(readFileSync(path.join(installed, 'Contents', 'MacOS', 'binnacle'), 'utf8'), /echo 0\.2\.0/);
  assert.match(readFileSync(path.join(dir, 'Applications', '.binnacle-previous.app', 'Contents', 'MacOS', 'binnacle'), 'utf8'), /echo 0\.1\.0/);
  assert.deepEqual((await removeUpdateLeftovers(path.join(dir, 'Applications'))).sort(), ['.binnacle-previous.app', '.binnacle-update-a']);
  assert.deepEqual(readdirSync(path.join(dir, 'Applications')), ['binnacle.app']);
});

test('a swap that cannot bring the new bundle in puts the old one back', async () => {
  const dir = scratch();
  const installed = makeBundle(path.join(dir, 'Applications'), '0.1.0');
  await assert.rejects(swapBundles(installed, path.join(dir, 'Applications', '.binnacle-update-a', 'binnacle.app')), /ENOENT/);
  assert.match(readFileSync(path.join(installed, 'Contents', 'MacOS', 'binnacle'), 'utf8'), /echo 0\.1\.0/);
});
