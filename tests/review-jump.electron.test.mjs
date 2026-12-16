import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

const root = path.resolve(import.meta.dirname, '../scripts/showcase');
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
  api.diffSummary = async () => window.loginChanged ? DIFF_SUMMARY : { ...DIFF_SUMMARY, files: DIFF_SUMMARY.files.slice(1) };
  createRoot(document.getElementById('root')).render(<App api={api} />);
`;

async function checkJump(app, BrowserWindow) {
  const { createServer } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  app.setPath('userData', mkdtempSync(path.join(tmpdir(), 'binnacle-jump-')));
  await app.whenReady();
  const server = await createServer({
    configFile: false,
    root,
    plugins: [{ name: 'jump-fixture', enforce: 'pre', load: id => id === path.join(root, 'main.tsx') ? fixture : null }, react()],
    server: { port: 0, host: '127.0.0.1', fs: { allow: [path.resolve(root, '../..')] } },
  });
  try {
    await server.listen();
    const window = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { backgroundThrottling: false } });
    const evaluate = code => window.webContents.executeJavaScript(code);
    const waitFor = async condition => {
      const deadline = Date.now() + 4000;
      while (!await evaluate(condition)) {
        assert.ok(Date.now() < deadline, 'Timed out waiting for ' + condition);
        await sleep(30);
      }
    };
    await window.loadURL(server.resolvedUrls.local[0]);
    await waitFor("!!document.querySelector('.diff-file-row') && !!document.querySelector('.chat-message')");
    assert.equal(await evaluate("document.querySelector('.work-actions').innerText.includes('Review 3 files')"), true);
    await evaluate("window.loginChanged = true; [...document.querySelectorAll('.work-actions button')].find(button => button.textContent === 'Compare').click()");
    const link = '.task-sheet .task-buttons button';
    await waitFor("document.querySelector('" + link + "')?.textContent.includes('src/auth/login.ts:14')");
    await evaluate("document.querySelector('" + link + "').click()");
    await waitFor("document.activeElement.dataset.new === '14' && document.activeElement.closest('.diff-lines').dataset.path === 'src/auth/login.ts'");
    console.log('Focused login.ts:14');
  } finally {
    await server.close();
  }
}

const electron = await import('electron');
if (process.versions.electron) {
  checkJump(electron.app, electron.BrowserWindow).then(() => electron.app.exit(0), error => {
    console.error(error);
    electron.app.exit(1);
  });
} else {
  test('Compare opens a newly changed file before the open drawer polls again', () => {
    const output = execFileSync(electron.default, [import.meta.filename], { encoding: 'utf8', timeout: 30000 });
    assert.match(output, /Focused login\.ts:14/);
  });
}
