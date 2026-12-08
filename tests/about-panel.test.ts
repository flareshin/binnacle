import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { aboutPanelOptions } from '../src/main/aboutPanel.ts';

const PACKAGE_JSON = readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8');

test('the About panel shows the name, the running version and the licence from package.json, and no credits', () => {
  assert.deepEqual(aboutPanelOptions('binnacle', '0.1.0', PACKAGE_JSON), { applicationName: 'binnacle', applicationVersion: '0.1.0', copyright: 'License: Apache-2.0' });
});

test('an author in package.json, as text or as a name, leads the copyright line', () => {
  assert.equal(aboutPanelOptions('binnacle', '0.1.0', JSON.stringify({ author: 'A. Owner', license: 'MIT' })).copyright, 'Copyright A. Owner · License: MIT');
  assert.equal(aboutPanelOptions('binnacle', '0.1.0', JSON.stringify({ author: { name: 'A. Owner' } })).copyright, 'Copyright A. Owner');
});

test('a package.json that is missing, not JSON or without author and licence gives no copyright line', () => {
  for (const text of [null, '{', '[]', JSON.stringify({ author: 42, license: ['MIT'] }), JSON.stringify({ license: 'x'.repeat(201) })]) {
    assert.deepEqual(aboutPanelOptions('binnacle', '0.1.0', text), { applicationName: 'binnacle', applicationVersion: '0.1.0' }, String(text));
  }
});
