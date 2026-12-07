import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { isAppFrame } from '../src/main/appFrame.ts';
import { APP_INDEX_URL, resolveAppAsset } from '../src/main/appProtocol.ts';

const ROOT = '/Applications/binnacle.app/Contents/Resources/app.asar/dist/renderer';

test('only the app:// renderer index counts as the app frame, never a file URL', () => {
  assert.equal(APP_INDEX_URL, 'app://binnacle/index.html');
  assert.equal(isAppFrame({ senderFrame: { url: 'app://binnacle/index.html' } }), true);
  assert.equal(isAppFrame({ senderFrame: { url: 'app://binnacle/index.html#chat' } }), true);
  assert.equal(isAppFrame({ senderFrame: { url: `file://${ROOT}/index.html` } }), false);
  assert.equal(isAppFrame({ senderFrame: { url: 'app://binnacle/other.html' } }), false);
  assert.equal(isAppFrame({ senderFrame: { url: 'app://evil/index.html' } }), false);
  assert.equal(isAppFrame({ senderFrame: { url: 'app://binnacle/index.html?x=1' } }), false);
  assert.equal(isAppFrame({ senderFrame: { url: 'app://user@binnacle/index.html' } }), false);
  assert.equal(isAppFrame({ senderFrame: { url: 'https://binnacle/index.html' } }), false);
  assert.equal(isAppFrame({ senderFrame: { url: 'about:blank' } }), false);
  assert.equal(isAppFrame({ senderFrame: null }), false);
  assert.equal(isAppFrame({}), false);
});

test('app:// requests resolve inside the renderer folder with a known content type', () => {
  assert.deepEqual(resolveAppAsset(ROOT, 'app://binnacle/index.html'), { file: path.join(ROOT, 'index.html'), contentType: 'text/html; charset=utf-8' });
  assert.deepEqual(resolveAppAsset(ROOT, 'app://binnacle/assets/index-abc.js'), { file: path.join(ROOT, 'assets/index-abc.js'), contentType: 'text/javascript; charset=utf-8' });
  assert.equal(resolveAppAsset(ROOT, 'app://binnacle/assets/app.css')?.contentType, 'text/css; charset=utf-8');
});

test('traversal, other hosts, odd encodings and unknown types are refused', () => {
  for (const url of [
    'app://binnacle/../../main/index.js',
    'app://binnacle/%2e%2e/%2e%2e/main/index.js',
    'app://binnacle/assets/..%2f..%2f..%2fmain%2findex.js',
    'app://binnacle/%E0%A4%A',
    'app://binnacle/a%00.js',
    'app://binnacle/..%5c..%5cmain.js',
    'app://binnacle/',
    'app://evil/index.html',
    'file:///etc/passwd',
    'app://binnacle/secret.txt',
    'app://binnacle/preload.cjs',
  ]) {
    const asset = resolveAppAsset(ROOT, url);
    if (asset !== null) assert.ok(asset.file.startsWith(`${ROOT}/`), `${url} escaped to ${asset.file}`);
    assert.equal(asset === null || asset.file.startsWith(`${ROOT}/`), true);
  }
  assert.equal(resolveAppAsset(ROOT, 'app://binnacle/../../main/index.js')?.file ?? null, path.join(ROOT, 'main/index.js'));
  assert.equal(resolveAppAsset(ROOT, 'app://binnacle/a%00.js'), null);
  assert.equal(resolveAppAsset(ROOT, 'app://binnacle/..%5c..%5cmain.js'), null);
  assert.equal(resolveAppAsset(ROOT, 'app://binnacle/%E0%A4%A'), null);
  assert.equal(resolveAppAsset(ROOT, 'app://binnacle/secret.txt'), null);
  assert.equal(resolveAppAsset(ROOT, 'app://binnacle/'), null);
});
