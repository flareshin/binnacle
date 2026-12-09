import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { worktreeNotListedError, firstMessageRefusal, startFirstChat, taskBranchName } from '../src/renderer/state/newTask.ts';
import { isBranchName } from '../src/shared/refName.ts';
import type { SessionView } from '../src/shared/ipc.ts';
import { importTsx } from './helpers/renderTsx.ts';

test('a branch name is suggested from the first words of the message, and is always a name the sheet accepts or nothing', () => {
  assert.equal(taskBranchName('Fix the login redirect after session expiry'), 'fix-the-login-redirect-after-session');
  assert.equal(taskBranchName('  Add   rate-limiting (v2)!  '), 'add-rate-limiting-v2');
  assert.equal(taskBranchName('로그인 리다이렉트 고치기'), '');
  assert.equal(taskBranchName('로그인 fix 404'), 'fix-404');
  assert.equal(taskBranchName(''), '');
  assert.equal(taskBranchName('x'.repeat(300)).length, 40);
  for (const text of ['Fix the login redirect', '.. / ~ ^ : ? * [ \\', '-leading dash', 'ends with.lock', 'a..b @{ c', 'HEAD']) {
    const name = taskBranchName(text);
    assert.ok(name === '' || isBranchName(name), `${text} -> ${name}`);
  }
});

test('a first message is refused before any worktree is made when a chat could not start: the session cap or an unconfirmed setting; without a message nothing is refused', () => {
  const nothingPending = { pluginDirs: null, credentialHelper: null };
  assert.equal(firstMessageRefusal('do it', 2, 8, nothingPending), null);
  assert.equal(firstMessageRefusal('   ', 8, 8, nothingPending), null);
  assert.match(firstMessageRefusal('do it', 8, 8, nothingPending) ?? '', /8/);
  assert.equal(
    firstMessageRefusal('do it', 0, 8, { pluginDirs: { file: '/s.json', value: '/p' }, credentialHelper: null }),
    'A new Agent Terminal or Chat is refused until you confirm CLAUDE_CODE_PLUGIN_DIRS.',
  );
});

const chat = (phase: string): SessionView => ({ id: 's1', worktreeId: 'w2', kind: 'chat', label: 'Chat 1', state: { phase } as never });

test('the first message opens a chat in the new worktree and is sent; when the chat is refused or the send is not taken the message is kept as a draft, and a chat that cannot open says why', async () => {
  const calls: string[] = [];
  const api = (created: unknown, sent: boolean) => ({
    createChat: async (worktreeId: string) => (calls.push(`createChat ${worktreeId}`), created),
    chatSend: async (sessionId: string, text: string, images: unknown[]) => (calls.push(`chatSend ${sessionId} ${text} ${images.length}`), sent),
  });
  assert.deepEqual(await startFirstChat(api({ ok: true, session: chat('starting') }, true) as never, 'w2', ' fix it '), { session: chat('starting'), draft: null, error: null });
  assert.deepEqual(calls, ['createChat w2', 'chatSend s1 fix it 0']);

  assert.deepEqual(await startFirstChat(api({ ok: true, session: chat('starting') }, false) as never, 'w2', 'fix it'), { session: chat('starting'), draft: 'fix it', error: null });
  calls.length = 0;
  assert.deepEqual(await startFirstChat(api({ ok: true, session: chat('refused') }, true) as never, 'w2', 'fix it'), { session: chat('refused'), draft: 'fix it', error: null });
  assert.deepEqual(calls, ['createChat w2']);
  assert.deepEqual(await startFirstChat(api({ ok: false, error: 'Session cap reached' }, true) as never, 'w2', 'fix it'), { session: null, draft: null, error: 'Chat not opened: Session cap reached. Your message was: fix it' });
});

test('a worktree that is not listed after it was made says so and quotes the message', () => {
  assert.equal(worktreeNotListedError(' fix it '), 'The new worktree is not listed yet, so no chat was opened. Your message was: fix it');
});

test('the first message field is optional, says what it does, and shows a refusal as an alert', async () => {
  const { FirstMessageField } = await importTsx<{ FirstMessageField: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');
  const field = (refusal: string | null) => renderToStaticMarkup(createElement(FirstMessageField, { value: 'fix it', refusal, onChange: () => {} }));
  assert.match(field(null), /<label class="field"><span>First message for claude \(optional\)<\/span><textarea rows="3" maxLength="65536">fix it<\/textarea>/);
  assert.match(field(null), /Opens a chat in the new worktree and sends this\. Leave empty for a worktree only\./);
  assert.doesNotMatch(field(null), /role="alert"/);
  assert.match(field('Session cap reached'), /<p class="inline-error" role="alert">Session cap reached<\/p>/);
});
