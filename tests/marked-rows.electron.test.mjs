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
  const projectOf = (name, branches) => ({ id: name, name, root: '/r/' + name, problem: null, worktrees: ['main', ...branches].map((branch, index) => ({ id: name + '-' + branch, path: index === 0 ? '/r/' + name : '/r/' + name + '-' + branch, branch, head: 'abc1234' })) });
  const projects = [projectOf('aaa', ['ax', 'ay', 'az']), projectOf('bbb', ['hidden1', 'hidden2']), projectOf('ccc', ['cx', 'cy'])];
  let archived = [];
  let changed = () => {};
  window.calls = [];
  window.refused = [];
  window.archiveHold = null;
  const current = () => ({ ...shown, projects, sessions: [], collapsedProjects: ['/r/bbb'], archivedWorktrees: archived, lastSelection: { kind: 'restored', worktreeId: 'aaa-main', sessionId: null } });
  api.snapshot = async () => current();
  api.onAppChanged = listener => { changed = listener; return () => {}; };
  api.onNoticeFocus = () => () => {};
  api.setWorktreeArchived = async (worktreeId, value) => {
    window.calls.push([worktreeId, value]);
    await window.archiveHold?.promise;
    if (window.refused.includes(worktreeId)) return { ok: false, error: 'boom' };
    const worktree = projects.flatMap(project => project.worktrees).find(each => each.id === worktreeId);
    archived = value ? [...archived, worktree.path] : archived.filter(each => each !== worktree.path);
    setTimeout(() => changed(current()), 0);
    return { ok: true };
  };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

const row = (name) => `document.querySelector('.sidebar .worktree-row[aria-label^="${name}"]')`;
const barButton = (label) => `[...document.querySelectorAll('.bulk-bar button')].find(node => node.textContent.trim().startsWith('${label}'))`;
const FOCUS = "document.activeElement === document.body ? 'body' : document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent";
const RANGE_TRIES = 12;

async function check({ window, evaluate, waitFor }) {
  const click = async (target, ...modifiers) => {
    const [x, y] = await evaluate(`(() => { const box = ${target}.getBoundingClientRect(); return [Math.round(box.left + 30), Math.round(box.top + box.height / 2)]; })()`);
    for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, modifiers });
  };
  const mark = async (name, modifier, count) => {
    await click(row(name), modifier);
    await waitFor(`document.querySelector('.bulk-count')?.textContent === '${count} marked'`);
  };
  const press = async (label) => {
    await waitFor(`${barButton(label)}?.disabled === false`);
    await evaluate(`${barButton(label)}.focus()`);
    for (const type of ['keyDown', 'char', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode: 'Return' });
    await waitFor("!document.querySelector('.bulk-bar')");
    await evaluate('new Promise(resolve => setTimeout(resolve, 100))');
  };
  const markedRows = () => evaluate("[...document.querySelectorAll('.sidebar .wt-mark')].filter(box => box.checked).map(box => box.getAttribute('aria-label').replace('Mark worktree ', ''))");
  const settle = () => evaluate('new Promise(resolve => setTimeout(resolve, 60))');

  await waitFor(`!!${row('cy')} && !document.querySelector('[aria-label^="hidden1"]')`);
  for (let attempt = 0; attempt < RANGE_TRIES; attempt += 1) {
    await mark('ax', 'meta', 1);
    await click(row('az'), 'shift');
    await settle();
    assert.deepEqual(await markedRows(), ['ax', 'ay', 'az'], 'attempt ' + attempt);
    await evaluate(`${barButton('Clear')}.click()`);
    await waitFor("!document.querySelector('.bulk-bar')");
  }
  console.log('Shift-click marks every row between');

  await mark('az', 'meta', 1);
  await click(row('cx'), 'shift');
  await settle();
  assert.equal(await evaluate("document.querySelector('.bulk-count').textContent"), '2 marked');
  await press('Clear');
  assert.match(await evaluate(FOCUS), /^cx,/);
  console.log('Clear keeps focus on the last marked row');

  await mark('az', 'meta', 1);
  await mark('cx', 'shift', 2);
  await press('Archive');
  assert.deepEqual(await evaluate('window.calls'), [['aaa-az', true], ['ccc-cx', true]]);
  await waitFor(`${FOCUS} === 'Show archived worktrees of ccc'`);
  assert.equal(await evaluate("document.querySelector('.bulk-note').textContent"), 'Archived 2 worktrees.');
  console.log('A range over a collapsed project archives only the rows on screen and focus moves on');

  await click(row('ay'));
  await waitFor("!document.querySelector('.bulk-note')");
  await mark('ay', 'meta', 1);
  await press('Archive');
  await waitFor("document.querySelector('.sidebar [aria-current=true]')?.getAttribute('aria-label').startsWith('main in aaa')");
  await settle();
  assert.equal(await evaluate("document.querySelector('.bulk-note')?.textContent"), 'Archived 1 worktree.', 'the move of the selection to the project folder keeps the line');
  await evaluate("document.querySelector('[aria-label=\"Show archived worktrees of aaa\"]').click()");
  await waitFor("!!document.querySelector('[aria-label=\"Unarchive worktree ay\"]')");
  await evaluate("document.querySelector('[aria-label=\"Unarchive worktree ay\"]').click()");
  await waitFor("!document.querySelector('.bulk-note')");
  console.log('The result line goes with the next selection or row action');

  await evaluate("window.refused = ['ccc-cy']");
  await waitFor(`!!${row('ay')} && !document.querySelector('[aria-label="Unarchive worktree ay"]')`);
  await mark('ay', 'meta', 1);
  await mark('cy', 'meta', 2);
  await press('Archive');
  await waitFor(`${FOCUS} === 'Hide archived worktrees of aaa'`);
  assert.equal(await evaluate("document.querySelector('.bulk-note').textContent"), 'Archived 1 worktree. Not archived: cy (boom).');
  await mark('cy', 'meta', 1);
  await press('Archive');
  assert.match(await evaluate(FOCUS), /^cy,/);
  console.log('Focus follows the last one that changed');

  await evaluate('window.refused = []; window.archiveHold = Promise.withResolvers(); window.calls = []; true');
  await mark('cy', 'meta', 1);
  await waitFor(`${barButton('Archive')}?.disabled === false`);
  await evaluate(`${barButton('Archive')}.click()`);
  await waitFor('window.calls.length === 1');
  await click(row('ax'));
  await waitFor(`document.activeElement === ${row('ax')}`);
  await evaluate('window.archiveHold.resolve(); true');
  await waitFor("document.querySelector('.bulk-note')?.textContent === 'Archived 1 worktree.'");
  await settle();
  assert.match(await evaluate(FOCUS), /^ax,/);
  console.log('A row picked while the archive runs keeps focus');
}

await showcaseTest(
  'marking a range takes the rows between and no hidden one, and focus and the result line follow the bulk action',
  import.meta.filename,
  fixture,
  check,
  /every row between[\s\S]*last marked row[\s\S]*only the rows on screen[\s\S]*next selection or row action[\s\S]*last one that changed[\s\S]*archive runs keeps focus/,
);
