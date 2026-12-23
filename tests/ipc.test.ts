import assert from 'node:assert/strict';
import test from 'node:test';
import { isSessionId, isTerminalDimension, isTerminalInput, isWorktreeId, MAX_INPUT_CHARS } from '../src/main/ipcArgs.ts';
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS } from '../src/shared/ipc.ts';

test('the IPC allowlist is pinned; it names no approve or merge call, and its one push call is the owner-confirmed push of a keel-approved worktree', () => {
  const channels = [...Object.values(INVOKE_CHANNELS), ...Object.values(SEND_CHANNELS), ...Object.values(EVENT_CHANNELS)];
  assert.deepEqual(channels, [
    'app:snapshot',
    'app:metrics',
    'project:add',
    'session:create',
    'session:close',
    'session:hold',
    'session:resume',
    'project:remove',
    'worktree:bases',
    'worktree:create',
    'worktree:removal-plan',
    'worktree:remove',
    'worktree:titles',
    'worktree:open-in',
    'first-launch:confirm',
    'claude:choose',
    'claude:clear-choice',
    'claude:check',
    'plugin-dirs:confirm',
    'credential-helper:confirm',
    'ui:pane-width',
    'ui:diff-drawer-height',
    'ui:preferences',
    'ui:selection',
    'ui:project-collapsed',
    'worktree:archive',
    'keel-setup:check',
    'keel-setup:install',
    'keel-setup:update',
    'keel-setup:copy',
    'keel-setup:dismiss',
    'app:quit',
    'window:reload',
    'gate:snapshot',
    'gate:focus',
    'approval:open',
    'worktree:push',
    'worktree:pull-request',
    'diff:summary',
    'diff:file',
    'diff:show-in-finder',
    'worktree:files',
    'artifacts:list',
    'artifacts:read',
    'artifacts:render',
    'progress:list',
    'progress:add',
    'chat:create',
    'codex:create',
    'chat:items',
    'chat:delivery',
    'chat:send',
    'chat:stop',
    'chat:set-model',
    'chat:set-effort',
    'chat:permission',
    'chat:answer',
    'chat:queued',
    'chat:past',
    'chat:open-past',
    'update:view',
    'update:check',
    'update:install',
    'update:dismiss-install-failure',
    'session:input',
    'session:resize',
    'session:data',
    'session:state',
    'app:changed',
    'gate:changed',
    'menu:command',
    'notice:banner',
    'notice:focus',
    'chat:item',
    'chat:delivery-changed',
    'update:changed',
    'progress:changed',
  ]);
  for (const channel of channels) assert.doesNotMatch(channel, /approve|merge|exec|shell|spawn|env/);
  assert.deepEqual(channels.filter((channel) => /push/.test(channel)), ['worktree:push']);
});

test('session ids must be UUIDs and worktree ids must be registry ids, never paths', () => {
  assert.equal(isSessionId('0f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10'), true);
  assert.equal(isSessionId('../../etc'), false);
  assert.equal(isSessionId(42), false);
  assert.equal(isWorktreeId('w12'), true);
  assert.equal(isWorktreeId('/Users/owner/git/keel'), false);
  assert.equal(isWorktreeId('w1; rm -rf /'), false);
});

test('terminal sizes and input are bounded', () => {
  assert.equal(isTerminalDimension(120), true);
  assert.equal(isTerminalDimension(0), false);
  assert.equal(isTerminalDimension(1001), false);
  assert.equal(isTerminalDimension(80.5), false);
  assert.equal(isTerminalInput('a'), true);
  assert.equal(isTerminalInput(''), false);
  assert.equal(isTerminalInput('x'.repeat(MAX_INPUT_CHARS + 1)), false);
  assert.equal(isTerminalInput({ toString: () => 'a' }), false);
});
