import assert from 'node:assert/strict';
import test from 'node:test';
import { binaryCandidates, binaryDirs, binaryPath, resolveBinaries } from '../src/main/binaries.ts';

test('claude is searched in the fixed candidate order', () => {
  assert.deepEqual(binaryCandidates('/Users/owner').claude, [
    '/Users/owner/.local/bin/claude',
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    '/Users/owner/.claude/local/claude',
  ]);
  assert.equal(binaryCandidates('/Users/owner').keel[0], '/Users/owner/.claude/bin/keel');
  assert.equal(binaryCandidates('/Users/owner').node[0], '/opt/homebrew/bin/node');
});

test('the first executable candidate wins and a missing binary lists what was searched', async () => {
  const executable = new Set(['/opt/homebrew/bin/claude', '/usr/local/bin/claude', '/opt/homebrew/bin/node']);
  const binaries = await resolveBinaries('/Users/owner', async (file) => executable.has(file));
  assert.equal(binaryPath(binaries, 'claude'), '/opt/homebrew/bin/claude');
  assert.equal(binaryPath(binaries, 'keel'), null);
  assert.deepEqual(binaries.find((binary) => binary.name === 'keel')?.searched, binaryCandidates('/Users/owner').keel);
  assert.deepEqual(binaryDirs(binaries), ['/opt/homebrew/bin', '/opt/homebrew/bin']);
});
