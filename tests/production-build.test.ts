import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const REPO = path.resolve(import.meta.dirname, '..');

test('the production build compiles the smoke gate to false even when the smoke flag is set', (t) => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-prod-build-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  execFileSync('npm', ['run', 'build', '--silent', '--', '--outDir', outDir, '--logLevel', 'error'], {
    cwd: REPO,
    env: { ...process.env, BINNACLE_SMOKE_BUILD: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const bundle = readFileSync(path.join(outDir, 'main', 'index.js'), 'utf8');
  const gate = /SMOKE_PATH_ENABLED = [^;\n]*/.exec(bundle)?.[0];
  assert.equal(gate, 'SMOKE_PATH_ENABLED = !app.isPackaged || false');
});
