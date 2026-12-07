import assert from 'node:assert/strict';
import test from 'node:test';
import { ALLOWED_ENV_NAMES, buildSpawnEnv, hostIdentityFrom, resolveDataDirs } from '../src/main/spawnEnv.ts';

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
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'KEEL_DATA_DIR', 'KEEL_OVERLAY_DIR', 'LANG', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'TMPDIR', 'USER']);
  for (const name of Object.keys(env)) assert.ok((ALLOWED_ENV_NAMES as readonly string[]).includes(name), name);
  for (const removed of ['NODE_OPTIONS', 'KEEL_TEST_BYPASS', 'KEEL_GATE_OFF', 'DYLD_INSERT_LIBRARIES']) {
    assert.equal(removed in env, false, removed);
  }
  assert.equal(env.KEEL_DATA_DIR, '/Users/owner/.claude');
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

test('KEEL_DATA_DIR and KEEL_OVERLAY_DIR are always set: an absolute login-shell value wins, else the keel defaults under HOME', () => {
  const host = hostIdentityFrom(pollutedProcessEnv, fallback);
  const unset = buildSpawnEnv(host, {}, []);
  assert.equal(unset.KEEL_DATA_DIR, '/Users/owner/.claude');
  assert.equal(unset.KEEL_OVERLAY_DIR, '/Users/owner/git/keel-overlay');
  assert.equal('CLAUDE_CONFIG_DIR' in unset, false);

  const set = buildSpawnEnv(host, { KEEL_DATA_DIR: '/data', KEEL_OVERLAY_DIR: '/overlay', CLAUDE_CONFIG_DIR: '/cfg' }, []);
  assert.equal(set.KEEL_DATA_DIR, '/data');
  assert.equal(set.KEEL_OVERLAY_DIR, '/overlay');
  assert.equal(set.CLAUDE_CONFIG_DIR, '/cfg');
});

test('the keel defaults are never derived from CLAUDE_CONFIG_DIR', () => {
  const env = buildSpawnEnv(hostIdentityFrom(pollutedProcessEnv, fallback), { CLAUDE_CONFIG_DIR: '/agent/cfg' }, []);
  assert.equal(env.KEEL_DATA_DIR, '/Users/owner/.claude');
  assert.equal(env.KEEL_OVERLAY_DIR, '/Users/owner/git/keel-overlay');
});

test('empty and relative data-directory values are dropped: keel dirs fall back to the defaults, CLAUDE_CONFIG_DIR stays unset', () => {
  const env = buildSpawnEnv(hostIdentityFrom(pollutedProcessEnv, fallback), { KEEL_DATA_DIR: '', KEEL_OVERLAY_DIR: 'overlay', CLAUDE_CONFIG_DIR: '~owner/cfg' }, []);
  assert.equal(env.KEEL_DATA_DIR, '/Users/owner/.claude');
  assert.equal(env.KEEL_OVERLAY_DIR, '/Users/owner/git/keel-overlay');
  assert.equal('CLAUDE_CONFIG_DIR' in env, false);
});

test('a leading ~/ or a bare ~ expands to HOME before the absolute-path test, as keel expands it', () => {
  const host = hostIdentityFrom(pollutedProcessEnv, fallback);
  const env = buildSpawnEnv(host, { KEEL_DATA_DIR: '~/kd', KEEL_OVERLAY_DIR: '~', CLAUDE_CONFIG_DIR: '~/cfg' }, []);
  assert.equal(env.KEEL_DATA_DIR, '/Users/owner/kd');
  assert.equal(env.KEEL_OVERLAY_DIR, '/Users/owner');
  assert.equal(env.CLAUDE_CONFIG_DIR, '/Users/owner/cfg');
});

test('each data directory reports the value used and any login-shell value that was dropped', () => {
  assert.deepEqual(resolveDataDirs('/Users/owner', { KEEL_DATA_DIR: '~/kd', KEEL_OVERLAY_DIR: 'overlay' }), [
    { name: 'KEEL_DATA_DIR', used: '/Users/owner/kd', dropped: null },
    { name: 'KEEL_OVERLAY_DIR', used: '/Users/owner/git/keel-overlay', dropped: 'overlay' },
    { name: 'CLAUDE_CONFIG_DIR', used: null, dropped: null },
  ]);
  assert.deepEqual(resolveDataDirs('/Users/owner', { CLAUDE_CONFIG_DIR: '' })[2], { name: 'CLAUDE_CONFIG_DIR', used: null, dropped: null });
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
