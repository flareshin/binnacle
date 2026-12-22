import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { showcaseTest } from './helpers/showcaseWindow.mjs';

const fixture = `
  import { createRoot } from 'react-dom/client';
  import { App } from '../../src/renderer/App.tsx';
  import '../../src/renderer/styles/app.css';
  import { SCENES } from './fixtures.ts';
  import { showcaseApi } from './showcaseApi.ts';

  const api = showcaseApi(SCENES.workspace);
  const snapshot = await api.snapshot();
  const worktreeId = snapshot.projects[0].worktrees[0].id;
  const session = { id: 'answers', worktreeId, kind: 'chat', label: 'Chat 1', state: { phase: 'working' } };
  window.answers = [];
  window.sent = [];
  let push = () => {};
  api.snapshot = async () => ({ ...snapshot, sessions: [session], lastSelection: { kind: 'worktree', worktreeId, sessionId: session.id } });
  api.onNoticeFocus = () => () => {};
  api.onChatItem = listener => { push = listener; return () => {}; };
  const queued = { kind: 'message', author: 'You', delivery: 'queued' };
  const waiting = [
    { ...queued, id: 'u1', text: 'the owner wrote this', imageCount: 2 },
    { ...queued, id: 'u2', text: 'another chat wrote this', sentBy: 'Chat 2' },
  ];
  api.chatItems = async () => [
    ...waiting,
    { kind: 'question', id: 'q1', resolution: null, questions: [{ header: 'Checks', question: 'Which checks should run before each push?', multiSelect: true, options: ['Types', 'Unit tests', 'Lint'], descriptions: ['Runs the TypeScript compiler without writing files. About ten seconds on this repository.', 'Runs every test file under tests/, which takes a few minutes, and stops the push at the first file that fails.', ''] }] },
  ];
  api.chatQueued = async (_, itemId) => {
    push('answers', { ...waiting.find(item => item.id === itemId), delivery: 'withdrawn' });
    return true;
  };
  api.chatAnswer = async (_, itemId, answers) => { window.answers.push(answers); return true; };
  api.chatSend = async (_, text) => { window.sent.push(text); return true; };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

const press = (scope, text) => "[...document.querySelectorAll('" + scope + "')].find(button => button.textContent.includes(" + JSON.stringify(text) + ")).click()";
const typeInto = (selector, value) => "(() => { const field = document.querySelector('" + selector + "'); const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set; set.call(field, " + value + "); field.dispatchEvent(new Event('input', { bubbles: true })); })()";
const box = "document.querySelector('.chat-input').value";

async function checkAnswers({ window, evaluate, waitFor }) {
  await waitFor("document.querySelectorAll('.answer-chip').length === 3");
  await evaluate(press('.answer-chip', 'Lint'));
  await evaluate(press('.answer-chip', 'Types'));
  await waitFor("document.querySelectorAll('.answer-chip[aria-pressed=true]').length === 2");
  assert.deepEqual(await evaluate('window.answers'), []);
  if (process.env.CHAT_ANSWERS_PICTURE) await evaluate('new Promise(resolve => setTimeout(resolve, 500))');
  if (process.env.CHAT_ANSWERS_PICTURE) writeFileSync(path.resolve(process.env.CHAT_ANSWERS_PICTURE), (await window.webContents.capturePage()).toPNG());
  await evaluate(press('.question-card .btn-ui', 'Send answer'));
  assert.deepEqual(await evaluate('window.answers'), [['Types, Lint']]);
  console.log('Sent both picks');

  await evaluate(typeInto('.chat-input', "'typed meanwhile'"));
  await evaluate(press('.chat-queued .link-btn', 'Withdraw'));
  await waitFor(box + " === 'the owner wrote this\\ntyped meanwhile'");
  await waitFor("document.activeElement === document.querySelector('.chat-input')");
  await waitFor("document.querySelector('.chat-composer .inline-error')?.textContent.includes('without its 2 images')");
  await evaluate(press('.chat-queued .link-btn', 'Withdraw'));
  await waitFor("document.querySelector('.chat-queued') === null");
  assert.equal(await evaluate(box), 'the owner wrote this\ntyped meanwhile');
  console.log('Withdrawn text kept');

  await evaluate(typeInto('.chat-input', "'a'.repeat(65537)"));
  await waitFor(box + '.length === 65537');
  await evaluate(press('.chat-composer-actions .btn-ui', 'Send'));
  await waitFor("document.querySelector('.chat-composer .inline-error')?.textContent.includes('at most 65,536 characters; this one has 65,537')");
  assert.equal(await evaluate(box + '.length'), 65537);
  assert.deepEqual(await evaluate('window.sent'), []);
  console.log('Named the limit');
}

await showcaseTest('A question takes several picks, Withdraw gives the text back and an over-long message names the limit', import.meta.filename, fixture, checkAnswers, /Sent both picks[\s\S]*Withdrawn text kept[\s\S]*Named the limit/);
