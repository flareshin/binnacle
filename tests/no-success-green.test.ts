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

const GREEN_TOKEN_DECLARATION = /^ {2}--green: light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\);\n/m;
const GREEN_TOKEN_USE = 'var(--green)';
const MEASURED_STATE_RULE = {
  selectors: [".keel-check[data-state='pass'] .keel-check-mark", ".keel-check[data-state='pass'] .keel-check-state"],
  declarations: 'color: var(--green);',
};
const MEASURED_STATE_COMPONENT = path.join(RENDERER_DIR, 'components/KeelSetupSheet.tsx');
const TERMINAL_THEME = path.join(RENDERER_DIR, 'terminal/theme.ts');
const ANSI_GREEN_SLOT = /^ {2}(?:green|brightGreen): '#[0-9A-F]{6}',\n/gm;
const ANSI_GREEN_SLOTS_PER_THEME = 2;
const TERMINAL_THEMES = 2;
const MEASURED_STATE_CLASS = /\bkeel-check\b/;

function isSaturatedGreen(color: string): boolean {
  const { hue: degrees, saturation } = hue(color);
  return degrees >= 80 && degrees <= 170 && saturation > 0.2;
}

function rulesUsingGreen(css: string): Array<{ selectors: string[]; declarations: string }> {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , declarations]) => declarations!.includes(GREEN_TOKEN_USE))
    .map(([, selectors, declarations]) => ({ selectors: selectors!.split(',').map((selector) => selector.trim()), declarations: declarations!.trim() }));
}

const DIFF_ADDED_TOKEN = /^ {2}--diff-added-(?:bg|mark|bar): light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\);\n/gm;
const DIFF_ADDED_TOKENS = 3;
const STYLESHEET = path.join(RENDERER_DIR, 'styles/app.css');

function withoutDiffAddedTokens(file: string, source: string): string {
  if (file !== STYLESHEET) return source;
  assert.equal(source.match(DIFF_ADDED_TOKEN)?.length, DIFF_ADDED_TOKENS, 'the stylesheet declares the band, the mark and the bar of an added diff line and no other diff green');
  return source.replace(DIFF_ADDED_TOKEN, '');
}

function withoutAnsiGreenSlots(file: string, source: string): string {
  if (file !== TERMINAL_THEME) return source;
  assert.equal(source.match(ANSI_GREEN_SLOT)?.length, ANSI_GREEN_SLOTS_PER_THEME * TERMINAL_THEMES, 'the terminal themes each set the two ANSI green slots and nothing else green');
  return source.replace(ANSI_GREEN_SLOT, '');
}

test('the only saturated green in the renderer is the one green token, apart from the ANSI green slots that draw claude output in the terminal and the three tokens of an added diff line', () => {
  const files = rendererFiles(['.css', '.ts', '.tsx']);
  assert.ok(files.length > 5);
  assert.ok(files.includes(TERMINAL_THEME));
  let declarations = 0;
  for (const file of files) {
    const source = withoutDiffAddedTokens(file, withoutAnsiGreenSlots(file, readFileSync(file, 'utf8')));
    declarations += source.match(new RegExp(GREEN_TOKEN_DECLARATION, 'gm'))?.length ?? 0;
    const outsideToken = source.replace(GREEN_TOKEN_DECLARATION, '').replaceAll(GREEN_TOKEN_USE, '');
    for (const [color] of outsideToken.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
      assert.equal(isSaturatedGreen(color), false, `${color} in ${path.relative(RENDERER_DIR, file)}`);
    }
    assert.doesNotMatch(outsideToken, /\b(green|emerald|lime)\b/i, file);
  }
  assert.equal(declarations, 1);
});

test('green is only the text color of the mark and the word of a passing keel setup check, and only the keel sheet renders those rows', () => {
  const rules = rendererFiles(['.css']).flatMap((file) => rulesUsingGreen(readFileSync(file, 'utf8')));
  assert.deepEqual(rules, [MEASURED_STATE_RULE]);
  assert.match(readFileSync(MEASURED_STATE_COMPONENT, 'utf8'), MEASURED_STATE_CLASS);
  for (const file of rendererFiles(['.ts', '.tsx'])) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /--green/, file);
    if (file !== MEASURED_STATE_COMPONENT) assert.doesNotMatch(source, MEASURED_STATE_CLASS, file);
  }
});

test('the green of an added diff line is used by added diff lines only', () => {
  const css = readFileSync(STYLESHEET, 'utf8');
  const users = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , declarations]) => declarations!.includes('var(--diff-added-'))
    .flatMap(([, selectors]) => selectors!.split(',').map((selector) => selector.trim()));
  assert.deepEqual(users, ['.line-added', '.line-added .diff-changed']);
  for (const file of rendererFiles(['.ts', '.tsx'])) assert.doesNotMatch(readFileSync(file, 'utf8'), /--diff-added-/, file);
});

test('the renderer draws no check mark', () => {
  for (const file of rendererFiles(['.css', '.ts', '.tsx'])) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /[✓✔☑]/u, file);
  }
});
