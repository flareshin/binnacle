import assert from 'node:assert/strict';
import { showcaseTest } from './helpers/showcaseWindow.mjs';

const fixture = `
  import { createRoot } from 'react-dom/client';
  import { App } from '../../src/renderer/App.tsx';
  import '../../src/renderer/styles/app.css';
  import { DIFF_SUMMARY, SCENES, fileDiff } from './fixtures.ts';
  import { showcaseApi } from './showcaseApi.ts';

  const api = showcaseApi(SCENES.workspace);
  const snapshot = await api.snapshot();
  const [one, two] = snapshot.projects[0].worktrees;
  window.second = two.branch;
  api.onNoticeFocus = () => () => {};
  api.diffSummary = async id => ({ ...DIFF_SUMMARY, files: id === one.id || id === two.id ? DIFF_SUMMARY.files.slice(0, 1) : [] });
  api.diffFile = async (id, path) => {
    const diff = fileDiff(path);
    const other = id === two.id && !window.resolved;
    const lines = diff.lines.map(line => other ? line.replace('unknown account', 'locked') : line);
    lines.splice(1, 0, 'index aabbccd..' + (other ? '1234567' : '7654321') + ' 100644');
    return { ...diff, lines };
  };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

async function check({ evaluate, waitFor }) {
  await waitFor("!!document.querySelector('.overview-chip')");
  await evaluate("document.querySelector('.overview-chip').click()");
  await waitFor("!!document.querySelector('.ov-list')");
  assert.equal(await evaluate("!!document.querySelector('.overlap-report')"), true);
  await waitFor("document.querySelector('.overlap-report').textContent.includes('Likely conflict')");
  await evaluate("document.querySelector('.overlap-report summary').click()");
  assert.match(await evaluate("document.querySelector('.overlap-report').innerText"), /src\/auth\/login.ts/);
  await evaluate("window.resolved = true; document.querySelector('.overlap-refresh').click()");
  await waitFor("document.querySelector('.overlap-report').innerText.includes('Same file') && !document.querySelector('.overlap-report').innerText.includes('Likely conflict')");
  await evaluate("[...document.querySelectorAll('.overlap-report .link-btn')].find(b => b.textContent === window.second).click()");
  await waitFor("!document.querySelector('.ov-list') && document.querySelector('.sidebar [aria-current=true]').textContent.includes(window.second)");
  console.log('Overlap report opened both changes and refreshed');
}

await showcaseTest('Overview estimates conflicts, refreshes and opens the affected worktree', import.meta.filename, fixture, check, /Overlap report opened/);
