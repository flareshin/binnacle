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
  const shown = await api.snapshot();
  const branches = ['feature/checkout-discount-codes', 'feature/checkout-discount-rounding', 'fix/login-redirect', 'chore/old-experiment'];
  const project = { id: 'web', name: 'web-app', root: '/r/web', problem: null, worktrees: [{ id: 'main', path: '/r/web', branch: 'main', head: 'abc1234' }, ...branches.map(branch => ({ id: branch, path: '/r/' + branch, branch, head: 'abc1234' }))] };
  const session = { id: 's', worktreeId: branches[0], kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false } };
  api.snapshot = async () => ({
    ...shown, projects: [project], sessions: [session], collapsedProjects: [], archivedWorktrees: ['/r/chore/old-experiment'],
    binaries: window.name === 'no-claude' ? [{ name: 'claude', path: null, searched: ['/usr/local/bin/claude'] }] : shown.binaries,
    lastSelection: { kind: 'restored', worktreeId: 'main', sessionId: null },
  });
  api.onNoticeFocus = () => () => {};
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

const line = (name) => `[...document.querySelectorAll('.sidebar .worktree-line')].find(node => node.textContent.includes('${name}'))`;
const CODES = line('discount-codes');
const ROUNDING = line('discount-rounding');
const REDIRECT = line('login-redirect');

async function check({ window, evaluate, waitFor, load }) {
  const shot = async (name) => {
    if (!process.env.BINNACLE_SHOT_DIR) return;
    await evaluate('new Promise(resolve => setTimeout(resolve, 250))');
    const image = await window.webContents.capturePage({ x: 0, y: 0, width: 320, height: 420 });
    writeFileSync(path.join(process.env.BINNACLE_SHOT_DIR, name + '.png'), image.toPNG());
  };
  const point = async (target) => evaluate(`(() => { const box = ${target}.getBoundingClientRect(); return [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)]; })()`);
  const hover = async (target) => {
    const [x, y] = await point(target);
    window.webContents.sendInputEvent({ type: 'mouseMove', x, y });
    await waitFor(`${target}.matches(':hover')`);
    await evaluate('new Promise(resolve => setTimeout(resolve, 200))');
  };
  const reached = (scope, label) => evaluate(`(() => { const node = ${scope}.querySelector('${label}'); const box = node.getBoundingClientRect(); return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === node; })()`);
  const heights = () => evaluate("[...document.querySelectorAll('.sidebar .worktree-line')].map(node => node.offsetHeight)");
  const whole = (target) => evaluate(`(() => { const name = ${target}.querySelector('.wt-name'); return name.scrollHeight <= name.clientHeight; })()`);

  await waitFor(`!!${REDIRECT}`);
  await shot('idle');
  assert.deepEqual([await whole(CODES), await whole(ROUNDING)], [true, true], 'sibling branches show their whole names');
  assert.equal(await evaluate(`${REDIRECT}.querySelector('.wt-name').getClientRects()[0].height < 22`), true, 'a short name takes one line');
  console.log('Idle rows show whole names');

  const idle = await heights();
  await hover(ROUNDING);
  assert.deepEqual(await heights(), idle, 'hovering a row moves nothing');
  for (const control of ['.wt-mark', '[aria-label^="Archive"]', '[aria-label^="Remove"]']) assert.equal(await reached(ROUNDING, control), true, control);
  await shot('hover');
  await hover(CODES);
  await shot('hover-with-mark');
  for (const mark of ['.act-mark', '.wt-mark', '[aria-label^="Remove"]']) assert.equal(await reached(CODES, mark), true, mark);
  assert.equal(await reached(ROUNDING, '[aria-label^="Remove"]'), false, 'a row that is not hovered has no button to press by mistake');
  console.log('Hovering draws the controls without moving a row or covering its marks');

  window.webContents.sendInputEvent({ type: 'mouseMove', x: 900, y: 500 });
  window.webContents.focus();
  await evaluate(`${ROUNDING}.querySelector('[aria-label^="Archive"]').focus({ focusVisible: true })`);
  await evaluate('new Promise(resolve => setTimeout(resolve, 100))');
  assert.deepEqual(await heights(), idle);
  assert.equal(await reached(ROUNDING, '[aria-label^="Archive"]'), true);
  await shot('focus');
  await evaluate(`${ROUNDING}.querySelector('.worktree-row').focus({ focusVisible: true })`);
  await evaluate('new Promise(resolve => setTimeout(resolve, 100))');
  const ringLeftVisible = await evaluate(`(() => {
    const row = ${ROUNDING}.querySelector('.worktree-row');
    const outer = row.getBoundingClientRect();
    const cover = ${ROUNDING}.querySelector('.wt-controls').getBoundingClientRect();
    const style = getComputedStyle(row);
    const inside = Math.max(0, -parseFloat(style.outlineOffset));
    return { drawn: style.outlineStyle, inside, top: cover.top - outer.top, right: outer.right - cover.right, bottom: outer.bottom - cover.bottom };
  })()`);
  assert.equal(ringLeftVisible.drawn, 'solid', JSON.stringify(ringLeftVisible));
  for (const side of ['top', 'right', 'bottom']) assert.ok(ringLeftVisible[side] >= ringLeftVisible.inside, side + ' ' + JSON.stringify(ringLeftVisible));
  console.log('Keyboard focus reaches the controls');

  await evaluate(`${ROUNDING}.querySelector('.worktree-row').click()`);
  await waitFor(`!!${ROUNDING}.closest('.selected')`);
  await evaluate('document.activeElement.blur()');
  assert.equal(await whole(ROUNDING), true, 'the selected row shows its whole name');
  assert.equal(await reached(ROUNDING, '[aria-label^="Remove"]'), false, 'its hidden buttons do not cover the name');
  const selected = await heights();
  assert.deepEqual(selected, idle, 'selecting a row moves nothing');
  await shot('selected');
  await hover(ROUNDING);
  assert.deepEqual(await heights(), selected);
  assert.equal(await reached(ROUNDING, '[aria-label^="Remove"]'), true);
  await shot('selected-hover');
  await evaluate(`${REDIRECT}.querySelector('.wt-mark').click()`);
  await evaluate("document.querySelector('.archived-line button').click()");
  await waitFor(`!!${line('old-experiment')}`);
  window.webContents.sendInputEvent({ type: 'mouseMove', x: 900, y: 500 });
  await evaluate('document.activeElement.blur(); new Promise(resolve => setTimeout(resolve, 200))');
  assert.equal(await reached(CODES, '.wt-mark'), true, 'every row shows its checkbox while one is marked');
  const marking = await heights();
  await shot('marking');
  await hover(CODES);
  assert.deepEqual(await heights(), marking);
  console.log('Selected and marked rows stay still under the pointer');

  await evaluate("window.name = 'no-claude'");
  await load();
  await waitFor("!!document.querySelector('.setup-screen')");
  const quit = await evaluate("[...document.querySelectorAll('.setup-screen button')].find(node => node.textContent.trim() === 'Quit binnacle').offsetWidth");
  assert.ok(quit < 200, 'Quit binnacle is ' + quit + ' px wide');
  console.log('Quit is a normal button');
}

await showcaseTest(
  'a sidebar row gives its width to the branch name and draws its controls without moving',
  import.meta.filename,
  fixture,
  check,
  /show whole names[\s\S]*covering its marks[\s\S]*reaches the controls[\s\S]*under the pointer[\s\S]*Quit is a normal button/,
);
