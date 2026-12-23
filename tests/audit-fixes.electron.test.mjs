import assert from 'node:assert/strict';
import { showcaseTest } from './helpers/showcaseWindow.mjs';

const fixture = `
  import { createRoot } from 'react-dom/client';
  import { App } from '../../src/renderer/App.tsx';
  import '../../src/renderer/styles/app.css';
  import { SCENES } from './fixtures.ts';
  import { showcaseApi } from './showcaseApi.ts';

  const api = showcaseApi(SCENES.workspace);
  const snapshot = await api.snapshot();
  const auth = { kind: 'account', apiKeySource: 'none', subscriptionType: 'max', apiProvider: 'firstParty', tokenSource: 'claude.ai', email: 'owner@example.com' };
  window.claudeFound = true;
  window.answering = false;
  const current = () => ({
    ...snapshot,
    binaries: snapshot.binaries.map(binary => binary.name === 'claude' && !window.claudeFound ? { ...binary, path: null, searched: ['/opt/homebrew/bin/claude'] } : binary),
    sessions: snapshot.sessions.map(session => session.kind === 'chat' ? { ...session, auth } : session),
  });
  let changed = () => {};
  window.reread = () => changed();
  api.snapshot = async () => current();
  api.onAppChanged = listener => { changed = listener; return () => {}; };
  const answered = (read) => (...args) => window.answering ? read(...args) : Promise.reject(new Error('no answer'));
  api.pastChats = answered(async () => ({ kind: 'read', chats: [{ sessionId: 's-old', title: 'An older chat', lastModified: 0 }] }));
  api.openPastChat = () => Promise.reject(new Error('no answer'));
  api.progressList = answered(api.progressList);
  api.listBases = answered(api.listBases);
  api.removalPlan = answered(api.removalPlan);
  api.checkClaude = async () => {
    if (window.checkFails) throw new Error('no answer');
    if (window.claudeInstalled) { window.claudeFound = true; changed(); }
    return window.claudeInstalled === true;
  };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

const button = (scope, label) => `[...document.querySelectorAll('${scope} button')].find(node => node.textContent.trim().startsWith('${label}'))`;

async function check({ window, evaluate, waitFor }) {
  await waitFor("!!document.querySelector('.sidebar .worktree-row')");
  const removeClip = () => evaluate("getComputedStyle(document.querySelector('.project-remove')).clipPath");
  const addClip = () => evaluate("getComputedStyle(document.querySelector('.project-row [aria-label^=\"New worktree in\"]')).clipPath");
  window.webContents.sendInputEvent({ type: 'mouseMove', x: 720, y: 600 });
  await waitFor("!document.querySelector('.project-row:hover')");
  assert.equal(await removeClip(), 'inset(50%)');
  assert.equal(await addClip(), 'none');
  const row = await evaluate("(({ x, y }) => ({ x: Math.round(x) + 20, y: Math.round(y) + 12 }))(document.querySelector('.project-row').getBoundingClientRect())");
  window.webContents.sendInputEvent({ type: 'mouseMove', ...row });
  await waitFor("document.querySelector('.project-row').matches(':hover')");
  assert.equal(await removeClip(), 'none');
  window.webContents.sendInputEvent({ type: 'mouseMove', x: 720, y: 600 });
  await waitFor("!document.querySelector('.project-row:hover')");
  window.webContents.focus();
  await evaluate("document.querySelector('.project-remove').focus({ focusVisible: true })");
  assert.equal(await removeClip(), 'none');
  await evaluate('document.activeElement.blur()');
  console.log('Remove project shows on hover and keyboard focus only');

  await evaluate("document.querySelector('.auth-chip').focus(); document.activeElement.click()");
  await waitFor("document.activeElement.textContent === 'Close' && document.activeElement.closest('[popover]')?.matches(':popover-open')");
  await evaluate('document.activeElement.click()');
  await waitFor("document.activeElement.matches('.auth-chip')");
  assert.equal(await evaluate("document.querySelector('.auth-chip').getAttribute('aria-expanded')"), 'false');
  console.log('Closing the sign-in popover gives focus back to its chip');

  await evaluate("document.querySelector('[aria-label^=\"Past chats\"]').click()");
  await waitFor("document.querySelector('dialog [role=alert]')?.textContent.startsWith('Saved chats could not be read')");
  await evaluate('window.answering = true');
  await evaluate(`${button('dialog', 'Try again')}.click()`);
  await waitFor("document.querySelector('.past-chat-title')?.textContent === 'An older chat'");
  assert.equal(await evaluate("!!document.activeElement.closest('dialog')"), true);
  await evaluate("document.querySelector('.past-chat').click()");
  await waitFor("document.querySelector('dialog [role=alert]')?.textContent === 'binnacle could not open this chat. Try again.'");
  assert.equal(await evaluate("document.querySelector('.past-chat').disabled"), false);
  await evaluate(`${button('dialog', 'Close')}.click()`);
  console.log('Past chats recovers with Try again');

  await evaluate('window.answering = false');
  await evaluate("document.querySelector('[aria-label=\"New worktree in web-app\"]').click()");
  await waitFor("document.querySelector('dialog [role=alert]')?.textContent === 'binnacle could not list the branches.'");
  await evaluate('window.answering = true');
  await evaluate(`${button('dialog', 'Try again')}.click()`);
  await waitFor("!!document.querySelector('dialog select') && document.activeElement.matches('dialog textarea')");
  await evaluate(`${button('dialog', 'Cancel')}.click()`);
  console.log('New worktree recovers with Try again');

  await evaluate('window.answering = false');
  await evaluate("document.querySelector('[aria-label=\"Remove worktree feat-login\"]').click()");
  await waitFor("!!document.querySelector('dialog [role=alert]')");
  assert.equal(await evaluate("document.querySelector('dialog').textContent.includes('Reading the worktree status')"), false);
  await evaluate(`${button('dialog', 'Close')}.click()`);
  console.log('Remove worktree says it could not read the worktree');

  await evaluate("document.querySelector('#panel-tab-progress').click()");
  await waitFor("document.querySelector('.side-panel-body [role=alert]')?.textContent === 'Could not read Progress.'");
  await evaluate('window.answering = true');
  await evaluate(`${button('.side-panel-body', 'Try again')}.focus()`);
  await evaluate('document.activeElement.click()');
  await waitFor("!!document.querySelector('.side-panel-body .progress-note')");
  assert.equal(await evaluate('document.activeElement.id'), 'panel-tab-progress');
  await evaluate("document.querySelector('#panel-tab-gate').click()");
  console.log('Progress recovers with Try again');

  await evaluate("window.dispatchEvent(new CustomEvent('showcase-menu', { detail: 'open-preferences' }))");
  const fadeHeight = "getComputedStyle(document.querySelector('dialog > .sheet-actions'), '::before').height";
  await waitFor("!!document.querySelector('dialog .preference-fields')");
  await waitFor(`${fadeHeight} === '40px'`);
  const settingsButton = button('dialog', 'Choose claude');
  await evaluate(`${settingsButton}.focus()`);
  const clearOfFade = await evaluate(`document.querySelector('dialog > .sheet-actions').getBoundingClientRect().top - ${settingsButton}.getBoundingClientRect().bottom`);
  assert.ok(clearOfFade >= 40, 'a focused control stops above the fade, not ' + clearOfFade + ' px from the footer');
  await evaluate("document.querySelector('dialog').scrollTo(0, 99999)");
  await waitFor(`${fadeHeight} === '0px'`);
  await evaluate(`${button('dialog', 'Close')}.click()`);
  await waitFor("!document.querySelector('dialog')");
  console.log('Settings fades above its footer until its end is reached');

  window.setContentSize(850, 760);
  await waitFor("!!document.querySelector('.sidebar-rail .rail-queue')");
  await evaluate("document.querySelector('.sidebar-rail [aria-label=\"What the gate codes mean\"]').focus(); document.activeElement.click()");
  await waitFor("document.querySelector('.rail-legend').matches(':popover-open')");
  const legend = await evaluate("(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(document.querySelector('.rail-legend').getBoundingClientRect())");
  assert.ok(legend.left >= 0 && legend.top >= 0 && legend.right <= 850 && legend.bottom <= 760, JSON.stringify(legend));
  await evaluate("document.querySelector('.rail-legend button').click()");
  await waitFor("document.activeElement.matches('[aria-label=\"What the gate codes mean\"]')");
  assert.match(await evaluate("document.querySelector('.rail-queue').getAttribute('aria-label')"), /Needs your approval in Terminal\.app \(\d+\)/);
  await evaluate("document.querySelector('.rail-queue').click()");
  await waitFor("document.querySelector('.ov-option[aria-pressed=true]')?.textContent.startsWith('Needs you')");
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.overview section')].map(node => node.getAttribute('aria-labelledby'))"), ['ov-needs-you']);
  await evaluate(`${button('dialog', 'Close')}.click()`);
  console.log('The rail explains its codes and opens the approvals');

  await evaluate('window.claudeFound = false; window.reread()');
  await waitFor("!!document.querySelector('.setup-screen')");
  await evaluate(`${button('.setup-screen', 'Check again')}.click()`);
  await waitFor("document.querySelector('.setup-screen > [role=status]').textContent === 'claude is still not in any of these paths.'");
  await evaluate('window.checkFails = true');
  await evaluate(`${button('.setup-screen', 'Check again')}.click()`);
  await waitFor("document.querySelector('.setup-screen > [role=status]').textContent === 'binnacle could not finish the check. Press Check again.'");
  assert.equal(await evaluate(`${button('.setup-screen', 'Check again')}.getAttribute('aria-disabled')`), 'false');
  await evaluate('window.checkFails = false; window.claudeInstalled = true');
  await evaluate(`${button('.setup-screen', 'Check again')}.click()`);
  await waitFor("!document.querySelector('.setup-screen') && !!document.querySelector('.sidebar-rail')");
  console.log('Check again leaves the setup screen once claude is there');
}

await showcaseTest(
  'the row actions, popovers, failed reads, rail and setup screen answer the pointer and the keyboard',
  import.meta.filename,
  fixture,
  check,
  /Remove project shows on hover[\s\S]*focus back to its chip[\s\S]*Past chats recovers[\s\S]*New worktree recovers[\s\S]*Remove worktree says[\s\S]*Progress recovers[\s\S]*until its end is reached[\s\S]*opens the approvals[\s\S]*leaves the setup screen/,
);
