import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { ITheme } from '@xterm/xterm';
import { DARK_TERMINAL_THEME, LIGHT_TERMINAL_THEME, terminalOptions } from '../src/renderer/terminal/theme.ts';

const ANSI_SLOTS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const;
const MIN_ANSI_CONTRAST = 3;
const MIN_FOREGROUND_CONTRAST = 7;
const source = (file: string) => readFileSync(new URL(`../src/renderer/${file}`, import.meta.url), 'utf8');

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: string, second: string): number {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

test('the contrast function gives the WCAG anchors', () => {
  assert.equal(contrast('#FFFFFF', '#000000'), 21);
  assert.equal(Math.round(contrast('#767676', '#FFFFFF') * 100) / 100, 4.54);
});

for (const [name, theme] of [['dark', DARK_TERMINAL_THEME], ['light', LIGHT_TERMINAL_THEME]] as Array<[string, ITheme]>) {
  test(`the ${name} terminal sets all 16 ANSI colours, each at least 3:1 on its background, and its text at least 7:1`, () => {
    const background = theme.background!;
    assert.ok(contrast(theme.foreground!, background) >= MIN_FOREGROUND_CONTRAST, `foreground ${theme.foreground}`);
    for (const slot of ANSI_SLOTS) {
      const color = theme[slot];
      assert.match(color ?? '', /^#[0-9A-F]{6}$/, `${name} ${slot} is set`);
      const ratio = contrast(color!, background);
      assert.ok(ratio >= MIN_ANSI_CONTRAST, `${name} ${slot} ${color} is ${ratio.toFixed(2)}:1 on ${background}`);
    }
  });
}

test('a terminal keeps its text at 4.5:1 at least, whatever colours the program asks for', () => {
  const appearance = { fontFamily: 'SF Mono', fontSize: 13, scrollback: 5000, screenReaderMode: false };
  assert.deepEqual(terminalOptions(appearance, DARK_TERMINAL_THEME), { ...appearance, theme: DARK_TERMINAL_THEME, minimumContrastRatio: 4.5, allowProposedApi: true });
  assert.match(source('terminal/openTerminal.ts'), /new Terminal\(terminalOptions\(appearance, theme\)\)/);
});

test('a lost WebGL context drops the WebGL renderer, and measuring a size never creates one', () => {
  const opener = source('terminal/openTerminal.ts');
  assert.match(opener, /const webgl = new WebglAddon\(\);\n\s+webgl\.onContextLoss\(\(\) => webgl\.dispose\(\)\);\n\s+terminal\.loadAddon\(webgl\);/);
  const measure = opener.slice(opener.indexOf('export function measureTerminalSize'), opener.indexOf('\n}\n', opener.indexOf('export function measureTerminalSize')));
  assert.match(measure, /openFittedTerminal\(host, \{ \.\.\.appearance, screenReaderMode: false \}\)/);
  assert.doesNotMatch(measure, /Webgl|loadWebglRenderer/);
  const fitted = opener.slice(opener.indexOf('function openFittedTerminal'), opener.indexOf('\n}\n', opener.indexOf('function openFittedTerminal')));
  assert.doesNotMatch(fitted, /Webgl/);
});

test('the element xterm fits into has no padding, since the fit addon reads its border-box height; the padding sits on a frame around it', () => {
  const css = source('styles/app.css');
  const rule = (selector: string) => css.slice(css.indexOf(`\n${selector} {\n`), css.indexOf('\n}', css.indexOf(`\n${selector} {\n`)));
  assert.doesNotMatch(rule('.terminal-host'), /padding/);
  assert.match(rule('.terminal-host'), /flex: 1;\n  min-height: 0;\n  isolation: isolate;/);
  assert.match(rule('.terminal-frame'), /padding: 8px 0 0 12px;/);
  assert.match(source('terminal/TerminalView.tsx'), /<div className="terminal-frame">\n\s+<div className="terminal-host" ref=\{hostRef\} \/>\n\s+<\/div>/);
  assert.match(source('components/SessionArea.tsx'), /<div className="terminal-frame terminal-measure" aria-hidden="true">\n\s+<div className="terminal-host" ref=\{measureRef\} \/>\n\s+<\/div>/);
});
