import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const RENDERER_DIR = path.join(import.meta.dirname, '../src/renderer');

function rendererFiles(extensions: string[]): string[] {
  return readdirSync(RENDERER_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => extensions.includes(path.extname(file)))
    .map((file) => path.join(RENDERER_DIR, file));
}

function hue(hex: string): { hue: number; saturation: number } {
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  if (delta === 0) return { hue: 0, saturation };
  const sector = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { hue: (sector * 60 + 360) % 360, saturation };
}

test('no renderer color is a saturated green', () => {
  const files = rendererFiles(['.css', '.ts', '.tsx']);
  assert.ok(files.length > 5);
  for (const file of files) {
    for (const [color] of readFileSync(file, 'utf8').matchAll(/#[0-9a-fA-F]{6}\b/g)) {
      const { hue: degrees, saturation } = hue(color);
      const green = degrees >= 80 && degrees <= 170 && saturation > 0.2;
      assert.equal(green, false, `${color} in ${path.relative(RENDERER_DIR, file)}`);
    }
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\b(green|emerald|lime)\b/i, file);
  }
});

test('the renderer draws no check mark', () => {
  for (const file of rendererFiles(['.css', '.ts', '.tsx'])) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /[✓✔☑]/u, file);
  }
});
