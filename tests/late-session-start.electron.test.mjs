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
  const worktree = branch => ({ id: branch, path: branch === 'main' ? '/r/aaa' : '/r/aaa-' + branch, branch, head: 'abc1234' });
  const project = { id: 'aaa', name: 'aaa', root: '/r/aaa', problem: null, worktrees: ['main', 'ax', 'ay'].map(worktree) };
  const waiting = { phase: 'waiting', estimated: false };
  const chat = (id, worktreeId, label, extra) => ({ id, worktreeId, kind: 'chat', label, state: waiting, ...extra });
  const sessions = [chat('y1', 'ay', 'Ay one'), chat('y2', 'ay', 'Ay two'), chat('m1', 'main', 'Main one'), chat('m2', 'main', 'Main old', { state: { phase: 'ended', exitCode: 0 }, resumable: true })];
  window.starting = null;
  window.hold = () => { window.starting = Promise.withResolvers(); };
  api.snapshot = async () => ({ ...shown, projects: [project], sessions, collapsedProjects: [], archivedWorktrees: [], sessionCap: 20, lastSelection: { kind: 'restored', worktreeId: 'ay', sessionId: 'y1' } });
  api.onNoticeFocus = () => () => {};
  api.chatItems = async () => [];
  api.createChat = async worktreeId => {
    const error = await window.starting?.promise;
    if (error) return { ok: false, error };
    const session = chat('new-' + sessions.length, worktreeId, 'New ' + worktreeId);
    sessions.push(session);
    return { ok: true, session };
  };
  api.resumeSession = async sessionId => {
    await window.starting?.promise;
    const session = { ...sessions.find(each => each.id === sessionId), state: waiting };
    return { ok: true, session };
  };
  api.createWorktree = async (projectId, base, branch) => {
    project.worktrees.push(worktree(branch));
    return { ok: true, path: '/r/aaa-' + branch };
  };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

const row = (name) => `document.querySelector('.sidebar .worktree-row[aria-label^="${name}"]')`;
const button = (scope, label) => `[...document.querySelectorAll('${scope} button')].find(node => node.textContent.trim().startsWith('${label}'))`;
const TAB = "(document.querySelector('.session-tab [aria-selected=true]')?.textContent ?? '')";
const ERROR = "(document.querySelector('.session-error')?.textContent ?? '')";

async function check({ window, evaluate, waitFor }) {
  const select = async (name) => {
    await evaluate(`${row(name)}.click()`);
    await waitFor(`${row(name)}.getAttribute('aria-current') === 'true'`);
  };
  const command = (name) => evaluate(`window.dispatchEvent(new CustomEvent('showcase-menu', { detail: '${name}' }))`);
  const settle = () => evaluate('new Promise(resolve => setTimeout(resolve, 200))');
  const release = async (error = '') => {
    await evaluate(`window.starting.resolve('${error}'); true`);
    await settle();
  };

  await waitFor(`${TAB}.includes('Ay one')`);
  await evaluate(`${button('.session-tab', 'Ay two')} === undefined ? document.querySelectorAll('.session-tab [role=tab]')[1].click() : ${button('.session-tab', 'Ay two')}.click()`);
  await waitFor(`${TAB}.includes('Ay two')`);

  await select('ax');
  await evaluate('window.hold()');
  await command('new-chat');
  await settle();
  await select('ay');
  await release();
  assert.match(await evaluate(TAB), /Ay two/, 'the tab in use stays');
  await select('ax');
  await waitFor(`${TAB}.includes('New ax')`);
  await select('ay');
  await waitFor(`${TAB}.includes('Ay two')`);
  await evaluate('window.hold()');
  await command('new-chat');
  await settle();
  await select('ax');
  await release();
  await select('ay');
  await waitFor(`${TAB}.includes('New ay')`);
  await evaluate("[...document.querySelectorAll('.session-tab [role=tab]')].find(node => node.textContent.includes('Ay two')).click()");
  await waitFor(`${TAB}.includes('Ay two')`);
  console.log('A late chat waits in its own worktree');

  await evaluate('window.starting = null; true');
  await select('ax');
  await command('new-chat');
  await waitFor("document.querySelectorAll('.session-tab').length === 2 && document.activeElement.matches('.chat-pane:not([hidden]) .chat-input')");
  await select('ay');
  console.log('A chat that opens at once takes focus');

  await select('main');
  await evaluate("[...document.querySelectorAll('.session-tab [role=tab]')].find(node => node.textContent.includes('Main old')).click()");
  await waitFor(`${button('.chat-pane:not([hidden])', 'Resume chat')} !== undefined`);
  await evaluate('window.hold()');
  await evaluate(`${button('.chat-pane:not([hidden])', 'Resume chat')}.click()`);
  await select('ay');
  await release();
  assert.match(await evaluate(TAB), /Ay two/);
  await select('main');
  await waitFor(`${TAB}.includes('Main old')`);
  console.log('A late resume leaves the tab in use');

  const createWithLateChat = async (message, branch) => {
    await evaluate("document.querySelector('[aria-label=\"New worktree in aaa\"]').click()");
    await waitFor("document.activeElement?.matches('.sheet-form textarea')");
    await window.webContents.insertText(message);
    await waitFor(`${button('.sheet-form', 'Create')}.disabled === false`);
    await evaluate('window.hold()');
    await evaluate(`${button('.sheet-form', 'Create')}.click()`);
    await waitFor(`${row(branch)}?.getAttribute('aria-current') === 'true'`);
    await settle();
    await select('ay');
  };
  await createWithLateChat('add a cart', 'add-a-cart');
  await release();
  assert.match(await evaluate(TAB), /Ay two/, 'the tab in use stays when the first chat of a new worktree opens');
  await select('add-a-cart');
  await waitFor(`${TAB}.includes('New add-a-cart')`);
  await select('ay');
  console.log('A late first chat waits in the new worktree');

  await createWithLateChat('fix the login', 'fix-the-login');
  await release('claude not found');
  assert.equal(await evaluate(ERROR), '', 'another worktree does not show the error');
  assert.match(await evaluate(TAB), /Ay two/);
  await evaluate('window.starting = Promise.withResolvers(); window.starting.resolve("no room"); true');
  await command('new-chat');
  await waitFor(`${ERROR}.includes('no room')`);
  await select('fix-the-login');
  await waitFor(`${ERROR}.includes('Chat not opened: claude not found. Your message was: fix the login')`);
  await select('ay');
  await settle();
  assert.equal(await evaluate(ERROR), '');
  await select('fix-the-login');
  await settle();
  assert.equal(await evaluate(ERROR), '', 'an error goes once its worktree is left');
  console.log('A late failure shows in the worktree it belongs to');
}

await showcaseTest(
  'a session that finishes starting after the owner moved on changes only its own worktree',
  import.meta.filename,
  fixture,
  check,
  /waits in its own worktree[\s\S]*takes focus[\s\S]*leaves the tab in use[\s\S]*waits in the new worktree[\s\S]*the worktree it belongs to/,
);
