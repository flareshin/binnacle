import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reloadMainWindow } from '../src/main/windowReload.ts';

test('Reload Window reloads the main window\'s own contents, and with no window logs that nothing was reloaded', () => {
  const reloads: string[] = [];
  const logged: string[] = [];
  reloadMainWindow({ webContents: { reload: () => reloads.push('main') } }, (event) => logged.push(event));
  assert.deepEqual(reloads, ['main']);
  assert.deepEqual(logged, ['window.reload']);
  reloadMainWindow(null, (event) => logged.push(event));
  assert.deepEqual(logged, ['window.reload', 'window.reload_skipped']);
});

test('main wires Reload Window to the main window only, and its navigation guard still refuses every navigation', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes('    reloadWindow: () => reloadMainWindow(window, log),'));
  assert.match(main, /contents\.on\('will-navigate', \(event\) => \{\n\s+log\('window\.navigation_denied', \{ url: event\.url \}\);\n\s+event\.preventDefault\(\);\n\s+\}\);/);
  const preload = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8');
  assert.ok(preload.includes('  reloadWindow: () => void ipcRenderer.invoke(INVOKE_CHANNELS.reloadWindow),'));
});
