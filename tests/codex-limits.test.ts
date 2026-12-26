import assert from 'node:assert/strict';
import test from 'node:test';
import { codexServerArgs, isLimited, limitedThread, mcpServersIn } from '../src/main/codex/codexLimits.ts';

const LIMITED = { sandbox: { type: 'readOnly', networkAccess: false }, activePermissionProfile: { id: 'p1', extends: null }, approvalPolicy: 'on-request', approvalsReviewer: 'user' };

test('codex is started as an app server with the account connectors, plugins, image generation, hooks, web search and the notify command off', () => {
  assert.deepEqual(codexServerArgs(), ['app-server', '--disable', 'apps', '--disable', 'plugins', '--disable', 'image_generation', '--disable', 'hooks', '--config', 'web_search="disabled"', '--config', 'notify=[]']);
});

test('a thread is asked for read-only access under a profile that denies the credentials file, with the owner answering approvals and every configured MCP server off', () => {
  assert.deepEqual(limitedThread({ cwd: '/repo/wt', codexHome: '/home/owner/.codex', profile: 'p1', mcpServers: ['notion', 'a.b'] }), {
    cwd: '/repo/wt',
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user',
    config: {
      default_permissions: 'p1',
      permissions: { p1: { filesystem: { ':root': 'read', '/home/owner/.codex/auth.json': 'deny' } } },
      mcp_servers: { notion: { enabled: false }, 'a.b': { enabled: false } },
    },
  });
});

test('the MCP server names come from the config codex reports; a report without a readable config gives none to trust', () => {
  assert.deepEqual(mcpServersIn({ config: { mcp_servers: { notion: { command: 'x' }, github: {} } } }), ['notion', 'github']);
  assert.deepEqual(mcpServersIn({ config: { model: 'm' } }), []);
  assert.deepEqual(mcpServersIn({ config: { mcp_servers: null } }), []);
  assert.equal(mcpServersIn({}), null);
  assert.equal(mcpServersIn({ config: { mcp_servers: ['notion'] } }), null);
});

test('a thread counts as limited only when codex reports every limit back', () => {
  assert.equal(isLimited(LIMITED, 'p1'), true);
  const loosened: Record<string, unknown>[] = [
    { sandbox: { type: 'workspaceWrite', networkAccess: false } },
    { sandbox: { type: 'dangerFullAccess' } },
    { sandbox: { type: 'readOnly', networkAccess: true } },
    { sandbox: { type: 'readOnly' } },
    { sandbox: undefined },
    { activePermissionProfile: { id: ':workspace' } },
    { activePermissionProfile: null },
    { approvalPolicy: 'never' },
    { approvalsReviewer: 'auto_review' },
    { approvalsReviewer: undefined },
  ];
  for (const change of loosened) assert.equal(isLimited({ ...LIMITED, ...change }, 'p1'), false, JSON.stringify(change));
});
