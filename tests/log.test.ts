import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createFileLogger } from '../src/main/log.ts';

const NOW = () => new Date('2026-12-21T09:00:00Z');

function logFolder(t: test.TestContext): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'binnacle-log-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return path.join(root, 'logs');
}

test('a log folder removed while binnacle runs is made again and gets the next line', (t) => {
  const folder = logFolder(t);
  const log = createFileLogger(path.join(folder, 'main.log'), NOW);
  log('app.start', { pid: 1 });
  rmSync(folder, { recursive: true });
  log('app.quit_requested');
  assert.equal(readFileSync(path.join(folder, 'main.log'), 'utf8'), '2026-12-21T09:00:00.000Z app.quit_requested {}\n');
});

test('a line that cannot be written is dropped and the caller goes on', (t) => {
  const folder = logFolder(t);
  const log = createFileLogger(path.join(folder, 'main.log'), NOW);
  log('app.start');
  rmSync(folder, { recursive: true });
  writeFileSync(folder, 'a file where the folder was');
  assert.doesNotThrow(() => log('app.quit_requested'));
  assert.equal(readFileSync(folder, 'utf8'), 'a file where the folder was');
});

test('a log folder that cannot be made at start does not stop binnacle', (t) => {
  const folder = logFolder(t);
  writeFileSync(folder, 'a file where the folder goes');
  assert.doesNotThrow(() => createFileLogger(path.join(folder, 'main.log'), NOW)('app.start'));
  assert.equal(existsSync(path.join(folder, 'main.log')), false);
});
