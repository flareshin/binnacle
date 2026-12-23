import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeAnthropicKey } from './helpers/fakeSecrets.ts';
import { MAX_ARTIFACT_FILTER_CHARS } from '../src/shared/artifacts.ts';
import { MAX_PROGRESS_TEXT_ARG_CHARS } from '../src/main/ipcArgs.ts';
import { INVOKE_CHANNELS, SEND_CHANNELS } from '../src/shared/ipc.ts';
import { registerIpc, type AppServices, type IpcMainLike, type IpcSender } from '../src/main/ipcHandlers.ts';

const APP_URL = 'file:///app/dist/renderer/index.html';
const APP_FRAME: IpcSender = { senderFrame: { url: APP_URL } };
const FOREIGN_FRAME: IpcSender = { senderFrame: { url: 'https://evil.example/' } };

function wired() {
  const handlers = new Map<string, (event: IpcSender, ...args: unknown[]) => unknown>();
  const listeners = new Map<string, (event: IpcSender, ...args: unknown[]) => void>();
  const ipc: IpcMainLike = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: (channel, listener) => void listeners.set(channel, listener),
  };
  const calls: string[] = [];
  const logged: string[] = [];
  const record = (name: string) => (...args: unknown[]) => {
    calls.push(`${name}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
    return Promise.resolve({ ok: true });
  };
  const services = new Proxy({} as AppServices, { get: (_target, name) => record(String(name)) });
  registerIpc(ipc, (event) => event.senderFrame?.url === APP_URL, services, (event) => logged.push(event));
  return { handlers, listeners, calls, logged };
}

test('choosing claude passes nothing from the page to main: a path sent with the call is dropped', async () => {
  const { handlers, calls } = wired();
  await handlers.get(INVOKE_CHANNELS.chooseClaude)!(APP_FRAME, '/tmp/agent/claude');
  await handlers.get(INVOKE_CHANNELS.clearClaudeChoice)!(APP_FRAME, '/tmp/agent/claude');
  await handlers.get(INVOKE_CHANNELS.checkClaude)!(APP_FRAME, '/tmp/agent/claude');
  assert.deepEqual(calls, ['chooseClaude()', 'clearClaudeChoice()', 'checkClaude()']);
});

test('every invoke and send channel is registered and nothing else', () => {
  const { handlers, listeners } = wired();
  assert.deepEqual([...handlers.keys()].sort(), Object.values(INVOKE_CHANNELS).sort());
  assert.deepEqual([...listeners.keys()].sort(), Object.values(SEND_CHANNELS).sort());
});

test('a call from a frame other than the app is refused before any service runs', async () => {
  const { handlers, listeners, calls, logged } = wired();
  for (const [channel, handler] of handlers) {
    assert.throws(() => handler(FOREIGN_FRAME, 'p1'), /refused/, channel);
  }
  listeners.get(SEND_CHANNELS.sessionInput)!(FOREIGN_FRAME, '00000000-0000-4000-8000-000000000000', 'ls\r');
  assert.deepEqual(calls, []);
  assert.deepEqual(logged, ['ipc.refused']);
});

test('bad arguments are rejected without reaching the services', async () => {
  const { handlers, listeners, calls } = wired();
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(APP_FRAME, ...args);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.createSession, '/Users/owner/git/keel', 80, 24), { ok: false, error: 'Invalid session request' });
  for (const kind of ['chat', 'zsh -c id', 7, null]) assert.deepEqual(await invoke(INVOKE_CHANNELS.createSession, 'w1', 80, 24, kind), { ok: false, error: 'Invalid session request' }, String(kind));
  assert.deepEqual(await invoke(INVOKE_CHANNELS.createWorktree, 'p1', 'main', 'x'.repeat(201)), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.createWorktree, '../p1', 'main', 'feat'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.removeWorktree, 'w1; rm -rf /'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.removeWorktree, 'w1; rm -rf /', null), { ok: false, error: 'Invalid request' });
  for (const token of [undefined, 7, '', 'abc', 'F'.repeat(64), `${'a'.repeat(64)}\n`, ['a'.repeat(64)]]) assert.deepEqual(await invoke(INVOKE_CHANNELS.removeWorktree, 'w1', token), { ok: false, error: 'Invalid request' }, String(token));
  assert.deepEqual(await invoke(INVOKE_CHANNELS.listBases, 42), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.closeSession, '../../etc', true), { closed: true });
  for (const confirmed of [undefined, 'true', 1, null]) assert.deepEqual(await invoke(INVOKE_CHANNELS.closeSession, '00000000-0000-4000-8000-000000000000', confirmed), { closed: true }, String(confirmed));
  for (const badId of ['../../etc', 7, null, undefined, ['00000000-0000-4000-8000-000000000000']]) assert.equal(await invoke(INVOKE_CHANNELS.sessionHold, badId), null, String(badId));
  await invoke(INVOKE_CHANNELS.removeProject, { id: 'p1' });
  listeners.get(SEND_CHANNELS.sessionResize)!(APP_FRAME, '00000000-0000-4000-8000-000000000000', 0, 24);
  listeners.get(SEND_CHANNELS.sessionInput)!(APP_FRAME, 'not-a-uuid', 'ls\r');
  assert.deepEqual(calls, []);

  await invoke(INVOKE_CHANNELS.createWorktree, 'p1', 'origin/main', 'feat/login');
  assert.deepEqual(calls, ['createWorktree("p1","origin/main","feat/login")']);
  calls.length = 0;
  assert.deepEqual(await handlers.get(INVOKE_CHANNELS.removeWorktree)!(APP_FRAME, 'w1', null), { ok: true });
  assert.deepEqual(await handlers.get(INVOKE_CHANNELS.removeWorktree)!(APP_FRAME, 'w1', 'a'.repeat(64)), { ok: true });
  assert.deepEqual(calls, ['removeWorktree("w1",null)', `removeWorktree("w1","${'a'.repeat(64)}")`]);
  calls.length = 0;
  await handlers.get(INVOKE_CHANNELS.closeSession)!(APP_FRAME, '00000000-0000-4000-8000-000000000000', false);
  await handlers.get(INVOKE_CHANNELS.closeSession)!(APP_FRAME, '00000000-0000-4000-8000-000000000000', true);
  assert.deepEqual(calls, ['closeSession("00000000-0000-4000-8000-000000000000",false)', 'closeSession("00000000-0000-4000-8000-000000000000",true)']);
  calls.length = 0;
  await handlers.get(INVOKE_CHANNELS.sessionHold)!(APP_FRAME, '00000000-0000-4000-8000-000000000000');
  assert.deepEqual(calls, ['sessionHold("00000000-0000-4000-8000-000000000000")']);
});

test('an approval request with an invalid chain id never reaches main and is logged', async () => {
  const { handlers, calls, logged } = wired();
  const open = (chainId: unknown) => handlers.get(INVOKE_CHANNELS.openApproval)!(APP_FRAME, chainId);
  assert.deepEqual(await open('r-1'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await open('rv-20261207T101712Z-f58ac8; keel approve x'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await open({ id: 'rv-20261207T101712Z-f58ac8' }), { ok: false, error: 'Invalid request' });
  await handlers.get(INVOKE_CHANNELS.focusWorktree)!(APP_FRAME, '/Users/owner/git/keel');
  assert.deepEqual(calls, []);
  assert.deepEqual(logged, ['approval.invalid_chain_id', 'approval.invalid_chain_id', 'approval.invalid_chain_id']);
  await open('rv-20261207T101712Z-f58ac8');
  assert.deepEqual(calls, ['openApproval("rv-20261207T101712Z-f58ac8")']);
});

test('diff requests need a worktree id, a repo-relative path, a change of diffed or untracked and a boolean before reaching the diff reader', async () => {
  const { handlers, calls } = wired();
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(APP_FRAME, ...args);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.diffSummary, '/Users/owner/git/keel'), { kind: 'failed', base: null, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.diffFile, 'w1', '/etc/passwd', 'diffed', false), { kind: 'failed', path: '/etc/passwd', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.diffFile, 'w1', 'a\0b', 'diffed', false), { kind: 'failed', path: 'a\0b', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.diffFile, 'w1', 'src/a.ts', 'diffed', 'yes'), { kind: 'failed', path: 'src/a.ts', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.diffFile, 'w1', 42, 'diffed', true), { kind: 'failed', path: '', error: 'Invalid request' });
  for (const change of ['staged', 'Diffed', '', undefined, true]) {
    assert.deepEqual(await invoke(INVOKE_CHANNELS.diffFile, 'w1', 'src/a.ts', change, true), { kind: 'failed', path: 'src/a.ts', error: 'Invalid request' }, String(change));
  }
  assert.deepEqual(await invoke(INVOKE_CHANNELS.diffFile, 'p1', 'src/a.ts', 'diffed', true), { kind: 'failed', path: 'src/a.ts', error: 'Invalid request' });
  assert.deepEqual(calls, []);
  await invoke(INVOKE_CHANNELS.diffSummary, 'w1');
  await invoke(INVOKE_CHANNELS.diffFile, 'w1', 'src/a.ts', 'diffed', true);
  await invoke(INVOKE_CHANNELS.diffFile, 'w1', 'src/a.ts', 'untracked', false);
  assert.deepEqual(calls, ['diffSummary("w1")', 'diffFile("w1","src/a.ts","diffed",true)', 'diffFile("w1","src/a.ts","untracked",false)']);
});

test('Show in Finder for a diff file takes a worktree id and a repo-relative path, never an absolute one', async () => {
  const { handlers, calls } = wired();
  const invoke = (...args: unknown[]) => handlers.get(INVOKE_CHANNELS.diffShowInFinder)!(APP_FRAME, ...args);
  for (const args of [['/Users/owner/git/keel', 'a.ts'], ['w1', '/etc/passwd'], ['w1', 'a\0b'], ['w1', 42], ['w1', '']]) {
    assert.deepEqual(await invoke(...args), { ok: false, error: 'Invalid request' }, JSON.stringify(args));
  }
  assert.deepEqual(calls, []);
  await invoke('w1', 'src/x.command', '/Applications/Evil.app');
  assert.deepEqual(calls, ['diffShowInFinder("w1","src/x.command")']);
});

test('a diff drawer height reaches the services only as an integer between 220 and 4320 px, or null', async () => {
  const { handlers, calls } = wired();
  const invoke = (...args: unknown[]) => handlers.get(INVOKE_CHANNELS.setDiffDrawerHeight)!(APP_FRAME, ...args);
  for (const px of [219, 4321, 300.5, '300', undefined, Number.NaN, { px: 300 }]) assert.equal(await invoke(px), false, String(px));
  assert.deepEqual(calls, []);
  await invoke(220);
  await invoke(4320);
  await invoke(null);
  assert.deepEqual(calls, ['setDiffDrawerHeight(220)', 'setDiffDrawerHeight(4320)', 'setDiffDrawerHeight(null)']);
});

test('a file list request needs a worktree id and carries nothing else to main', async () => {
  const { handlers, calls } = wired();
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(APP_FRAME, ...args);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.worktreeFiles, '/Users/owner/git/keel'), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.worktreeFiles, 42), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(calls, []);
  await invoke(INVOKE_CHANNELS.worktreeFiles, 'w1', '--others', '/etc');
  assert.deepEqual(calls, ['worktreeFiles("w1")']);
});

test('artifact requests carry only a worktree id, a filter text up to its cap and an artifact id that main issued, never a path, URL or MIME type', async () => {
  const { handlers, calls } = wired();
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(APP_FRAME, ...args);
  const id = `f${'a'.repeat(24)}`;
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsList, '/Users/owner/git/keel'), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsList, 42, ''), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsList, 'w1'), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsList, 'w1', 42), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsList, 'w1', 'x'.repeat(MAX_ARTIFACT_FILTER_CHARS + 1)), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRead, 'w1', 'docs/report.md'), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRead, 'w1', '/etc/passwd'), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRead, 'w1', 'data:image/svg+xml;base64,PHN2Zz4='), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRead, 'w1', `${id}0`), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRead, 'w1', id.toUpperCase()), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRead, '../w1', id), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(calls, []);
  await invoke(INVOKE_CHANNELS.artifactsList, 'w1', 'notes', '/etc');
  await invoke(INVOKE_CHANNELS.artifactsList, 'w1', 'x'.repeat(MAX_ARTIFACT_FILTER_CHARS));
  await invoke(INVOKE_CHANNELS.artifactsRead, 'w1', id, 'image/png');
  assert.deepEqual(calls, ['artifactsList("w1","notes")', `artifactsList("w1","${'x'.repeat(MAX_ARTIFACT_FILTER_CHARS)}")`, `artifactsRead("w1","${id}")`]);
});

test('progress requests carry only a worktree id and, to add, a text up to its cap; the author is not taken from the page', async () => {
  const { handlers, calls } = wired();
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(APP_FRAME, ...args);
  for (const worktreeId of ['/Users/owner/git/keel', '../w1', 42, null, undefined]) {
    assert.deepEqual(await invoke(INVOKE_CHANNELS.progressList, worktreeId), { kind: 'failed', error: 'Invalid request' }, String(worktreeId));
    assert.deepEqual(await invoke(INVOKE_CHANNELS.progressAdd, worktreeId, 'note'), { ok: false, error: 'Invalid request' }, String(worktreeId));
  }
  for (const text of [undefined, null, 42, ['note'], { toString: () => 'note' }, 'x'.repeat(MAX_PROGRESS_TEXT_ARG_CHARS + 1)]) {
    assert.deepEqual(await invoke(INVOKE_CHANNELS.progressAdd, 'w1', text), { ok: false, error: 'Invalid request' }, typeof text);
  }
  assert.deepEqual(calls, []);
  await invoke(INVOKE_CHANNELS.progressList, 'w1', '/etc/passwd');
  await invoke(INVOKE_CHANNELS.progressAdd, 'w1', 'tests pass', 'Chat 9');
  await invoke(INVOKE_CHANNELS.progressAdd, 'w2', '');
  await invoke(INVOKE_CHANNELS.progressAdd, 'w2', 'x'.repeat(MAX_PROGRESS_TEXT_ARG_CHARS));
  assert.deepEqual(calls, ['progressList("w1")', 'progressAdd("w1","tests pass")', 'progressAdd("w2","")', `progressAdd("w2","${'x'.repeat(MAX_PROGRESS_TEXT_ARG_CHARS)}")`]);
  assert.equal(MAX_PROGRESS_TEXT_ARG_CHARS, 4096);
});

test('a render request carries a worktree id, an artifact id main issued and a numeric width hint, never a path, URL, MIME or HTML', async () => {
  const { handlers, calls } = wired();
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(APP_FRAME, ...args);
  const id = `f${'b'.repeat(24)}`;
  const invalid = { kind: 'failed', error: 'Invalid request' };
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRender, 'w1', 'docs/page.html', 300), invalid);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRender, 'w1', '<script>alert(1)</script>', 300), invalid);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRender, '../w1', id, 300), invalid);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRender, 'w1', id, '300'), invalid);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRender, 'w1', id, Number.NaN), invalid);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRender, 'w1', id, Number.POSITIVE_INFINITY), invalid);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.artifactsRender, 'w1', id), invalid);
  assert.deepEqual(calls, []);
  await invoke(INVOKE_CHANNELS.artifactsRender, 'w1', id, 100000, 'file:///etc/passwd');
  assert.deepEqual(calls, [`artifactsRender("w1","${id}",100000)`]);
  assert.throws(() => handlers.get(INVOKE_CHANNELS.artifactsRender)!({ senderFrame: { url: 'binnacle-render://document/1' } }, 'w1', id, 300), /refused/);
});

test('chat requests need a session id, a request id, a known choice and bounded text before reaching main', async () => {
  const { handlers, calls } = wired();
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(APP_FRAME, ...args);
  const session = '00000000-0000-4000-8000-0000000000c1';
  assert.deepEqual(await invoke(INVOKE_CHANNELS.createChat, '/Users/owner/git/keel'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.createCodexChat, '/Users/owner/git/keel'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.createCodexChat, { worktreeId: 'w1', codexPath: '/tmp/x' }), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.chatItems, '../x'), []);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.chatDelivery, '../x'), { plan: [], agents: [] });
  assert.equal(await invoke(INVOKE_CHANNELS.chatSend, session, '   '), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSend, session, 'x'.repeat(64 * 1024 + 1)), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSend, 'not-a-uuid', 'hi'), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSend, session, 'hi', [{ mediaType: 'image/svg+xml', data: 'PHN2Zz4=' }]), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSend, session, 'hi', 'iVBORw0KGgo='), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatPermission, session, 'p1', 'allow_always'), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatPermission, session, 'p1; rm', 'deny'), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatQueued, session, 'u1', 'send_all'), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatQueued, session, 'u1; rm', 'withdraw'), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatQueued, 'not-a-uuid', 'u1', 'withdraw'), false);
  assert.deepEqual(await invoke(INVOKE_CHANNELS.pastChats, '/Users/owner/git/keel'), { kind: 'failed', error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.pushWorktree, '/Users/owner/git/keel'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.openPullRequest, '/Users/owner/git/keel'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.openPastChat, 'w1', '../x'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.openPastChat, '/tmp', session), { ok: false, error: 'Invalid request' });
  assert.equal(await invoke(INVOKE_CHANNELS.chatAnswer, session, 'q1', []), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatAnswer, session, 'q1', ['a', 'b', 'c', 'd', 'e']), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatAnswer, session, 'q1', 'yes'), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSetModel, session, ''), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSetModel, session, 'm'.repeat(201)), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSetModel, session, { model: 'opus' }), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSetModel, 'not-a-uuid', 'opus'), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSetEffort, session, 'ultra'), false);
  assert.equal(await invoke(INVOKE_CHANNELS.chatSetEffort, session, { effortLevel: 'high', permissions: {} }), false);
  await invoke(INVOKE_CHANNELS.chatStop, 42);
  assert.deepEqual(calls, []);
  await invoke(INVOKE_CHANNELS.createChat, 'w1');
  await invoke(INVOKE_CHANNELS.createCodexChat, 'w1', '/tmp/other-codex', ['--trust']);
  await invoke(INVOKE_CHANNELS.chatSend, session, 'list the files');
  await invoke(INVOKE_CHANNELS.chatSend, session, '', [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }]);
  await invoke(INVOKE_CHANNELS.chatPermission, session, 'p1', 'deny');
  await invoke(INVOKE_CHANNELS.chatQueued, session, 'u4', 'withdraw');
  await invoke(INVOKE_CHANNELS.pastChats, 'w1');
  await invoke(INVOKE_CHANNELS.pushWorktree, 'w1');
  await invoke(INVOKE_CHANNELS.openPullRequest, 'w1');
  await invoke(INVOKE_CHANNELS.openPastChat, 'w1', session);
  await invoke(INVOKE_CHANNELS.chatAnswer, session, 'q2', ['main']);
  await invoke(INVOKE_CHANNELS.chatSetModel, session, 'opus');
  await invoke(INVOKE_CHANNELS.chatSetModel, session, null);
  await invoke(INVOKE_CHANNELS.chatSetEffort, session, 'high');
  await invoke(INVOKE_CHANNELS.chatStop, session);
  assert.deepEqual(calls, [
    'createChat("w1")',
    'createCodexChat("w1")',
    `chatSend("${session}","list the files",[])`,
    `chatSend("${session}","",[{"mediaType":"image/png","data":"iVBORw0KGgo="}])`,
    `chatPermission("${session}","p1","deny")`,
    `chatQueued("${session}","u4","withdraw")`,
    'pastChats("w1")',
    'pushWorktree("w1")',
    'openPullRequest("w1")',
    `openPastChat("w1","${session}")`,
    `chatAnswer("${session}","q2",["main"])`,
    `chatSetModel("${session}","opus")`,
    `chatSetModel("${session}",null)`,
    `chatSetEffort("${session}","high")`,
    `chatStop("${session}")`,
  ]);
});

test('a pane width reaches the services only for a known side and an integer within its limits, or null', async () => {
  const { handlers, calls } = wired();
  const invoke = (...args: unknown[]) => handlers.get(INVOKE_CHANNELS.setPaneWidth)!(APP_FRAME, ...args);
  for (const [side, px] of [['center', 300], ['sidebar', 209], ['sidebar', 321], ['gate', 300.5], ['gate', '300'], ['gate', undefined], [{ side: 'gate' }, 300]] as const) {
    assert.equal(await invoke(side, px), false, JSON.stringify([side, px]));
  }
  assert.deepEqual(calls, []);
  await invoke('sidebar', 300);
  await invoke('gate', null);
  assert.deepEqual(calls, ['setPaneWidth("sidebar",300)', 'setPaneWidth("gate",null)']);
});

test('a preferences change reaches the services only as known fields, each within its limits', async () => {
  const { handlers, calls } = wired();
  const invoke = (preferences: unknown) => handlers.get(INVOKE_CHANNELS.setPreferences)!(APP_FRAME, preferences);
  const valid = { theme: 'dark', terminalFontFamily: 'JetBrains Mono', terminalFontSize: 14, terminalScrollback: 8000, terminalScreenReader: false, checkForUpdates: false, noticeSound: true, editor: 'none' };
  const rejected: unknown[] = [
    undefined,
    'dark',
    [valid],
    { ...valid, theme: 'sepia' },
    { ...valid, terminalFontFamily: '' },
    { ...valid, terminalFontFamily: 'Menlo", serif' },
    { ...valid, terminalFontFamily: 'x'.repeat(65) },
    { ...valid, terminalFontSize: 10 },
    { ...valid, terminalFontSize: 25 },
    { ...valid, terminalFontSize: '14' },
    { ...valid, terminalScrollback: 999 },
    { ...valid, terminalScrollback: 20_001 },
    { ...valid, terminalScrollback: 8000.5 },
    { ...valid, checkForUpdates: 'yes' },
    { ...valid, terminalScreenReader: 'on' },
    { ...valid, terminalScreenReader: 1 },
    { ...valid, checkForUpdates: 1 },
    { checkForUpdates: null },
    { ...valid, claudePath: '/tmp/evil' },
    { claudePath: '/tmp/evil' },
    { theme: undefined },
    {},
  ];
  for (const preferences of rejected) assert.equal(await invoke(preferences), false, JSON.stringify(preferences));
  assert.deepEqual(calls, []);
  await invoke(valid);
  await invoke({ terminalFontSize: 11 });
  await invoke({ checkForUpdates: true });
  await invoke({ terminalScreenReader: true });
  assert.deepEqual(calls, [`setPreferences(${JSON.stringify(valid)})`, 'setPreferences({"terminalFontSize":11})', 'setPreferences({"checkForUpdates":true})', 'setPreferences({"terminalScreenReader":true})']);
});

test('the renderer can only ask main to open an owner dialog: a bad key never reaches the services and no value is forwarded', async () => {
  const { handlers, calls } = wired();
  const helper = (...args: unknown[]) => handlers.get(INVOKE_CHANNELS.confirmCredentialHelper)!(APP_FRAME, ...args);
  const pluginDirs = (...args: unknown[]) => handlers.get(INVOKE_CHANNELS.confirmPluginDirs)!(APP_FRAME, ...args);
  for (const key of ['', 'policyHelper', 'headersHelper', 'APIKEYHELPER', 42, null, { key: 'apiKeyHelper' }, 'x'.repeat(5000)]) {
    assert.equal(await helper(key, '/Users/owner/bin/key-helper'), false, JSON.stringify(key));
  }
  assert.deepEqual(calls, []);
  await helper('apiKeyHelper', `echo ${fakeAnthropicKey('api03', 'forged')}`);
  await pluginDirs('/tmp/forged-plugins');
  assert.deepEqual(calls, ['confirmCredentialHelper("apiKeyHelper")', 'confirmPluginDirs()']);
});

test('the keel setup channels forward no renderer argument: no command, path or option reaches main', async () => {
  const { handlers, calls } = wired();
  const hostile = ['/tmp/evil.command', ['--write', '--adopt'], { script: '/tmp/x' }];
  for (const channel of [INVOKE_CHANNELS.checkKeel, INVOKE_CHANNELS.installKeel, INVOKE_CHANNELS.updateKeel, INVOKE_CHANNELS.copyKeelCommands, INVOKE_CHANNELS.dismissKeelSetup]) {
    await handlers.get(channel)!(APP_FRAME, ...hostile);
  }
  assert.deepEqual(calls, ['checkKeel()', 'installKeel()', 'updateKeel()', 'copyKeelCommands()', 'dismissKeelSetup()']);
});

test('the update channels forward no renderer argument: no URL, path or version reaches main', async () => {
  const { handlers, calls } = wired();
  const hostile = ['https://evil.example/update.json', '/tmp/binnacle.app', '9.9.9', { feedBase: 'https://evil.example', version: '9.9.9', bundle: '/Applications/binnacle.app' }];
  for (const channel of [INVOKE_CHANNELS.updateView, INVOKE_CHANNELS.updateCheck, INVOKE_CHANNELS.updateInstall, INVOKE_CHANNELS.dismissInstallFailure]) {
    await handlers.get(channel)!(APP_FRAME, ...hostile);
  }
  assert.deepEqual(calls, ['updateView()', 'updateCheck()', 'updateInstall()', 'dismissInstallFailure()']);
});

test('the update channels are refused from any frame other than the app, before the services run', () => {
  const { handlers, calls } = wired();
  for (const channel of [INVOKE_CHANNELS.updateView, INVOKE_CHANNELS.updateCheck, INVOKE_CHANNELS.updateInstall, INVOKE_CHANNELS.dismissInstallFailure]) {
    assert.throws(() => handlers.get(channel)!(FOREIGN_FRAME), /refused/, channel);
  }
  assert.deepEqual(calls, []);
});

test('resume and open-in refuse malformed ids, sizes and openers before any service runs', async () => {
  const { handlers, calls } = wired();
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(APP_FRAME, ...args);
  const sessionId = '00000000-0000-4000-8000-000000000001';
  assert.deepEqual(await invoke(INVOKE_CHANNELS.resumeSession, '../../etc', 80, 24), { ok: false, error: 'Invalid session request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.resumeSession, sessionId, 0, 24), { ok: false, error: 'Invalid session request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.openWorktree, '/Users/owner/git/keel', 'terminal'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.openWorktree, 'w1', 'iTerm; rm -rf /'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(await invoke(INVOKE_CHANNELS.openWorktree, 'w1', '/bin/sh'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(calls, []);

  await invoke(INVOKE_CHANNELS.resumeSession, sessionId, 80, 24);
  await invoke(INVOKE_CHANNELS.openWorktree, 'w1', 'finder');
  assert.deepEqual(calls, [`resumeSession("${sessionId}",80,24)`, 'openWorktree("w1","finder")']);
});

test('a selection carries only a worktree id and a session id or null; anything else never reaches main', async () => {
  const { handlers, calls } = wired();
  const invoke = (...args: unknown[]) => handlers.get(INVOKE_CHANNELS.setSelection)!(APP_FRAME, ...args);
  assert.equal(await invoke('/Users/owner/git/keel', null), false);
  assert.equal(await invoke('w1', '../../etc'), false);
  assert.equal(await invoke('w1', undefined), false);
  assert.equal(await invoke('w1'), false);
  assert.deepEqual(calls, []);
  await invoke('w1', null);
  await invoke('w2', '0f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10');
  assert.deepEqual(calls, ['setSelection("w1",null)', 'setSelection("w2","0f8c2a52-3b5f-4f53-9d55-3b2a6a3c1e10")']);
});

test('a project collapse carries only a project id and a boolean; anything else never reaches main', async () => {
  const { handlers, calls } = wired();
  const invoke = (...args: unknown[]) => handlers.get(INVOKE_CHANNELS.setProjectCollapsed)!(APP_FRAME, ...args);
  for (const [projectId, collapsed] of [['/Users/owner/git/keel', true], ['p1', 'true'], ['p1', 1], ['p1', undefined], [{ id: 'p1' }, true]] as const) {
    assert.equal(await invoke(projectId, collapsed), false, JSON.stringify([projectId, collapsed]));
  }
  assert.deepEqual(calls, []);
  await invoke('p1', true);
  await invoke('p2', false);
  assert.deepEqual(calls, ['setProjectCollapsed("p1",true)', 'setProjectCollapsed("p2",false)']);
});

test('archiving carries only a worktree id and a boolean; anything else is refused before any service runs', async () => {
  const { handlers, calls } = wired();
  const invoke = (...args: unknown[]) => handlers.get(INVOKE_CHANNELS.setWorktreeArchived)!(APP_FRAME, ...args);
  for (const [worktreeId, archived] of [['/Users/owner/git/keel', true], ['w1; rm -rf /', true], ['w1', 'true'], ['w1', 1], ['w1', undefined], [{ id: 'w1' }, true], [undefined, false]] as const) {
    assert.deepEqual(await invoke(worktreeId, archived), { ok: false, error: 'Invalid request' }, JSON.stringify([worktreeId, archived]));
  }
  assert.deepEqual(await invoke('w1'), { ok: false, error: 'Invalid request' });
  assert.deepEqual(calls, []);
  await invoke('w1', true);
  await invoke('w2', false);
  assert.deepEqual(calls, ['setWorktreeArchived("w1",true)', 'setWorktreeArchived("w2",false)']);
});

test('Reload Window takes no argument and reaches the service only when called with none', async () => {
  const { handlers, calls } = wired();
  const reload = handlers.get(INVOKE_CHANNELS.reloadWindow)!;
  assert.equal(await reload(APP_FRAME, 'https://evil.example/'), false);
  assert.equal(await reload(APP_FRAME, undefined), false);
  assert.deepEqual(calls, []);
  await reload(APP_FRAME);
  assert.deepEqual(calls, ['reloadWindow()']);
});
