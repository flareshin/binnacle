import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const RENDERER = path.resolve(import.meta.dirname, '../src/renderer');

function focusEffects(file: string): string[] {
  const source = readFileSync(path.join(RENDERER, file), 'utf8');
  return [...source.matchAll(/useEffect\(\(\) => \{\n(?:(?!\n {2}\}, \[).)*?focusSignal[\s\S]*?\n {2}\}, (\[[^\]]*\])\);/gs)].map((match) => match[1]!);
}

test('the composer and the terminal take focus only when the focus shortcut fires, not when a tab becomes visible', () => {
  for (const file of ['terminal/TerminalView.tsx', 'chat/ChatView.tsx']) {
    const deps = focusEffects(file);
    assert.deepEqual(deps, ['[focusSignal]'], file);
    const source = readFileSync(path.join(RENDERER, file), 'utf8');
    assert.equal(source.match(/\.focus\(\)/g)?.length, 1, `${file} calls focus() outside the focus-signal effect`);
  }
});

test('a view mounted after an earlier shortcut does not take focus: it focuses only when the signal moves past its mount-time value', () => {
  for (const file of ['terminal/TerminalView.tsx', 'chat/ChatView.tsx']) {
    const source = readFileSync(path.join(RENDERER, file), 'utf8');
    assert.match(source, /const handledFocusSignal = useRef\(focusSignal\);/, file);
    assert.match(source, /if \(focusSignal === handledFocusSignal\.current\) return;\n\s+handledFocusSignal\.current = focusSignal;/, file);
  }
});
