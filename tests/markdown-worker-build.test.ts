import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { appAssetHeaders, resolveAppAsset, WORKER_SCRIPT_CSP, WORKER_SCRIPT_DIRECTORY } from '../src/main/appProtocol.ts';

const REPO = path.resolve(import.meta.dirname, '..');
const MARKED_MARKERS = ['emStrongLDelim', 'inlineQueue', 'marked v18.4.0'];
const ROOT = '/app/dist/renderer';

test('the production build puts the markdown worker in its own file under the worker directory, and the window entry carries no marked code', (t) => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-worker-build-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  execFileSync('npm', ['run', 'build', '--silent', '--', '--outDir', outDir, '--logLevel', 'error'], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
  const renderer = path.join(outDir, 'renderer');
  const workers = readdirSync(path.join(renderer, WORKER_SCRIPT_DIRECTORY));
  assert.equal(workers.length, 1);
  assert.match(workers[0]!, /^markdown\.worker-[\w-]+\.js$/);
  const worker = readFileSync(path.join(renderer, WORKER_SCRIPT_DIRECTORY, workers[0]!), 'utf8');
  const entries = readdirSync(path.join(renderer, 'assets')).filter((file) => file.endsWith('.js'));
  assert.equal(entries.length, 1);
  const entry = readFileSync(path.join(renderer, 'assets', entries[0]!), 'utf8');
  for (const marker of MARKED_MARKERS) {
    assert.ok(worker.includes(marker), `worker lacks ${marker}`);
    assert.ok(!entry.includes(marker), `entry has ${marker}`);
  }
  assert.ok(entry.includes(`new URL("workers/${workers[0]}", import.meta.url)`));
  assert.doesNotMatch(worker, /^\s*import\s|importScripts/m);
  const html = readFileSync(path.join(renderer, 'index.html'), 'utf8');
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
  assert.ok(csp.split(';').map((directive) => directive.trim()).includes("worker-src 'self'"), csp);
  assert.doesNotMatch(csp, /blob:|unsafe-eval|unsafe-inline/);
  assert.doesNotMatch(entry, /new Worker\([^)]*(blob:|data:)/);
  const built = readdirSync(renderer, { recursive: true, encoding: 'utf8' }).filter((file) => statSync(path.join(renderer, file)).isFile());
  assert.ok(built.length >= 4, built.join(', '));
  for (const file of built) {
    const relative = file.split(path.sep).join('/');
    assert.match(relative, /^[A-Za-z0-9._\-/]+$/);
    assert.equal(resolveAppAsset(renderer, `app://binnacle/${relative}`)?.file, path.join(renderer, file), relative);
  }
});

test('a worker script is served with its own policy that allows no fetch, no nested worker and no script from elsewhere, whatever the case of its folder on a case-insensitive disk; other files keep only their type', () => {
  for (const url of ['app://binnacle/assets/workers/markdown.worker-abc.js', 'app://binnacle/assets/Workers/m.js', 'app://binnacle/Assets/WORKERS/m.js', 'app://binnacle/assets/workers/M.JS']) {
    const worker = resolveAppAsset(ROOT, url)!;
    assert.deepEqual(appAssetHeaders(ROOT, worker), { 'content-type': 'text/javascript; charset=utf-8', 'content-security-policy': WORKER_SCRIPT_CSP }, url);
  }
  assert.equal(WORKER_SCRIPT_CSP, "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'");
  for (const url of ['app://binnacle/assets/index-abc.js', 'app://binnacle/index.html', 'app://binnacle/assets/workers/nested/x.js']) {
    const asset = resolveAppAsset(ROOT, url)!;
    assert.deepEqual(appAssetHeaders(ROOT, asset), { 'content-type': asset.contentType }, url);
  }
});

test('a path outside plain ASCII letters, digits, dot, dash, underscore and slash is refused, so a case folding on the disk cannot reach a worker under another spelling', () => {
  for (const url of ['app://binnacle/a%C5%BF%C5%BFets/workers/w.js', 'app://binnacle/assets/wor%E2%84%AAers/w.js', 'app://binnacle/assets/%C3%A9.js', 'app://binnacle/assets/a b.js', 'app://binnacle/assets/a%2Bb.js', 'app://binnacle/assets/a~b.js']) {
    assert.equal(resolveAppAsset(ROOT, url), null, url);
  }
  assert.notEqual(resolveAppAsset(ROOT, 'app://binnacle/assets/index-C_qV2V7w.js'), null);
});
