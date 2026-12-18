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
  const project = snapshot.projects[0];
  window.calls = [];
  let archived = [];
  const tabbed = project.worktrees.find(each => each.branch === 'feat-login');
  window.capped = false;
  const current = () => ({ ...snapshot, sessionCap: window.capped ? 0 : snapshot.sessionCap, sessions: [{ id: 's-held', worktreeId: tabbed.id, kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } }], archivedWorktrees: archived, lastSelection: { kind: 'worktree', worktreeId: project.worktrees[0].id, sessionId: null } });
  let changed = () => {};
  window.reread = () => changed(current());
  api.snapshot = async () => current();
  api.onAppChanged = listener => { changed = listener; return () => {}; };
  api.onNoticeFocus = () => () => {};
  api.createWorktree = async (projectId, base, branch) => {
    window.calls.push(['createWorktree', base, branch]);
    await window.creating.promise;
    project.worktrees.push({ id: 'w-new', path: project.root + '.worktrees/' + branch, branch, head: '0000000' });
    return { ok: true, path: project.root + '.worktrees/' + branch };
  };
  api.createChat = async worktreeId => {
    window.calls.push(['createChat', worktreeId]);
    return { ok: true, session: { id: 's-new', worktreeId, kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } } };
  };
  api.chatSend = async (sessionId, text) => { window.calls.push(['chatSend', sessionId, text]); return true; };
  window.archiveHold = null;
  api.setWorktreeArchived = async (worktreeId, value) => {
    window.calls.push(['setWorktreeArchived', worktreeId, value]);
    await window.archiveHold?.promise;
    const worktree = snapshot.projects.flatMap(each => each.worktrees).find(each => each.id === worktreeId);
    archived = value ? [...archived, worktree.path] : archived.filter(each => each !== worktree.path);
    setTimeout(() => changed(current()), 0);
    return { ok: true };
  };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

const button = (scope, label) => `[...document.querySelectorAll('${scope} button')].find(node => node.textContent.trim().startsWith('${label}'))`;

