import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const CSS = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
const MIN_TEXT_CONTRAST = 4.5;
const MIN_FONT_PX = 11;
const SURFACE_PREFIX = 'bg-';
const CONTROL_SURFACE = 'control';
const TEXT_TOKENS = ['text-primary', 'text-secondary', 'text-muted', 'rose', 'amber', 'sky', 'gray', 'crimson', 'indigo', 'green'];
const THEMES = ['light', 'dark'] as const;

type ThemedHex = Record<(typeof THEMES)[number], string>;

function colorTokens(): Map<string, ThemedHex> {
  const pairs = CSS.matchAll(/--([a-z-]+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\);/g);
  return new Map([...pairs].map(([, name, light, dark]) => [name!, { light: light!, dark: dark! }]));
}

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

function innermostRules(css: string): Array<{ selector: string; body: string }> {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1]!.trim(), body: match[2]! }));
}

function over(top: string, alpha: number, bottom: string): string {
  const channel = (start: number) => {
    const mixed = parseInt(top.slice(start, start + 2), 16) * alpha + parseInt(bottom.slice(start, start + 2), 16) * (1 - alpha);
    return Math.round(mixed).toString(16).padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

function ruleSelectors(css: string): string[] {
  const withoutAtBlocks = css.replace(/@(media|container|keyframes)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  return [...withoutAtBlocks.matchAll(/(?:^|\})\s*([^{}]+?)\s*\{/g)].map((match) => match[1]!.replace(/\s+/g, ' '));
}

test('the contrast formula gives the two known anchors', () => {
  assert.equal(contrast('#ffffff', '#000000'), 21);
  assert.equal(Math.round(contrast('#767676', '#ffffff') * 100) / 100, 4.54);
});

test('every text and accent token keeps 4.5:1 on every surface token, in both themes', () => {
  const tokens = colorTokens();
  const surfaces = [...tokens.keys()].filter((name) => name.startsWith(SURFACE_PREFIX));
  assert.deepEqual(surfaces, ['bg-app', 'bg-sidebar', 'bg-panel', 'bg-elevated', 'bg-hover', 'bg-selected']);
  assert.ok(tokens.has(CONTROL_SURFACE), `--${CONTROL_SURFACE} is a light-dark() hex pair`);
  for (const text of TEXT_TOKENS) {
    const textColor = tokens.get(text);
    assert.ok(textColor, `--${text} is a light-dark() hex pair`);
    for (const surface of [...surfaces, CONTROL_SURFACE]) {
      for (const theme of THEMES) {
        const ratio = contrast(textColor[theme], tokens.get(surface)![theme]);
        assert.ok(ratio >= MIN_TEXT_CONTRAST, `--${text} on --${surface} (${theme}) is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test('muted and crimson text are too weak on a hovered button in the dark theme, so its shortcut hint turns secondary and a destructive button keeps its fill', () => {
  const tokens = colorTokens();
  const hovered = tokens.get('control-hover')!;
  const weak = TEXT_TOKENS.filter((text) => THEMES.some((theme) => contrast(tokens.get(text)![theme], hovered[theme]) < MIN_TEXT_CONTRAST));
  assert.deepEqual(weak, ['text-muted', 'crimson']);
  const rules = innermostRules(CSS);
  const bodyOf = (selector: string) => rules.filter((rule) => rule.selector === selector).map((rule) => rule.body.trim());
  assert.deepEqual(bodyOf('.btn-ui:hover:not(:disabled) .shortcut-hint'), ['color: var(--text-secondary);']);
  assert.deepEqual(bodyOf('.btn-ui.danger:hover:not(:disabled, :active)'), ['background: var(--control);']);
});

test('the blocked header text keeps 4.5:1 on the darkest part of its stripes, in both themes', () => {
  const tokens = colorTokens();
  const header = innermostRules(CSS).find((rule) => rule.selector === '.blocked-header');
  assert.ok(header, '.blocked-header has a rule');
  const text = /\n  color: var\(--([a-z-]+)\);/.exec(header.body);
  const stripe = /color-mix\(in srgb, var\(--([a-z-]+)\) (\d+)%, transparent\) 6px 12px/.exec(header.body);
  assert.ok(text && stripe, header.body);
  for (const theme of THEMES) {
    const stripeColor = over(tokens.get(stripe[1]!)![theme], Number(stripe[2]) / 100, tokens.get('bg-panel')![theme]);
    const ratio = contrast(tokens.get(text[1]!)![theme], stripeColor);
    assert.ok(ratio >= MIN_TEXT_CONTRAST, `--${text[1]} on the stripe ${stripeColor} (${theme}) is ${ratio.toFixed(2)}:1`);
  }
});

test('diff line text and line numbers keep 4.5:1 on the added and deleted backgrounds and on their changed parts, in both themes', () => {
  const tokens = colorTokens();
  const rules = innermostRules(CSS);
  const declared = (selector: string, property: 'color' | 'background') => {
    const rule = rules.find((candidate) => candidate.selector === selector);
    assert.ok(rule, `${selector} has a rule`);
    const value = new RegExp(`\\n  ${property}: var\\(--([a-z-]+)\\);`).exec(rule.body);
    assert.ok(value, `${selector} sets ${property} from a token`);
    return value[1]!;
  };
  const pairs = [
    ['added text', declared('.line-added', 'color'), declared('.line-added', 'background')],
    ['added changed part', declared('.line-added', 'color'), declared('.line-added .diff-changed', 'background')],
    ['added line number', declared('.line-added::before,\n.line-added::after', 'color'), declared('.line-added', 'background')],
    ['deleted text', declared('.line-deleted', 'color'), declared('.line-deleted', 'background')],
    ['deleted changed part', declared('.line-deleted', 'color'), declared('.line-deleted .diff-changed', 'background')],
    ['deleted line number', declared('.line-deleted::before,\n.line-deleted::after', 'color'), declared('.line-deleted', 'background')],
    ['context line number', declared('.diff-line::before,\n.diff-line::after', 'color'), declared('.diff-lines', 'background')],
  ] as const;
  for (const [what, text, surface] of pairs) {
    assert.notEqual(text, 'green', what);
    for (const theme of THEMES) {
      const ratio = contrast(tokens.get(text)![theme], tokens.get(surface)![theme]);
      assert.ok(ratio >= MIN_TEXT_CONTRAST, `${what}: --${text} on --${surface} (${theme}) is ${ratio.toFixed(2)}:1`);
    }
  }
  assert.notEqual(declared('.line-added', 'background'), declared('.line-deleted', 'background'));
});

test('added diff lines sit on a green band and deleted ones on a red band, in both themes', () => {
  const tokens = colorTokens();
  const channels = (hex: string) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  for (const theme of THEMES) {
    for (const token of ['diff-added-bg', 'diff-added-mark']) {
      const [red, green, blue] = channels(tokens.get(token)![theme]);
      assert.ok(green! > red! && green! > blue!, `--${token} (${theme}) is green`);
    }
    for (const token of ['diff-deleted-bg', 'diff-deleted-mark']) {
      const [red, green, blue] = channels(tokens.get(token)![theme]);
      assert.ok(red! > green! && red! > blue!, `--${token} (${theme}) is red`);
    }
  }
});

test('the base background and the three text tokens keep the values UI-DESIGN.md measures', () => {
  const tokens = colorTokens();
  assert.deepEqual(tokens.get('bg-app'), { light: '#ffffff', dark: '#0d1119' });
  assert.deepEqual(tokens.get('text-primary'), { light: '#1f2328', dark: '#e6edf3' });
  assert.deepEqual(tokens.get('text-secondary'), { light: '#424a53', dark: '#a9b4c2' });
  assert.deepEqual(tokens.get('text-muted'), { light: '#59636e', dark: '#7d8590' });
});

test('no text is set smaller than 11px', () => {
  const sizes = [...CSS.matchAll(/font-size: ([^;]+);/g)].map((match) => match[1]!);
  assert.ok(sizes.length > 40);
  for (const size of sizes) {
    const px = /^(\d+)px$/.exec(size);
    assert.ok(px, `font-size ${size} is a px value`);
    assert.ok(Number(px[1]) >= MIN_FONT_PX, `font-size ${size}`);
  }
  const shorthands = [...CSS.matchAll(/[;{]\s*font: ([^;]+);/g)].map((match) => match[1]!);
  assert.deepEqual([...new Set(shorthands)], ['inherit']);
});

test('text is never muted by opacity, a filter or a translucent color; opacity appears only inside keyframes', () => {
  const withoutKeyframes = CSS.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  assert.match(CSS, /@keyframes waiting-pulse/);
  assert.doesNotMatch(withoutKeyframes, /\bopacity:/);
  assert.doesNotMatch(CSS, /\bfilter:/);
  const inverse = innermostRules(CSS).filter(rule => /\n  color: var\(--bg-app\);/.test(rule.body));
  assert.equal(inverse.length, 1);
  assert.match(inverse[0]!.body, /background: var\(--navigation\);/);
  const colors = colorTokens();
  for (const theme of THEMES) {
    assert.ok(contrast(colors.get('navigation')![theme], colors.get('bg-app')![theme]) >= MIN_TEXT_CONTRAST, theme);
  }
  const textColors = [...CSS.matchAll(/[;{]\s*color: ([^;]+);/g)].map((match) => match[1]!);
  assert.ok(textColors.length > 80);
  const allowed = new Set(['inherit', 'var(--bg-app)', ...TEXT_TOKENS.map((token) => `var(--${token})`)]);
  for (const color of textColors) assert.ok(allowed.has(color), `color: ${color}`);
});

test('every modal backdrop, sheets, the command palette and the full output viewer, dims with the one scrim token, and in both themes the sheet surface stands clear of the dimmed window', () => {
  const backdrops = innermostRules(CSS).filter((rule) => rule.selector.endsWith('::backdrop'));
  assert.deepEqual(backdrops.map((rule) => rule.selector), ['.full-output::backdrop', 'dialog.sheet::backdrop', '.palette::backdrop']);
  for (const rule of backdrops) assert.match(rule.body, /\n  background: var\(--scrim\);\n/, rule.selector);
  const scrim = /--scrim: light-dark\(rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\), rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)\);/.exec(CSS);
  assert.ok(scrim);
  const hex = (channels: string[]) => `#${channels.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`;
  const tokens = colorTokens();
  const themed = { light: { color: hex(scrim.slice(1, 4)), alpha: Number(scrim[4]) }, dark: { color: hex(scrim.slice(5, 8)), alpha: Number(scrim[8]) } };
  const dimmed = (theme: (typeof THEMES)[number]) => over(themed[theme].color, themed[theme].alpha, tokens.get('bg-app')![theme]);
  assert.ok(contrast(tokens.get('bg-app')!.light, dimmed('light')) >= 3, 'the light window dims to a third of its brightness or less');
  assert.ok(contrast(tokens.get('bg-panel')!.light, dimmed('light')) >= 3, 'a light sheet stands 3:1 clear of the dimmed window');
  assert.ok(contrast(tokens.get('bg-panel')!.dark, dimmed('dark')) > contrast(tokens.get('bg-panel')!.dark, tokens.get('bg-app')!.dark), 'a dark sheet stands further from the dimmed window than from the plain one');
  assert.ok(themed.dark.alpha >= 0.5, 'the dark scrim covers at least half');
  assert.ok(contrast(dimmed('dark'), '#000000') < contrast(tokens.get('bg-app')!.dark, '#000000'), 'the dark scrim darkens the window, it does not brighten it');
});

test('no selector list is declared twice, so no later block silently overrides an earlier one', () => {
  const selectors = ruleSelectors(CSS);
  assert.ok(selectors.length > 150);
  const repeated = selectors.filter((selector, index) => selectors.indexOf(selector) !== index);
  assert.deepEqual(repeated, []);
});

test('no selector gets the same property from two top-level rules', () => {
  const topLevel = CSS.replace(/@(media|container|keyframes|supports)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const { selector, body } of innermostRules(topLevel)) {
    for (const part of selector.split(/,(?![^(]*\))/)) {
      for (const [, property] of body.matchAll(/(?:^|;)\s*([a-z-]+):/g)) {
        const declaration = `${part.replace(/\s+/g, ' ').trim()} | ${property}`;
        if (seen.has(declaration)) repeated.push(declaration);
        seen.add(declaration);
      }
    }
  }
  assert.ok(seen.size > 1500, `${seen.size} declarations`);
  assert.deepEqual(repeated, []);
});

test('no rule that targets the chat list, its rows, the composer or the message box sets a max-width', () => {
  const chatRules = innermostRules(CSS).filter((rule) => /\.chat-(rows?|input|composer|box|scroll|message|pane)\b/.test(rule.selector));
  assert.ok(chatRules.length >= 8, `${chatRules.length} chat rules`);
  for (const rule of chatRules) assert.doesNotMatch(rule.body, /max-width/, rule.selector);
});
