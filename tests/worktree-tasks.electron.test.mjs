import assert from 'node:assert/strict';
import { showcaseTest } from './helpers/showcaseWindow.mjs';

const fixture = `
  import { createRoot } from 'react-dom/client';
  import { App } from '../../src/renderer/App.tsx';
  import '../../src/renderer/styles/app.css';
  import { DIFF_SUMMARY, SCENES } from './fixtures.ts';
  import { showcaseApi } from './showcaseApi.ts';

  const api = showcaseApi(SCENES.workspace);
  const snapshot = await api.snapshot();
  const [first, second] = snapshot.projects[0].worktrees.filter(worktree => !worktree.folderGone);
  const session = (kind, phase) => ({ id: kind + phase.phase, worktreeId: first.id, kind, label: 'Draft chat', state: phase });
  const hidden = String.fromCodePoint(0x202e);
  const listed = window.name === 'held' ? Promise.withResolvers() : null;
  const answer = async value => { await listed?.promise; return value; };
  window.showList = () => listed.resolve();
  window.savedNote = Promise.withResolvers();
  window.codexResult = { ok: false, error: 'codex not found' };
  api.snapshot = async () => ({ ...snapshot, sessions: [], lastSelection: { kind: 'worktree', worktreeId: first.id, sessionId: null } });
  api.onNoticeFocus = listener => {
    window.showOtherWorktree = () => listener({ kind: 'gate', worktreeId: second.id });
    return () => {};
  };
  api.onAppChanged = listener => {
    window.moveHead = () => {
      first.head = 'moved';
      listener(structuredClone({ ...snapshot, sessions: [] }));
    };
    return () => {};
  };
  api.diffSummary = () => answer(DIFF_SUMMARY);
  api.progressList = () => answer({ kind: 'read', notes: listed ? [{ at: '2026-12-16T09:00:00.000Z', who: 'Chat' + hidden, text: 'Seats clamped' }] : [], file: '' });
  api.progressAdd = () => window.savedNote.promise;
  api.createCodexChat = async () => window.codexResult;
  window.refusedStart = { ok: true, session: session('codex', { phase: 'refused', refusal: { kind: 'settings', finding: { kind: 'forbidden_env', file: '/Users/dev/.claude/settings.json', variable: 'NODE_OPTIONS' } } }) };
  api.createChat = async () => ({ ok: true, session: session('chat', { phase: 'waiting', estimated: false }) });
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

const button = (scope, label) => `[...document.querySelectorAll('${scope} button')].find(node => node.textContent.trim().startsWith('${label}'))`;

async function checkTasks({ window, evaluate, waitFor, load }) {
  const press = async (scope, label) => {
    await waitFor(`${button(scope, label)}?.disabled === false`);
    await evaluate(`${button(scope, label)}.click()`);
  };
  const ticked = () => evaluate("[...document.querySelectorAll('.task-files input')].map(box => box.checked)");
  const previewReview = async () => {
    await press('.work-actions', 'Review 4 files');
    await press('.task-sheet', 'Preview review');
    await waitFor("document.activeElement.matches('.task-sheet pre')");
  };

  await waitFor("!!document.querySelector('.start-actions')");
  window.setContentSize(1100, 700);
  await press('.diff-drawer', 'Tallest');
  await waitFor("Math.abs(document.querySelector('.session-start').clientHeight - 172) <= 8");
  assert.deepEqual(await evaluate(`(() => {
    const strip = document.querySelector('.session-start').getBoundingClientRect();
    return [...document.querySelectorAll('.session-choice button')].map(node => node.getBoundingClientRect().bottom <= strip.bottom);
  })()`), [true, true, true, true]);
  assert.equal(await evaluate(`(() => {
    const strip = document.querySelector('.session-start');
    strip.scrollTop = strip.scrollHeight;
    const reached = document.querySelector('.start-actions').getBoundingClientRect().bottom <= strip.getBoundingClientRect().bottom + 1;
    strip.scrollTop = 0;
    return reached;
  })()`), true);
  console.log('Start buttons stay in view');

  await press('.work-actions', 'Review 4 files');
  await waitFor("document.activeElement.matches('.task-files input')");
  assert.deepEqual(await ticked(), [true, true, true, false]);
  await evaluate("document.querySelector('.task-files input').click()");
  await press('.task-sheet', 'Preview review');
  await waitFor("document.activeElement.matches('.task-sheet pre')");
  await press('.task-sheet', 'Back');
  await waitFor("document.activeElement.matches('.task-files input')");
  assert.deepEqual(await ticked(), [false, true, true, false]);
  await evaluate('window.moveHead()');
  await evaluate('new Promise(resolve => setTimeout(resolve, 200))');
  assert.deepEqual(await ticked(), [false, true, true, false], 'a commit during the review keeps the choice');
  await press('.task-sheet', 'Close');
  console.log('Back keeps the chosen files');

  await previewReview();
  const preview = await evaluate(`(() => {
    const pre = document.querySelector('.task-sheet pre');
    const probe = document.body.appendChild(document.createElement('div'));
    const colour = name => { probe.style.background = 'var(' + name + ')'; return getComputedStyle(probe).backgroundColor; };
    const signs = kind => [...new Set([...pre.querySelectorAll('.line-' + kind)].map(line => line.textContent[0]))];
    const band = kind => getComputedStyle(pre.querySelector('.line-' + kind)).backgroundColor;
    const bar = kind => getComputedStyle(pre.querySelector('.line-' + kind)).borderLeftColor;
    const seen = { signs: [signs('added'), signs('deleted')], bands: [band('added') === colour('--diff-added-bg'), band('deleted') === colour('--diff-deleted-bg')], bars: [bar('added') === colour('--diff-added-bar'), bar('deleted') === colour('--crimson')], gaps: /\\n\\nFile: /.test(pre.textContent) };
    probe.remove();
    return seen;
  })()`);
  assert.deepEqual(preview, { signs: [['+'], ['-']], bands: [true, true], bars: [true, true], gaps: true });
  console.log('The preview colours added and deleted lines');
  await press('.task-sheet', 'Draft in Codex');
  await waitFor("document.activeElement.matches('.task-sheet .inline-error') && document.activeElement.textContent === 'codex not found'");
  await evaluate('window.codexResult = window.refusedStart');
  await press('.task-sheet', 'Draft in Codex');
  await waitFor("document.querySelector('.task-sheet .inline-error')?.textContent === 'The chat did not start. Its tab says why.'");
  assert.match(await evaluate("document.querySelector('.task-sheet pre').textContent"), /src\/auth\/login\.ts/);
  await press('.task-sheet', 'Draft in Claude');
  await waitFor("!document.querySelector('.task-sheet') && document.activeElement.matches('textarea') && document.activeElement.value.includes('src/auth/login.ts')");
  console.log('A failed start keeps the draft');

  window.setContentSize(1440, 900);
  await evaluate("window.name = 'held'");
  await load();
  await waitFor("document.querySelectorAll('.session-choice').length === 4");
  const startTops = () => evaluate("[...document.querySelectorAll('.session-choice button')].map(node => node.getBoundingClientRect().top)");
  const before = await startTops();
  await evaluate('window.showList()');
  await waitFor("!!document.querySelector('.start-actions')");
  assert.deepEqual(await startTops(), before);
  console.log('Start buttons stay in place when the card arrives');

  const [choiceX, choiceY] = await evaluate("(() => { const box = document.querySelector('.session-choice button').getBoundingClientRect(); return [Math.round(box.left + 20), Math.round(box.top + 12)]; })()");
  const hover = (x) => window.webContents.sendInputEvent({ type: 'mouseMove', x, y: choiceY });
  const tipOpen = "document.querySelector('.tooltip').matches(':popover-open')";
  hover(choiceX);
  await waitFor("document.querySelector('.session-choice button').matches(':hover')");
  await evaluate('new Promise(resolve => setTimeout(resolve, 900))');
  assert.equal(await evaluate(tipOpen), false);
  await evaluate("document.querySelector('.session-choice p').style.display = 'none'");
  hover(5);
  await waitFor("!document.querySelector('.session-choice button').matches(':hover')");
  hover(choiceX);
  await waitFor(tipOpen);
  hover(5);
  console.log('A start button opens its tip only while its description is hidden');

  assert.match(await evaluate("document.querySelector('.work-lead p').textContent"), /202E.*: Seats clamped/i);
  await press('.work-actions', 'Continue from note');
  await waitFor("/202E/i.test(document.querySelector('.task-sheet option')?.textContent)");
  assert.equal(await evaluate("document.body.innerText.includes(String.fromCodePoint(0x202e))"), false);
  console.log('A hidden character in the author shows as its code');

  await evaluate("window.name = ''");
  await load();
  await press('.work-actions', 'Hand off');
  await waitFor("document.activeElement.matches('.task-sheet textarea')");
  await window.webContents.insertText('Clamp seats');
  await press('.task-sheet', 'Save handoff');
  await waitFor(`${button('.task-sheet', 'Saving')} !== undefined`);
  await evaluate('window.showOtherWorktree()');
  await waitFor("!document.querySelector('.task-sheet')");
  await evaluate('window.savedNote.resolve({ ok: true })');
  await evaluate("new Promise(resolve => setTimeout(resolve, 100)).then(() => window.dispatchEvent(new CustomEvent('showcase-menu', { detail: 'show-overview' })))");
  await waitFor("!!document.querySelector('.overview')");
  console.log('A late save leaves the menu commands working');
}

await showcaseTest(
  'worktree tasks keep the start buttons, the chosen files, the draft and the menu commands',
  import.meta.filename,
  fixture,
  checkTasks,
  /Start buttons stay in view[\s\S]*Back keeps the chosen files[\s\S]*The preview colours added and deleted lines[\s\S]*A failed start keeps the draft[\s\S]*stay in place when the card arrives[\s\S]*shows as its code[\s\S]*A late save leaves the menu commands working/,
);