async function check({ window, evaluate, waitFor }) {
  const shot = async (name) => {
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150))))');
    const image = await window.webContents.capturePage();
    if (process.env.BINNACLE_SHOT_DIR) writeFileSync(path.join(process.env.BINNACLE_SHOT_DIR, name + '.png'), image.toPNG());
  };
  await waitFor("!!document.querySelector('.sidebar .worktree-row')");
  await evaluate('window.capped = true; window.reread()');
  await evaluate("document.querySelector('[aria-label=\"New worktree in web-app\"]').click()");
  await waitFor("document.activeElement?.matches('.sheet-form textarea')");
  window.webContents.insertText('fix it');
  await waitFor("!!document.querySelector('.sheet-form [role=alert]')");
  await shot('new-worktree-refused');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return', modifiers: ['meta'] });
  await evaluate('new Promise(resolve => setTimeout(resolve, 300))');
  assert.deepEqual(await evaluate('window.calls'), []);
  assert.equal(await evaluate(`${button('.sheet-form', 'Create')}.disabled`), true);
  await evaluate(`${button('.sheet-form', 'Cancel')}.click()`);
  await waitFor("!document.querySelector('.sheet-form')");
  await evaluate('window.capped = false; window.reread()');
  console.log('Command-Return makes nothing while the message is refused');
  await evaluate("document.querySelector('[aria-label=\"New worktree in web-app\"]').click()");
  await waitFor("document.activeElement?.matches('.sheet-form textarea')");
  await waitFor("/^task-\\d{4}-\\d{4}$/.test(document.querySelector('.sheet-form input:not([type])')?.value ?? '')");
  assert.equal(await evaluate(`${button('.sheet-form', 'Create')}.disabled`), false);
  await shot('new-worktree-open');
  console.log('The sheet opens on the message with a dated branch name and Create on');

  window.webContents.insertText('로그인 리다이렉트 고치기');
  await waitFor("document.querySelector('.sheet-form textarea').value === '로그인 리다이렉트 고치기'");
  const koreanBranch = await evaluate("document.querySelector('.sheet-form input:not([type])').value");
  await evaluate('void (window.creating = Promise.withResolvers())');
  await shot('new-worktree-korean');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return', modifiers: ['meta'] });
  await waitFor("window.calls.length === 1");
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.sheet-form textarea, .sheet-form select, .sheet-form input')].map(el => el.matches(':disabled'))"), [true, true, true]);
  await evaluate('window.creating.resolve()');
  assert.equal(koreanBranch, 'rogeuin-ridairekteu-gochigi');
  await waitFor("window.calls.some(call => call[0] === 'chatSend')");
  const calls = await evaluate('window.calls');
  assert.deepEqual(calls.map(call => call[0]), ['createWorktree', 'createChat', 'chatSend']);
  assert.equal(calls[0][2], koreanBranch);
  assert.deepEqual(calls[1], ['createChat', 'w-new']);
  assert.deepEqual(calls[2], ['chatSend', 's-new', '로그인 리다이렉트 고치기']);
  console.log('Command-Return made the branch, opened a chat in it and sent the message');

  await evaluate('window.calls = []');
  await waitFor("!document.querySelector('.sheet-form')");
  await evaluate("document.querySelector('[aria-label^=\"fix-cart-total\"]').click()");
  await waitFor("document.querySelector('[aria-label^=\"fix-cart-total\"]').getAttribute('aria-current') === 'true'");
  await evaluate("document.querySelector('[aria-label=\"Mark worktree chore-deps\"]').click()");
  await waitFor("document.querySelector('.bulk-count')?.textContent === '1 marked'");
  await evaluate("document.querySelector('.sidebar [aria-label=\"Mark worktree chore-deps\"]').focus()");
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await waitFor("!document.querySelector('.bulk-bar')");
  console.log('Escape clears the marks');
  await evaluate("document.querySelector('[aria-label=\"Mark worktree fix-cart-total\"]').click()");
  await evaluate("document.querySelector('[aria-label^=\"chore-deps\"]').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))");
  await waitFor("document.querySelector('.bulk-count')?.textContent === '2 marked'");
  assert.equal(await evaluate(`${button('.bulk-bar', 'Archive')}.textContent`), 'Archive 2');
  await shot('marked-rows');
  await evaluate(`${button('.bulk-bar', 'Archive')}.click()`);
  await waitFor("document.querySelector('.bulk-note')?.textContent === 'Archived 2 worktrees.'");
  const archivedCalls = await evaluate('window.calls');
  assert.equal(archivedCalls.length, 2);
  assert.ok(archivedCalls.every(call => call[0] === 'setWorktreeArchived' && call[2] === true));
  assert.notEqual(archivedCalls[0][1], archivedCalls[1][1]);
  assert.equal(await evaluate("!!document.querySelector('.bulk-bar')"), false);
  assert.equal(await evaluate("!!document.querySelector('[aria-label^=\"fix-cart-total\"]')"), false);
  await waitFor("document.querySelector('.sidebar [aria-current=\"true\"]')?.getAttribute('aria-label').startsWith('main in web-app, project folder')");
  console.log('The selected worktree was archived and the selection moved to the project folder');
  await evaluate('new Promise(resolve => setTimeout(resolve, 300))');
  console.log('rows after archive: ' + await evaluate("[...document.querySelectorAll('.sidebar .wt-name')].map(node => node.textContent).join(' | ') + ' / ' + [...document.querySelectorAll('.archived-line span')].map(node => node.textContent).join(' ') + ' / ' + document.querySelector('.bulk-note')?.textContent"));
  await shot('archived-two');
  console.log('Two marked rows were archived together');

  await evaluate('window.calls = []');
  await evaluate("document.querySelector('[aria-label=\"Show archived worktrees of web-app\"]').click()");
  await evaluate("document.querySelector('[aria-label=\"Mark worktree feat-login\"]').click()");
  await evaluate("document.querySelector('[aria-label=\"Mark worktree fix-cart-total\"]').click()");
  await waitFor("document.querySelector('.bulk-count')?.textContent === '2 marked'");
  assert.equal(await evaluate(`${button('.bulk-bar', 'Archive')}.disabled`), true);
  assert.equal(await evaluate(`${button('.bulk-bar', 'Unarchive')}.textContent`), 'Unarchive 1');
  await shot('marked-tabbed-and-archived');
  await evaluate("document.querySelector('[aria-label=\"Mark worktree fix-cart-total\"]').click()");
  await evaluate("document.querySelector('[aria-label=\"Mark worktree nav-redesign\"]').click()");
  await waitFor(`${button('.bulk-bar', 'Archive')}?.textContent === 'Archive 1'`);
  await evaluate(`${button('.bulk-bar', 'Archive')}.click()`);
  await waitFor("document.querySelector('.bulk-note')?.textContent === 'Archived 1 worktree. Not archived: feat-login (has open tabs).'");
  assert.deepEqual((await evaluate('window.calls')).length, 1);
  await shot('archived-one-skipped-one');
  console.log('A row with an open tab is left and named');

  await evaluate("document.querySelector('[aria-label^=\"spike-search\"]').click()");
  await waitFor("document.querySelector('[aria-label^=\"spike-search\"]').getAttribute('aria-current') === 'true'");
  await evaluate("document.querySelector('[aria-label=\"Mark worktree spike-search\"]').click()");
  await evaluate('window.calls = []; window.archiveHold = Promise.withResolvers(); true');
  await evaluate(`${button('.bulk-bar', 'Archive')}.click()`);
  await waitFor("window.calls.some(call => call[0] === 'setWorktreeArchived') && document.querySelector('.bulk-bar') !== null");
  await evaluate("document.querySelector('[aria-label^=\"rogeuin-ridairekteu-gochigi\"]').click()");
  await waitFor("document.querySelector('[aria-label^=\"rogeuin-ridairekteu-gochigi\"]').getAttribute('aria-current') === 'true'");
  await evaluate('window.archiveHold.resolve(); true');
  await waitFor("document.querySelector('.bulk-note')?.textContent === 'Archived 1 worktree.'");
  await evaluate('new Promise(resolve => setTimeout(resolve, 200))');
  assert.equal(await evaluate("document.querySelector('[aria-label^=\"rogeuin-ridairekteu-gochigi\"]').getAttribute('aria-current')"), 'true');
  console.log('A row picked while the archive runs stays selected');
}

showcaseTest('a new worktree gets a branch name without typing and sends its first message; marked rows archive together', import.meta.filename, fixture, check, /makes nothing while the message is refused[\s\S]*dated branch name[\s\S]*sent the message[\s\S]*Escape clears the marks[\s\S]*selection moved to the project folder[\s\S]*archived together[\s\S]*left and named[\s\S]*picked while the archive runs stays selected/);
