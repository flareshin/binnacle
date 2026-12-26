import assert from 'node:assert/strict';
import test from 'node:test';
import type { AccountInfo } from '@anthropic-ai/claude-agent-sdk';
import { authKind, authLogFields, chatAuth } from '../src/main/chat/chatAuth.ts';
import { authChipView, authFailedText, NOT_SIGNED_IN_TEXT, type ChatAuth } from '../src/shared/auth.ts';
import type { ChatItem } from '../src/shared/chat.ts';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SessionView } from '../src/shared/ipc.ts';
import { SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { latestChatAuth } from '../src/renderer/state/viewModel.ts';
import { chatHarness, fakeChatStarter, flush, SIGNED_IN_ACCOUNT } from './helpers/fakeChat.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { AuthChip } = await importTsx<{ AuthChip: FunctionComponent<{ auth: ChatAuth }> }>('src/renderer/components/AuthChip.tsx');

const INIT = (apiKeySource: string) => ({ type: 'system', subtype: 'init', permissionMode: 'default', apiKeySource });
const RESULT = (isError: boolean) => ({ type: 'result', subtype: 'success', is_error: isError, result: '' });
const noticeTexts = (items: readonly ChatItem[]) => items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []));
const AUTH_FAILED_TURN = {
  type: 'assistant',
  parent_tool_use_id: null,
  error: 'authentication_failed',
  message: { content: [{ type: 'text', text: 'Invalid API key · Please run /login' }] },
};

test('signed in or not is decided from accountInfo; a cloud provider or an API key is not "not signed in"', () => {
  const rows: Array<[AccountInfo, string | null, string]> = [
    [{ subscriptionType: 'max', tokenSource: 'claude.ai', apiProvider: 'firstParty' }, 'none', 'account'],
    [{ tokenSource: 'claude.ai', apiProvider: 'firstParty' }, 'none', 'account'],
    [{ subscriptionType: 'team', apiProvider: 'gateway' }, 'none', 'account'],
    [{ apiProvider: 'bedrock' }, 'none', 'provider'],
    [{ apiProvider: 'vertex' }, null, 'provider'],
    [{ apiProvider: 'firstParty', apiKeySource: '/login managed key' }, '/login managed key', 'key'],
    [{ apiProvider: 'firstParty' }, 'ANTHROPIC_API_KEY', 'key'],
    [{ apiProvider: 'firstParty' }, 'apiKeyHelper', 'key'],
    [{ apiProvider: 'firstParty', apiKeySource: 'apiKeyHelper' }, 'none', 'key'],
    [{ apiProvider: 'firstParty', email: 'owner@example.com' }, 'none', 'account'],
    [{ email: 'owner@example.com' }, null, 'account'],
    [{ apiProvider: 'firstParty' }, 'oauth', 'account'],
    [{ apiProvider: 'gateway' }, 'none', 'provider'],
    [{ apiProvider: 'firstParty' }, 'none', 'none'],
    [{ apiProvider: 'firstParty', tokenSource: 'none', email: '' }, 'none', 'none'],
    [{}, null, 'none'],
  ];
  for (const [account, source, expected] of rows) assert.equal(authKind(account, source), expected, JSON.stringify([account, source]));
});

test('the chip is neutral for a sign-in and the /login key, amber naming the source for ANTHROPIC_API_KEY and apiKeyHelper', () => {
  const auth = (overrides: Partial<ChatAuth>): ChatAuth => ({ kind: 'account', apiKeySource: 'none', subscriptionType: 'max', apiProvider: 'firstParty', tokenSource: 'claude.ai', email: 'owner@example.com', ...overrides });
  assert.deepEqual(authChipView(auth({})), { text: 'claude: max', warning: null });
  assert.deepEqual(authChipView(auth({ apiProvider: 'gateway' })), { text: 'claude: max · gateway', warning: null });
  assert.deepEqual(authChipView(auth({ kind: 'provider', subscriptionType: null, apiProvider: 'bedrock' })), { text: 'claude: bedrock', warning: null });
  assert.deepEqual(authChipView(auth({ kind: 'key', subscriptionType: null, apiKeySource: '/login managed key' })), { text: 'claude: Console key', warning: null });
  assert.deepEqual(authChipView(auth({ kind: 'key', subscriptionType: null, apiKeySource: 'ANTHROPIC_API_KEY' })), {
    text: 'claude: ANTHROPIC_API_KEY',
    warning: 'Requests use an API key from the ANTHROPIC_API_KEY environment variable, not your Claude sign-in.',
  });
  assert.deepEqual(authChipView(auth({ apiKeySource: 'apiKeyHelper' })), {
    text: 'claude: max · apiKeyHelper',
    warning: 'Requests use an API key from the apiKeyHelper command in settings, not your Claude sign-in.',
  });
  assert.deepEqual(authChipView(auth({ apiKeySource: 'oauth' })), { text: 'claude: max', warning: null });
  assert.deepEqual(authChipView(auth({ kind: 'none', subscriptionType: null })), { text: 'claude: not signed in', warning: NOT_SIGNED_IN_TEXT });
  for (const kind of ['account', 'key', 'provider', 'none', 'unread'] as const) {
    const view = authChipView(auth({ kind }));
    assert.doesNotMatch(`${view.text} ${view.warning ?? ''}`, /owner@example\.com|✓|green/);
  }
});

