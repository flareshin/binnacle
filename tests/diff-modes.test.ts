import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseNumstatZ, withBodyStamp } from '../src/main/diff.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

test('creating or deleting an executable is not a change to the executable bit of an existing file', () => {
  const raw = ':000000 100755 0000000 abc1234 A\0new\0:100755 000000 abc1234 0000000 D\0old\0';
  const files = parseNumstatZ(raw + '1\t0\tnew\x000\t1\told\0');
  assert.deepEqual(files.map((file) => [file.path, file.mode]), [['new', undefined], ['old', undefined]]);
});

test('a malformed raw header cannot invent a mode for the following numstat row', () => {
  const files = parseNumstatZ(':invalid\0name\x001\t0\tname\0');
  assert.deepEqual(files, [{ path: 'name', change: 'diffed', added: 1, deleted: 0, binary: false }]);
});

test('a tracked file replaced after git diff keeps the mode git reported', async (t) => {
  const box = gitSandbox();
  t.after(box.cleanup);
  symlinkSync('missing', path.join(box.dir, 'file'));
  const stamped = await withBodyStamp(box.dir, {
    path: 'file', change: 'diffed', stage: 'unstaged', mode: 'executable-added', deletion: false, added: 0, deleted: 0, binary: false,
  });
  assert.equal(stamped.mode, 'executable-added');
});
