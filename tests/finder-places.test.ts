import assert from 'node:assert/strict';
import test from 'node:test';
import { finderTarget, type FinderDirs } from '../src/main/finderPlaces.ts';

const DIRS: FinderDirs = { logs: '/logs', data: '/data', resources: '/res', stateFile: 'state.json' };

test('each Help place points at its own file when the file is there', () => {
  const always = () => true;
  assert.deepEqual(finderTarget('logs', DIRS, always), { kind: 'item', path: '/logs/main.log' });
  assert.deepEqual(finderTarget('data', DIRS, always), { kind: 'item', path: '/data/state.json' });
  assert.deepEqual(finderTarget('notices', DIRS, always), { kind: 'item', path: '/res/THIRD-PARTY-NOTICES.md' });
});

test('a place whose file is not written yet opens its folder, so the menu item never does nothing', () => {
  const asked: string[] = [];
  const target = finderTarget('data', DIRS, (file) => {
    asked.push(file);
    return false;
  });
  assert.deepEqual(target, { kind: 'folder', path: '/data' });
  assert.deepEqual(asked, ['/data/state.json']);
});
