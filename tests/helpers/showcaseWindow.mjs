import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

const root = path.resolve(import.meta.dirname, '../../scripts/showcase');

async function openShowcase({ app, BrowserWindow }, scratch, fixture, check) {
  const { createServer } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  app.setPath('userData', path.join(scratch, 'user-data'));
  await app.whenReady();
  const server = await createServer({
    configFile: false,
    cacheDir: path.join(scratch, 'vite'),
    root,
    plugins: [{ name: 'showcase-fixture', enforce: 'pre', load: id => id === path.join(root, 'main.tsx') ? fixture : null }, react()],
    server: { port: 0, host: '127.0.0.1', fs: { allow: [path.resolve(root, '../..')] } },
  });
  try {
    await server.listen();
    const window = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { backgroundThrottling: false } });
    const evaluate = code => window.webContents.executeJavaScript(code);
    const waitFor = async condition => {
      const deadline = Date.now() + 8000;
      while (!await evaluate(condition)) {
        assert.ok(Date.now() < deadline, 'Timed out waiting for ' + condition);
        await sleep(30);
      }
    };
    const load = () => window.loadURL(server.resolvedUrls.local[0]);
    await load();
    await check({ window, evaluate, waitFor, load });
  } finally {
    await server.close();
  }
}

export async function showcaseTest(name, file, fixture, check, expected) {
  const electron = await import('electron');
  if (!process.versions.electron) {
    test(name, t => {
      const scratch = mkdtempSync(path.join(tmpdir(), 'binnacle-showcase-'));
      t.after(() => rmSync(scratch, { recursive: true, force: true }));
      const output = execFileSync(electron.default, [file, scratch], { encoding: 'utf8', timeout: 60000 });
      assert.match(output, expected);
    });
    return;
  }
  openShowcase(electron, process.argv[2], fixture, check).then(() => electron.app.exit(0), error => {
    console.error(error);
    electron.app.exit(1);
  });
}
