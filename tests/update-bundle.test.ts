import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkStagedBundle, CONTENT_FAILURES, installPlace, removeUpdateLeftovers, stageBundle, type RunTool } from '../src/main/update/bundle.ts';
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

test('a staged bundle is checked again as it is on disk: a real directory of the expected id and version with an intact signature', async () => {
  const dir = scratch();
  const staged = makeBundle(path.join(dir, '.binnacle-update-a'), '0.2.0');
  assert.equal(await checkStagedBundle(staged, EXPECTED, runTool), null);
  assert.equal(await checkStagedBundle(staged, { ...EXPECTED, version: '0.3.0' }, runTool), 'other_version');
  assert.equal(await checkStagedBundle(staged, { ...EXPECTED, bundleId: 'com.example.other' }, runTool), 'other_app');
  assert.equal(await checkStagedBundle(path.join(dir, 'absent', 'binnacle.app'), EXPECTED, runTool), 'not_a_real_bundle');
  mkdirSync(path.join(dir, 'linked'));
  symlinkSync(staged, path.join(dir, 'linked', 'binnacle.app'));
  assert.equal(await checkStagedBundle(path.join(dir, 'linked', 'binnacle.app'), EXPECTED, runTool), 'not_a_real_bundle');
  appendFileSync(path.join(staged, 'Contents', 'MacOS', 'binnacle'), 'echo changed after staging\n');
  assert.equal(await checkStagedBundle(staged, EXPECTED, runTool), 'signature_broken');
});

test('the leftovers of an install, the previous bundle and the staging folders, are removed and nothing else', async () => {
  const dir = scratch();
  const applications = path.join(dir, 'Applications');
  makeBundle(applications, '0.2.0');
  makeBundle(applications, '0.1.0', { name: '.binnacle-previous.app' });
  mkdirSync(path.join(applications, '.binnacle-update-a'));
  makeBundle(applications, '1.0.0', { name: 'Other.app', sign: false });
  assert.deepEqual((await removeUpdateLeftovers(applications)).sort(), ['.binnacle-previous.app', '.binnacle-update-a']);
  assert.deepEqual(readdirSync(applications).sort(), ['Other.app', 'binnacle.app']);
  assert.match(readFileSync(path.join(applications, 'binnacle.app', 'Contents', 'MacOS', 'binnacle'), 'utf8'), /echo 0\.2\.0/);
});

test('leftovers that hold an app.asar archive are removed whole, by a tool outside Electron\'s archive-aware file calls', async () => {
  const applications = scratch();
  const previous = makeBundle(applications, '0.1.0', { name: '.binnacle-previous.app' });
  mkdirSync(path.join(previous, 'Contents', 'Resources'), { recursive: true });
  writeFileSync(path.join(previous, 'Contents', 'Resources', 'app.asar'), 'archive');
  assert.deepEqual(await removeUpdateLeftovers(applications), ['.binnacle-previous.app']);
  assert.deepEqual(readdirSync(applications), []);
  const source = readFileSync(path.join(import.meta.dirname, '..', 'src', 'main', 'update', 'bundle.ts'), 'utf8');
  assert.match(source, /runFile\(RM, \['-rf', '--', target\]/);
  assert.doesNotMatch(source, /\brm\b[^;]*from 'node:fs/);
});

test('a staging step that throws still removes its staging folder before the error goes on', async () => {
  const dir = scratch();
  const zip = zipOf(makeBundle(path.join(dir, 'src'), '0.2.0'), path.join(dir, 'update.zip'));
  const stagingDir = path.join(dir, '.binnacle-update-t');
  await assert.rejects(stageBundle(zip, stagingDir, EXPECTED, async () => {
    throw new Error('ditto could not start');
  }), /ditto could not start/);
  assert.equal(existsSync(stagingDir), false);
});

test('after an install that could not put the previous app back, the previous bundle is kept so the failure text stays true; staging folders still go', async () => {
  const applications = scratch();
  makeBundle(applications, '0.1.0', { name: '.binnacle-previous.app' });
  mkdirSync(path.join(applications, '.binnacle-update-a'));
  assert.deepEqual(await removeUpdateLeftovers(applications, { keepPrevious: true }), ['.binnacle-update-a']);
  assert.deepEqual(readdirSync(applications), ['.binnacle-previous.app']);
});

function oneToolExits(tool: string, exitCode: number | null): RunTool {
  return async (file, args) => (file === tool ? { exitCode, stdout: '' } : runTool(file, args));
}

test('only a tool\'s own verdict refuses a bundle: plutil exit 1 and codesign exit 1 or 3 do; a tool that could not run or exited otherwise is tool_failed, which refuses nothing', async () => {
  const dir = scratch();
  const staged = makeBundle(path.join(dir, '.binnacle-update-a'), '0.2.0');
  const cases: Array<[string, number | null, string]> = [
    ['/usr/bin/plutil', 1, 'other_app'],
    ['/usr/bin/plutil', 2, 'tool_failed'],
    ['/usr/bin/plutil', 127, 'tool_failed'],
    ['/usr/bin/plutil', null, 'tool_failed'],
    ['/usr/bin/codesign', 1, 'signature_broken'],
    ['/usr/bin/codesign', 3, 'signature_broken'],
    ['/usr/bin/codesign', 2, 'tool_failed'],
    ['/usr/bin/codesign', null, 'tool_failed'],
  ];
  for (const [tool, exitCode, reason] of cases) assert.equal(await checkStagedBundle(staged, EXPECTED, oneToolExits(tool, exitCode)), reason, `${tool} ${exitCode}`);
  assert.equal(CONTENT_FAILURES.includes('tool_failed'), false);
  assert.equal(CONTENT_FAILURES.includes('extract_failed'), false);
});

test('ditto that could not run is tool_failed; ditto that ran and refused the archive is extract_failed', async () => {
  const dir = scratch();
  const zip = zipOf(makeBundle(path.join(dir, 'src'), '0.2.0'), path.join(dir, 'update.zip'));
  assert.deepEqual(await stageBundle(zip, path.join(dir, '.binnacle-update-a'), EXPECTED, oneToolExits('/usr/bin/ditto', null)), { kind: 'failed', reason: 'tool_failed' });
  assert.deepEqual(await stageBundle(zip, path.join(dir, '.binnacle-update-b'), EXPECTED, oneToolExits('/usr/bin/ditto', 1)), { kind: 'failed', reason: 'extract_failed' });
  assert.equal(existsSync(path.join(dir, '.binnacle-update-a')), false);
});
