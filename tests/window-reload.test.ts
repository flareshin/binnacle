import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reloadMainWindow, rendererGoneHandler } from '../src/main/windowReload.ts';

test('Reload Window reloads the main window\'s own contents, and with no window logs that nothing was reloaded', () => {
  const reloads: string[] = [];
  const logged: string[] = [];
  reloadMainWindow({ webContents: { reload: () => reloads.push('main') } }, (event) => logged.push(event));
  assert.deepEqual(reloads, ['main']);
  assert.deepEqual(logged, ['window.reload']);
  reloadMainWindow(null, (event) => logged.push(event));
  assert.deepEqual(logged, ['window.reload', 'window.reload_skipped']);
});

function lossHarness() {
  const state = { reloads: 0, clock: 1000, quitting: false };
  const logged: string[] = [];
  const rendererGone = rendererGoneHandler({
    reload: () => state.reloads++,
    isQuitting: () => state.quitting,
    now: () => state.clock,
    log: (event) => logged.push(event),
  });
  return { state, logged, rendererGone };
}

test('a renderer that crashed or was killed is loaded again, once per loss', () => {
  for (const reason of ['crashed', 'killed', 'oom']) {
    const { state, logged, rendererGone } = lossHarness();
    rendererGone({ reason, exitCode: 5 });
    assert.equal(state.reloads, 1, reason);
    assert.deepEqual(logged, ['renderer.gone']);
  }
});

test('a clean exit and a loss while binnacle quits are logged and load nothing', () => {
  const { state, logged, rendererGone } = lossHarness();
  rendererGone({ reason: 'clean-exit', exitCode: 0 });
  state.quitting = true;
  rendererGone({ reason: 'killed', exitCode: 9 });
  assert.equal(state.reloads, 0);
  assert.deepEqual(logged, ['renderer.gone', 'renderer.gone']);
});

test('a second loss within 10 seconds of the automatic reload is not reloaded, and one after that is', () => {
  const { state, logged, rendererGone } = lossHarness();
  rendererGone({ reason: 'crashed', exitCode: 5 });
  state.clock += 9_999;
  rendererGone({ reason: 'crashed', exitCode: 5 });
  assert.equal(state.reloads, 1);
  assert.deepEqual(logged, ['renderer.gone', 'renderer.gone', 'renderer.reload_held']);
  state.clock += 1;
  rendererGone({ reason: 'crashed', exitCode: 5 });
  assert.equal(state.reloads, 2);
});

test('main hands a lost renderer of the main window to the handler', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes('const rendererGone = rendererGoneHandler({ reload: () => reloadMainWindow(window, log), isQuitting: () => isQuitting(), now: () => performance.now(), log });'));
  assert.ok(main.includes("window.webContents.on('render-process-gone', (_event, details) => rendererGone(details));"));
  assert.ok(main.includes('isQuitting = () => sessions.isQuitting();'));
});

test('main wires Reload Window to the main window only, and its navigation guard still refuses every navigation', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes('    reloadWindow: () => reloadMainWindow(window, log),'));
  assert.match(main, /contents\.on\('will-navigate', \(event\) => \{\n\s+log\('window\.navigation_denied', \{ url: event\.url \}\);\n\s+event\.preventDefault\(\);\n\s+\}\);/);
  const preload = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8');
  assert.ok(preload.includes('  reloadWindow: () => void ipcRenderer.invoke(INVOKE_CHANNELS.reloadWindow),'));
});
