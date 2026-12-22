import assert from 'node:assert/strict';
import { showcaseTest } from './helpers/showcaseWindow.mjs';

const fixture = `
  import { createRoot } from 'react-dom/client';
  import { App } from '../../src/renderer/App.tsx';
  import '../../src/renderer/styles/app.css';
  import { SCENES } from './fixtures.ts';
  import { showcaseApi } from './showcaseApi.ts';

  const api = showcaseApi(SCENES.workspace);
  const shown = await api.snapshot();
  window.added = [];
  window.saving = null;
  api.snapshot = async () => ({ ...shown, sessions: [], lastSelection: { kind: 'restored', worktreeId: shown.projects[0].worktrees[1].id, sessionId: null } });
  api.onNoticeFocus = () => () => {};
  api.progressAdd = async (worktreeId, text) => { window.added.push([worktreeId, text]); return window.saving.promise; };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

const FIELD = "document.querySelector('[aria-label=\"Progress note\"]')";
const row = (name) => `document.querySelector('.sidebar .worktree-row[aria-label^="${name}"]')`;

async function check({ window, evaluate, waitFor }) {
  const showTab = (tab) => evaluate(`document.querySelector('#panel-tab-${tab}').click()`);
  const type = async (text) => {
    await waitFor(`!!${FIELD}`);
    await evaluate(`${FIELD}.focus()`);
    await window.webContents.insertText(text);
  };
  const shows = (text) => waitFor(`${FIELD}?.value === '${text}'`);
  const add = () => evaluate("document.querySelector('.gate-panel form button[type=submit]').click()");
  const select = async (name) => {
    await evaluate(`${row(name)}.click()`);
    await waitFor(`${row(name)}.getAttribute('aria-current') === 'true' && !!${FIELD}`);
  };

  await waitFor(`${row('feat-login')}?.getAttribute('aria-current') === 'true'`);
  await showTab('progress');
  await type('half a note');
  await shows('half a note');
  await showTab('gate');
  await waitFor(`!${FIELD}`);
  await showTab('progress');
  await shows('half a note');
  await select('fix-cart-total');
  await shows('');
  await type('cart note');
  await shows('cart note');
  await select('feat-login');
  await shows('half a note');
  console.log('A half-typed note stays with its worktree');

  await evaluate('window.saving = Promise.withResolvers(); true');
  await add();
  await waitFor('window.added.length === 1');
  await select('fix-cart-total');
  await evaluate('window.saving.resolve({ ok: true }); true');
  await evaluate('new Promise(resolve => setTimeout(resolve, 100))');
  await shows('cart note');
  await select('feat-login');
  await shows('');
  await select('fix-cart-total');
  await evaluate('window.saving = Promise.withResolvers(); window.saving.resolve({ ok: false, error: "not saved" }); true');
  await add();
  await waitFor("document.querySelector('.gate-panel [role=alert]')?.textContent === 'not saved'");
  await shows('cart note');
  assert.deepEqual((await evaluate('window.added')).map((call) => call[1]), ['half a note', 'cart note']);
  console.log('Only a saved note empties its own field');
}

await showcaseTest('a half-typed progress note is kept per worktree until it is saved', import.meta.filename, fixture, check, /stays with its worktree[\s\S]*Only a saved note/);
