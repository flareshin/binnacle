import assert from 'node:assert/strict';
import test from 'node:test';
import { isAppFrame } from '../src/main/appFrame.ts';

const INDEX = '/Applications/binnacle.app/Contents/Resources/app.asar/dist/renderer/index.html';

test('only the bundled renderer index counts as the app frame', () => {
  assert.equal(isAppFrame({ senderFrame: { url: `file://${INDEX}` } }, INDEX), true);
  assert.equal(isAppFrame({ senderFrame: { url: 'file:///Applications/binnacle.app/Contents/Resources/app.asar/dist/renderer/other.html' } }, INDEX), false);
  assert.equal(isAppFrame({ senderFrame: { url: `file://${INDEX}/../index.html` } }, INDEX), true);
  assert.equal(isAppFrame({ senderFrame: { url: 'https://evil.example/index.html' } }, INDEX), false);
  assert.equal(isAppFrame({ senderFrame: { url: 'about:blank' } }, INDEX), false);
  assert.equal(isAppFrame({ senderFrame: null }, INDEX), false);
  assert.equal(isAppFrame({}, INDEX), false);
});

test('a file URL with a host is refused rather than throwing', () => {
  assert.equal(isAppFrame({ senderFrame: { url: `file://evil.example${INDEX}` } }, INDEX), false);
});
