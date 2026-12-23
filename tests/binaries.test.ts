import assert from 'node:assert/strict';
import test from 'node:test';
import { binaryCandidates, binaryDirs, binaryPath, resolveBinaries, resolveClaude } from '../src/main/binaries.ts';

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

test('looking for claude alone tries the chosen file first, then the fixed paths, and names them all when none runs', async () => {
  const usual = binaryCandidates('/Users/owner').claude;
  const lookFor = (runnable: string[], chosen: string | null) => resolveClaude('/Users/owner', async (file) => runnable.includes(file), chosen);
  assert.deepEqual(await lookFor(['/opt/nvm/claude', '/usr/local/bin/claude'], '/opt/nvm/claude'), { name: 'claude', path: '/opt/nvm/claude', searched: ['/opt/nvm/claude', ...usual] });
  assert.deepEqual(await lookFor(['/usr/local/bin/claude'], null), { name: 'claude', path: '/usr/local/bin/claude', searched: usual });
  assert.deepEqual(await lookFor([], null), { name: 'claude', path: null, searched: usual });
});
