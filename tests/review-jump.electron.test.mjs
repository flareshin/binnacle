import assert from 'node:assert/strict';
import { showcaseTest } from './helpers/showcaseWindow.mjs';

const fixture = `
  import { createRoot } from 'react-dom/client';
  import { App } from '../../src/renderer/App.tsx';
  import '../../src/renderer/styles/app.css';
  import { draftReview } from '../../src/renderer/state/taskFlow.ts';
  import { DIFF_SUMMARY, SCENES, fileDiff } from './fixtures.ts';
  import { showcaseApi } from './showcaseApi.ts';

  const api = showcaseApi(SCENES.workspace);
  const snapshot = await api.snapshot();
  const worktreeId = snapshot.projects[0].worktrees[0].id;
  const session = { id: 'review', worktreeId, kind: 'codex', label: 'Codex', state: { phase: 'waiting', estimated: false } };
  const login = DIFF_SUMMARY.files[0];
  const text = await draftReview([login], async file => fileDiff(file.path));
  api.snapshot = async () => ({ ...snapshot, sessions: [session], lastSelection: { kind: 'worktree', worktreeId, sessionId: session.id } });
  api.onNoticeFocus = () => () => {};
  api.chatItems = async () => [
    { id: 'question', kind: 'message', author: 'You', text },
    { id: 'reply', kind: 'message', author: 'Codex', text: 'Check ' + login.path + ':14' },
  ];
  api.diffFile = async (_, path, change, full) => {
    const file = fileDiff(path);
    if (window.pending && full && path === login.path) {
      window.reading = true;
      await window.pending.promise;
      return file;
    }
    if (!window.stale || path !== login.path) return file;
    return { ...file, lines: file.lines.map(line => line.replace('rateLimit.check', 'unrelated')) };
  };
  api.diffSummary = async () => window.loginChanged ? DIFF_SUMMARY : { ...DIFF_SUMMARY, files: DIFF_SUMMARY.files.slice(1) };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

async function checkJump({ evaluate, waitFor }) {
  await waitFor("!!document.querySelector('.diff-file-row') && !!document.querySelector('.chat-message')");
  assert.equal(await evaluate("document.querySelector('.work-actions').innerText.includes('Review 3 files')"), true);
  await evaluate("window.loginChanged = true; [...document.querySelectorAll('.work-actions button')].find(button => button.textContent === 'Compare reviews…').click()");
  const link = '.task-sheet .task-buttons button';
  await waitFor("document.querySelector('" + link + "')?.textContent.includes('src/auth/login.ts:14')");
  await evaluate("document.querySelector('" + link + "').click()");
  await waitFor("document.activeElement.dataset.new === '14' && document.activeElement.closest('.diff-lines').dataset.path === 'src/auth/login.ts'");
  console.log('Focused login.ts:14');
  await evaluate("window.stale = true; [...document.querySelectorAll('.work-actions button')].find(button => button.textContent === 'Compare reviews…').click()");
  await waitFor("!!document.querySelector('" + link + "')");
  await evaluate("document.querySelector('" + link + "').click()");
  await waitFor("document.querySelector('.diff-lines')?.textContent.includes('unrelated')");
  await waitFor("document.body.innerText.includes('Review is out of date')");
  assert.equal(await evaluate("document.body.innerText.includes('Review is out of date')"), true);
  assert.notEqual(await evaluate("document.activeElement.dataset.new"), '14');
  await evaluate("window.pending = Promise.withResolvers(); document.querySelector('.chat-message .task-buttons button').click()");
  await waitFor("window.reading === true");
  await evaluate("[...document.querySelectorAll('.diff-control')].find(b => b.textContent === 'All files').click()");
  await waitFor("document.querySelector('.diff-section .diff-lines')?.textContent.includes('unrelated')");
  await evaluate("window.pending.resolve(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 120))))");
  assert.notEqual(await evaluate("document.activeElement.dataset.new"), '14', 'a delayed jump cannot focus the independent All files preview');
}

await showcaseTest('Review links focus only the verified patch and cancel on switching to All files', import.meta.filename, fixture, checkJump, /Focused login\.ts:14/);
