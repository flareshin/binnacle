import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { keepWindowBackgroundInTheme, windowBackground } from '../src/main/windowBackground.ts';

const APP_CSS = readFileSync(path.join(import.meta.dirname, '../src/renderer/styles/app.css'), 'utf8');

class FakeTheme extends EventEmitter {
  shouldUseDarkColors = false;
}

class FakeWindow extends EventEmitter {
  painted: string[] = [];
  setBackgroundColor(color: string): void {
    this.painted.push(color);
  }
}

test('the window is painted in the app background of its theme, so the area a resize uncovers is not white in the dark theme', () => {
  const declared = /--bg-app: light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\);/.exec(APP_CSS);
  assert.ok(declared);
  assert.equal(windowBackground(false), declared[1]);
  assert.equal(windowBackground(true), declared[2]);
  assert.notEqual(windowBackground(true), windowBackground(false));
});

test('a theme change repaints the window in the new background, and a closed window is left alone', () => {
  const theme = new FakeTheme();
  const window = new FakeWindow();
  keepWindowBackgroundInTheme(window, theme);
  assert.deepEqual(window.painted, []);
  theme.shouldUseDarkColors = true;
  theme.emit('updated');
  assert.deepEqual(window.painted, ['#0d1119']);
  theme.shouldUseDarkColors = false;
  theme.emit('updated');
  assert.deepEqual(window.painted, ['#0d1119', '#ffffff']);
  window.emit('closed');
  theme.shouldUseDarkColors = true;
  theme.emit('updated');
  assert.deepEqual(window.painted, ['#0d1119', '#ffffff']);
  assert.equal(theme.listenerCount('updated'), 0);
});

test('the main window is made in the background of the theme in force and keeps following it', () => {
  const main = readFileSync(path.join(import.meta.dirname, '../src/main/index.ts'), 'utf8');
  assert.ok(main.includes("    titleBarStyle: 'hiddenInset',\n    backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),\n"));
  assert.ok(main.includes('  });\n  keepWindowBackgroundInTheme(window, nativeTheme);\n  const contents = window.webContents;'));
});
