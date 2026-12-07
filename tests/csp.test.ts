import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('the renderer CSP allows only self, data images, and no base element', () => {
  const html = readFileSync(path.resolve(import.meta.dirname, '../src/renderer/index.html'), 'utf8');
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1];
  assert.ok(csp, 'no CSP meta tag');
  const directives = csp.split(';').map((directive) => directive.trim()).filter(Boolean);
  assert.ok(directives.includes("default-src 'self'"), csp);
  assert.ok(directives.includes("img-src 'self' data:"), csp);
  assert.ok(directives.includes("base-uri 'none'"), csp);
});
