import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BinnacleApi } from '../src/shared/ipc.ts';
import { readPastChats } from '../src/renderer/state/pastChats.ts';
import { importTsx } from './helpers/renderTsx.ts';

type Component = FunctionComponent<Record<string, unknown>>;
const { PastChatsList } = await importTsx<{ PastChatsList: Component }>('src/renderer/components/PastChatsSheet.tsx');
const { BasesNotListed, readBases, readRemovalPlan, RemovalPlanText } = await importTsx<{
  BasesNotListed: Component;
  RemovalPlanText: Component;
  readBases: (api: Pick<BinnacleApi, 'listBases'>, projectId: string) => ReturnType<BinnacleApi['listBases']>;
  readRemovalPlan: (api: Pick<BinnacleApi, 'removalPlan'>, worktreeId: string) => ReturnType<BinnacleApi['removalPlan']>;
}>('src/renderer/components/Sheets.tsx');

const unanswered = () => Promise.reject(new Error('main is gone'));
const ignore = () => {};

test('Past chats says it could not read the saved chats, in an alert with Try again, when main does not answer', async () => {
  const list = await readPastChats({ pastChats: unanswered }, 'w1');
  const html = renderToStaticMarkup(createElement(PastChatsList, { list, now: 0, opening: null, onOpen: ignore, onReadAgain: ignore }));
  assert.match(html, /^<p class="inline-error" role="alert">Saved chats could not be read: binnacle did not answer<\/p><button type="button" class="btn-ui read-again">Try again<\/button>$/);
});

test('Remove worktree shows an alert instead of reading forever when main does not answer', async () => {
  const worktree = { id: 'w1', path: '/repo-live', branch: 'live' };
  const plan = await readRemovalPlan({ removalPlan: unanswered }, 'w1');
  assert.equal(plan.ok, false);
  const html = renderToStaticMarkup(createElement(RemovalPlanText, { worktree, plan, error: null }));
  assert.match(html, /<p class="inline-error" role="alert">[^<]+<\/p>/);
  assert.doesNotMatch(html, /Reading the worktree status/);
});

test('New worktree shows an alert with Try again when the branches cannot be listed, and none while they are fetched', async () => {
  const bases = await readBases({ listBases: unanswered }, 'p1');
  assert.deepEqual(bases, { ok: false, error: 'binnacle could not list the branches.' });
  const html = renderToStaticMarkup(createElement(BasesNotListed, { error: 'binnacle could not list the branches.', onListAgain: ignore }));
  assert.match(html, /<span class="inline-error" role="alert">binnacle could not list the branches\.<\/span><button type="button" class="btn-ui read-again">Try again<\/button>/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(BasesNotListed, { error: null, onListAgain: ignore })), /role="alert"|Try again/);
});
