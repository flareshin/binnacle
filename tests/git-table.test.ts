import assert from 'node:assert/strict';
import test from 'node:test';
import { ALLOWED_GIT_SUBCOMMANDS, GIT_BINARY, GIT_COMMAND_TABLE, gitArgv, type GitCommandName } from '../src/main/git.ts';

test('the allowed subcommands are pinned', () => {
  assert.deepEqual(ALLOWED_GIT_SUBCOMMANDS, ['worktree', 'status', 'diff', 'log', 'fetch', 'rev-parse']);
  assert.equal(GIT_BINARY, '/usr/bin/git');
});

test('the command table is pinned', () => {
  assert.deepEqual(GIT_COMMAND_TABLE, {
    worktreeList: ['worktree', 'list', '--porcelain'],
    showToplevel: ['rev-parse', '--show-toplevel'],
  });
});

test('every built argv disables fsmonitor first and uses an allowed subcommand', () => {
  for (const name of Object.keys(GIT_COMMAND_TABLE) as GitCommandName[]) {
    const argv = gitArgv(name);
    assert.deepEqual(argv.slice(0, 2), ['-c', 'core.fsmonitor=false'], name);
    assert.ok((ALLOWED_GIT_SUBCOMMANDS as readonly string[]).includes(argv[2] ?? ''), name);
  }
});

test('push, merge and approve cannot be built', () => {
  for (const name of ['push', 'merge', 'approve', 'commit', 'reset', 'checkout', 'config', 'toString', '__proto__']) {
    assert.throws(() => gitArgv(name as GitCommandName), /not in table/, name);
  }
});

test('no table entry carries a forcing, hook-skipping or command-running argument', () => {
  const forbidden = /^(push|merge|approve|--force|-f|--no-verify|--upload-pack.*|--receive-pack.*|--exec.*|--output.*|--ext-diff|-c|--config.*|core\.hooksPath.*)$/;
  for (const argv of Object.values(GIT_COMMAND_TABLE)) {
    for (const token of argv) assert.doesNotMatch(token, forbidden);
  }
});