test('chat.auth logs the picked fields and marks a legacy key source, never the email or the organization', () => {
  const fields = authLogFields(chatAuth({ ...SIGNED_IN_ACCOUNT }, 'oauth'));
  assert.deepEqual(fields, { kind: 'account', apiKeySource: 'oauth', legacyKeySource: true, subscriptionType: 'max', apiProvider: 'firstParty', tokenSource: 'claude.ai' });
  assert.equal(authLogFields(chatAuth({ ...SIGNED_IN_ACCOUNT }, 'none')).legacyKeySource, false);
});

test('a signed-in chat reads accountInfo once, reports the account and logs it without email or organization', async () => {
  const chat = chatHarness();
  chat.query.emit(INIT('none'));
  chat.query.emit(INIT('none'));
  await flush();
  await flush();
  assert.equal(chat.query.accountReads, 1);
  assert.equal(chat.auths.length, 1);
  assert.equal(chat.auths[0]!.kind, 'account');
  assert.equal(chat.auths[0]!.email, 'owner@example.com');
  assert.equal(chat.items.some((item) => item.kind === 'notice'), false);
  const logged = JSON.stringify(chat.logs.filter(([event]) => event.startsWith('chat.auth')));
  assert.match(logged, /"kind":"account"/);
  assert.doesNotMatch(JSON.stringify(chat.logs), /owner@example\.com|Owner Org/);
});

test('a plainly empty account shows the not-signed-in notice once and the chip says not signed in, with no failed turn', async () => {
  const chat = chatHarness();
  chat.query.account = () => Promise.resolve({ apiProvider: 'firstParty' });
  chat.query.emit(INIT('none'));
  await flush();
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'none');
  assert.equal(authChipView(chat.auths.at(-1)!).text, 'claude: not signed in');
  assert.deepEqual(noticeTexts(chat.items), [NOT_SIGNED_IN_TEXT]);
});

test('an auth failure after a plainly empty account does not repeat the notice', async () => {
  const chat = chatHarness();
  chat.query.account = () => Promise.resolve({ apiProvider: 'firstParty' });
  chat.query.emit(INIT('none'));
  await flush();
  await flush();
  chat.query.emit(AUTH_FAILED_TURN);
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'none');
  assert.deepEqual(noticeTexts(chat.items), [NOT_SIGNED_IN_TEXT]);
});

test('an account with an email but no subscription, from init source none on firstParty, is signed in with a neutral chip and no notice', async () => {
  const chat = chatHarness();
  chat.query.account = () => Promise.resolve({ apiProvider: 'firstParty', email: 'owner@example.com' });
  chat.query.emit(INIT('none'));
  await flush();
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'account');
  assert.deepEqual(authChipView(chat.auths.at(-1)!), { text: 'claude: signed in', warning: null });
  assert.deepEqual(noticeTexts(chat.items), []);
});

test('a turn that fails with authentication_failed shows the not-signed-in notice even after a signed-in account read', async () => {
  const chat = chatHarness();
  chat.query.emit(INIT('none'));
  await flush();
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'account');
  chat.query.emit(AUTH_FAILED_TURN);
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'none');
  assert.ok(chat.items.some((item) => item.kind === 'notice' && item.text === NOT_SIGNED_IN_TEXT));
  assert.ok(chat.logs.some(([event]) => event === 'chat.auth_failed'));
});

