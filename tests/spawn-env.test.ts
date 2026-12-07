import assert from 'node:assert/strict';
import test from 'node:test';
import { ALLOWED_ENV_NAMES, buildSpawnEnv, hostIdentityFrom } from '../src/main/spawnEnv.ts';

const pollutedProcessEnv = {
  HOME: '/Users/owner',
  USER: 'owner',
  SHELL: '/bin/zsh',
  TMPDIR: '/var/folders/xx/T/',
  PATH: '/agent/controlled/bin',
  NODE_OPTIONS: '--require /tmp/evil.js',
  KEEL_TEST_BYPASS: '1',
  KEEL_GATE_OFF: '1',
  DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
  KEEL_DATA_DIR: '/from/process/env',
  ANTHROPIC_API_KEY: 'placeholder',
};
const fallback = { home: '/fallback', user: 'fallback', tmpdir: '/tmp/fallback' };

test('the spawn env holds only allowlisted names, whatever the process env carries', () => {
  const env = buildSpawnEnv(hostIdentityFrom(pollutedProcessEnv, fallback), {}, []);
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'LANG', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'TMPDIR', 'USER']);
  for (const name of Object.keys(env)) assert.ok((ALLOWED_ENV_NAMES as readonly string[]).includes(name), name);
  for (const removed of ['NODE_OPTIONS', 'KEEL_TEST_BYPASS', 'KEEL_GATE_OFF', 'DYLD_INSERT_LIBRARIES', 'KEEL_DATA_DIR']) {
    assert.equal(removed in env, false, removed);
  }
});

test('fixed values: xterm-256color, a UTF-8 LANG, LOGNAME from USER', () => {
  const env = buildSpawnEnv(hostIdentityFrom(pollutedProcessEnv, fallback), {}, []);
  assert.equal(env.TERM, 'xterm-256color');
  assert.match(env.LANG ?? '', /UTF-8$/);
  assert.equal(env.LOGNAME, 'owner');
  assert.equal(env.HOME, '/Users/owner');
  assert.equal(env.TMPDIR, '/var/folders/xx/T/');
});

test('PATH is built, never inherited, and includes the pinned node directory', () => {
  const env = buildSpawnEnv(hostIdentityFrom(pollutedProcessEnv, fallback), {}, ['/Users/owner/.local/bin', '/opt/homebrew/bin']);
  const dirs = (env.PATH ?? '').split(':');
  assert.equal(dirs[0], '/Users/owner/.local/bin');
  assert.ok(dirs.includes('/opt/homebrew/bin'));
  assert.ok(dirs.includes('/usr/bin'));
  assert.equal(dirs.includes('/agent/controlled/bin'), false);
  assert.equal(new Set(dirs).size, dirs.length);
});

test('data directories pass through only when the login shell set them, empty values included', () => {
  const host = hostIdentityFrom(pollutedProcessEnv, fallback);
  const unset = buildSpawnEnv(host, {}, []);
  assert.equal('KEEL_DATA_DIR' in unset, false);
  assert.equal('KEEL_OVERLAY_DIR' in unset, false);
  assert.equal('CLAUDE_CONFIG_DIR' in unset, false);

  const set = buildSpawnEnv(host, { KEEL_OVERLAY_DIR: '/overlay', CLAUDE_CONFIG_DIR: '' }, []);
  assert.equal(set.KEEL_OVERLAY_DIR, '/overlay');
  assert.equal(set.CLAUDE_CONFIG_DIR, '');
  assert.equal('KEEL_DATA_DIR' in set, false);
});

test('missing identity variables fall back to the OS values and zsh', () => {
  const host = hostIdentityFrom({}, fallback);
  assert.deepEqual(host, { home: '/fallback', user: 'fallback', shell: '/bin/zsh', tmpdir: '/tmp/fallback' });
});

test('the spawn env is frozen', () => {
  const env = buildSpawnEnv(hostIdentityFrom(pollutedProcessEnv, fallback), {}, []) as Record<string, string>;
  assert.throws(() => {
    env.NODE_OPTIONS = '--inspect';
  }, TypeError);
});
