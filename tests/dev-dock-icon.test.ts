import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { devDockIconPath } from '../src/main/devDockIcon.ts';

const REPO = path.resolve(import.meta.dirname, '..');

test('a development build takes its Dock icon from the development icon, a different picture from the packaged app\'s', () => {
  const devIcon = path.join(REPO, 'build-resources', 'icon-dev.png');
  assert.equal(devDockIconPath(false, REPO), devIcon);
  assert.equal(readFileSync(devIcon).subarray(1, 4).toString(), 'PNG');
  assert.notDeepEqual(readFileSync(devIcon), readFileSync(path.join(REPO, 'build-resources', 'icon.png')));
  assert.match(readFileSync(path.join(REPO, 'build-resources', 'icon-dev.svg'), 'utf8'), />DEV<\/text>/);
});

test('a packaged app keeps the icon of its bundle, and a development build without the file keeps the default', () => {
  assert.equal(devDockIconPath(true, REPO), null);
  assert.equal(devDockIconPath(false, '/app', () => false), null);
  assert.equal(devDockIconPath(false, '/app', (file) => file === '/app/build-resources/icon-dev.png'), '/app/build-resources/icon-dev.png');
});

test('the main process sets the development Dock icon once the app is ready', () => {
  const index = readFileSync(path.join(REPO, 'src/main/index.ts'), 'utf8');
  assert.match(index, /await app\.whenReady\(\);\n  const devDockIcon = devDockIconPath\(app\.isPackaged, app\.getAppPath\(\)\);\n  if \(devDockIcon !== null\) app\.dock\?\.setIcon\(devDockIcon\);/);
});