test('an auth failure before accountInfo answers is not overwritten by a later signed-in answer', async () => {
  const chat = chatHarness();
  let answer: (account: AccountInfo) => void = () => undefined;
  chat.query.account = () => new Promise((resolve) => (answer = resolve));
  chat.query.emit(INIT('none'));
  chat.query.emit(AUTH_FAILED_TURN);
  await flush();
  answer({ ...SIGNED_IN_ACCOUNT });
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'none');
});

test('a failed accountInfo reads as "account not read" and does not claim not signed in', async () => {
  const chat = chatHarness();
  chat.query.account = () => Promise.reject(new Error('control request timed out'));
  chat.query.emit(INIT('none'));
  await flush();
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'unread');
  assert.equal(authChipView(chat.auths.at(-1)!).text, 'claude: account not read');
  assert.equal(chat.items.some((item) => item.kind === 'notice'), false);
  assert.ok(chat.logs.some(([event, fields]) => event === 'chat.auth_unread' && fields.message === 'control request timed out'));
});

test('an accountInfo answer that arrives after the chat closed is dropped', async () => {
  const chat = chatHarness();
  let answer: (account: AccountInfo) => void = () => undefined;
  chat.query.account = () => new Promise((resolve) => (answer = resolve));
  chat.query.emit(INIT('none'));
  await flush();
  chat.session.close();
  answer({ apiProvider: 'firstParty' });
  await flush();
  assert.equal(chat.auths.length, 0);
  assert.equal(chat.items.some((item) => item.kind === 'notice'), false);
});

test('an ANTHROPIC_API_KEY chat is signed in by key and its chip warns with the source', async () => {
  const chat = chatHarness();
  chat.query.account = () => Promise.resolve({ apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' });
  chat.query.emit(INIT('ANTHROPIC_API_KEY'));
  await flush();
  await flush();
  const view = authChipView(chat.auths.at(-1)!);
  assert.equal(view.text, 'claude: ANTHROPIC_API_KEY');
  assert.match(view.warning ?? '', /ANTHROPIC_API_KEY environment variable/);
});

test('an authentication_failed turn with an apiKeyHelper source names that source and does not point at /login', async () => {
  const chat = chatHarness();
  chat.query.account = () => Promise.resolve({ apiProvider: 'firstParty', apiKeySource: 'apiKeyHelper' });
  chat.query.emit(INIT('apiKeyHelper'));
  await flush();
  await flush();
  chat.query.emit(AUTH_FAILED_TURN);
  await flush();
  const notices = noticeTexts(chat.items);
  assert.deepEqual(notices, [authFailedText('apiKeyHelper')]);
  assert.match(notices[0]!, /apiKeyHelper command in settings/);
  assert.doesNotMatch(notices[0]!, /\/login/);
  const view = authChipView(chat.auths.at(-1)!);
  assert.equal(view.text, 'claude: key rejected · apiKeyHelper');
  assert.doesNotMatch(`${view.text} ${view.warning}`, /\/login/);
});

test('an authentication_failed turn before the account is read still names an ANTHROPIC_API_KEY init source', async () => {
  const chat = chatHarness();
  chat.query.account = () => new Promise(() => undefined);
  chat.query.emit(INIT('ANTHROPIC_API_KEY'));
  chat.query.emit(AUTH_FAILED_TURN);
  await flush();
  assert.deepEqual(noticeTexts(chat.items), [authFailedText('ANTHROPIC_API_KEY')]);
  assert.match(noticeTexts(chat.items)[0]!, /ANTHROPIC_API_KEY environment variable/);
});

test('a successful turn clears an earlier auth failure; the failing turn\'s own result does not', async () => {
  const chat = chatHarness();
  chat.query.emit(INIT('none'));
  await flush();
  await flush();
  chat.query.emit(AUTH_FAILED_TURN);
  chat.query.emit(RESULT(true));
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'none');
  chat.query.emit(RESULT(false));
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'account');
  assert.equal(chat.auths.at(-1)!.subscriptionType, 'max');
  assert.ok(chat.logs.some(([event]) => event === 'chat.auth_recovered'));
  chat.query.emit(AUTH_FAILED_TURN);
  await flush();
  assert.equal(chat.auths.at(-1)!.kind, 'none');
  assert.deepEqual(noticeTexts(chat.items), [NOT_SIGNED_IN_TEXT, NOT_SIGNED_IN_TEXT]);
});

