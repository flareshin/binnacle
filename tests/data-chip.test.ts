import assert from 'node:assert/strict';
import test from 'node:test';
import type { DataDirUse } from '../src/shared/ipc.ts';
import { dataDirsHeading, dataDirSource } from '../src/renderer/state/dataDirs.ts';

const DEFAULT_USE: DataDirUse = { name: 'KEEL_DATA_DIR', used: '/Users/owner/.claude', dropped: null };

test('a data directory comes from the login shell only when the login shell set the value in use', () => {
  assert.equal(dataDirSource({ KEEL_DATA_DIR: '/Volumes/data/keel' }, { ...DEFAULT_USE, used: '/Volumes/data/keel' }), 'login shell');
  assert.equal(dataDirSource({ KEEL_DATA_DIR: 'relative/dir' }, { ...DEFAULT_USE, dropped: 'relative/dir' }), 'default');
  assert.equal(dataDirSource({}, DEFAULT_USE), 'default');
  assert.equal(dataDirSource({ KEEL_DATA_DIR: '' }, DEFAULT_USE), 'default');
});

test('the heading names the login shell, and its startup files only when they were read', () => {
  assert.equal(dataDirsHeading({ status: 'read', shell: '/bin/zsh', startupFiles: 'login only', values: {} }), 'Data directories · login shell /bin/zsh (login only)');
  assert.equal(dataDirsHeading({ status: 'failed', shell: '/bin/zsh', error: 'timeout' }), 'Data directories · login shell /bin/zsh');
});
