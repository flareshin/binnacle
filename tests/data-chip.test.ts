import assert from 'node:assert/strict';
import test from 'node:test';
import type { DataDirUse, DataDirValues, LoginShellView } from '../src/shared/ipc.ts';
import { dataChipText, KEEL_DEFAULT } from '../src/renderer/state/dataDirs.ts';

const DEFAULT_USE: DataDirUse = { name: 'KEEL_DATA_DIR', used: '/Users/owner/.claude', dropped: null };

function loginShell(values: DataDirValues): LoginShellView {
  return { status: 'read', shell: '/bin/zsh', startupFiles: 'login only', values };
}

test('the data chip shows the KEEL_DATA_DIR value spawns use and says (login shell) only for an absolute login-shell value', () => {
  const absolute: DataDirUse = { name: 'KEEL_DATA_DIR', used: '/Volumes/data/keel', dropped: null };
  assert.equal(dataChipText(loginShell({ KEEL_DATA_DIR: '/Volumes/data/keel' }), [absolute]), '◇ data: /Volumes/data/keel (login shell)');
});

test('the data chip says (default) when the login-shell value is dropped or unset', () => {
  const dropped: DataDirUse = { ...DEFAULT_USE, dropped: 'relative/dir' };
  assert.equal(dataChipText(loginShell({ KEEL_DATA_DIR: 'relative/dir' }), [dropped]), '◇ data: /Users/owner/.claude (default)');
  assert.equal(dataChipText(loginShell({}), [DEFAULT_USE]), '◇ data: /Users/owner/.claude (default)');
  assert.equal(dataChipText(loginShell({ KEEL_DATA_DIR: '' }), [DEFAULT_USE]), '◇ data: /Users/owner/.claude (default)');
});

test('the data chip names the keel default before the values are known and flags an unread login shell', () => {
  assert.equal(dataChipText(loginShell({}), []), `◇ data: ${KEEL_DEFAULT}`);
  assert.equal(dataChipText({ status: 'failed', shell: '/bin/zsh', error: 'timeout' }, [DEFAULT_USE]), 'data ! login shell unread');
});