test('an init source of none does not hide an apiKeyHelper the account reports: the chip stays amber', () => {
  const auth = chatAuth({ subscriptionType: 'max', tokenSource: 'claude.ai', apiProvider: 'firstParty', apiKeySource: 'apiKeyHelper' }, 'none');
  assert.equal(auth.apiKeySource, 'apiKeyHelper');
  assert.match(authChipView(auth).warning ?? '', /apiKeyHelper command in settings/);
  assert.equal(chatAuth({ apiProvider: 'firstParty', apiKeySource: 'none' }, 'ANTHROPIC_API_KEY').apiKeySource, 'ANTHROPIC_API_KEY');
  assert.equal(chatAuth({ apiProvider: 'firstParty', apiKeySource: '/login managed key' }, 'none').apiKeySource, '/login managed key');
});

const SIGNED_IN: ChatAuth = { kind: 'account', apiKeySource: 'none', subscriptionType: 'max', apiProvider: 'firstParty', tokenSource: 'claude.ai', email: 'owner@example.com' };

test('the chip button carries the plan only; the email appears inside the popover and nowhere on the button', () => {
  const html = renderToStaticMarkup(createElement(AuthChip, { auth: SIGNED_IN }));
  const button = html.slice(0, html.indexOf('</button>'));
  assert.match(button, />claude: max$/);
  assert.doesNotMatch(button, /owner@example\.com/);
  assert.doesNotMatch(button, /\bwarn\b/);
  const popover = html.slice(html.indexOf('<section'));
  assert.match(popover, /popover="auto"/);
  assert.match(popover, /owner@example\.com/);
  assert.match(html, /popoverTargetAction="hide">Close<\/button>/i, 'the popover closes from the keyboard with its own button, as the other title bar popovers do');
  assert.doesNotMatch(html, /title=/);
});

test('the chip turns amber for an ANTHROPIC_API_KEY source and names it in the popover', () => {
  const html = renderToStaticMarkup(createElement(AuthChip, { auth: { ...SIGNED_IN, kind: 'key', subscriptionType: null, apiKeySource: 'ANTHROPIC_API_KEY' } }));
  assert.match(html, /class="tb-chip auth-chip warn"/);
  assert.match(html, /ANTHROPIC_API_KEY environment variable/);
});

test('the title bar shows the sign-in of the most recent chat that reported one', () => {
  const view = (id: string, kind: SessionView['kind'], auth?: ChatAuth): SessionView => ({ id, worktreeId: 'w1', kind, label: id, state: { phase: 'waiting', estimated: false }, ...(auth ? { auth } : {}) });
  const bedrock: ChatAuth = { ...SIGNED_IN, kind: 'provider', apiProvider: 'bedrock' };
  assert.equal(latestChatAuth([]), null);
  assert.equal(latestChatAuth([view('t1', 'terminal'), view('c1', 'chat')]), null);
  assert.equal(latestChatAuth([view('c1', 'chat', SIGNED_IN), view('c2', 'chat', bedrock), view('c3', 'chat')]), bedrock);
});

test('the session manager puts a chat\'s auth on its view and tells the window to refresh', async () => {
  const chats = fakeChatStarter(7201);
  const changed: string[] = [];
  const manager = new SessionManager(
    {
      spawnPty: () => {
        throw new Error('a chat never opens a PTY');
      },
      killTree: (target) => Promise.resolve({ targets: [target], escalated: false, survivors: [] }),
      now: () => 0,
      newSessionId: () => '00000000-0000-4000-8000-0000000000d1',
      log: () => undefined,
      startChat: chats.starter,
    },
    { data: () => undefined, state: () => undefined, chatAuth: (sessionId) => changed.push(sessionId) },
  );
  const created = manager.start('chat', { worktreeId: 'w1', cwd: '/repos/scratch', claudePath: '/Users/owner/.local/bin/claude', env: buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []) });
  assert.ok(created.ok);
  chats.started[0]!.query.emit(INIT('none'));
  await flush();
  await flush();
  assert.deepEqual(changed, [created.session.id]);
  assert.equal(manager.views()[0]!.auth?.kind, 'account');
  await manager.closeAll();
});
