import assert from 'node:assert/strict';
import test from 'node:test';
import type { DataDirUse } from '../src/shared/ipc.ts';
import { dataChipText, KEEL_DEFAULT } from '../src/renderer/state/dataDirs.ts';

const USED: DataDirUse[] = [
  { name: 'KEEL_DATA_DIR', used: '/Users/owner/.claude', dropped: 'relative/dir' },
  { name: 'KEEL_OVERLAY_DIR', used: '/Users/owner/git/keel-overlay', dropped: null },
];

test('the data chip shows the KEEL_DATA_DIR value spawns use, not the raw login-shell value', () => {
  const loginShell = { status: 'read' as const, shell: '/bin/zsh', startupFiles: 'login only' as const, values: { KEEL_DATA_DIR: 'relative/dir' } };
  assert.equal(dataChipText(loginShell, USED), '◇ data: /Users/owner/.claude (login shell)');
  assert.equal(dataChipText(loginShell, []), `◇ data: ${KEEL_DEFAULT} (login shell)`);
  assert.equal(dataChipText({ status: 'failed', shell: '/bin/zsh', error: 'timeout' }, USED), 'data ! login shell unread');
});
