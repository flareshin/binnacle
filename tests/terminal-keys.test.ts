import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { terminalTakesKey } from '../src/renderer/terminal/terminalKeys.ts';

test('an ended terminal lets Tab through so focus can leave it; a live one keeps every key', () => {
  assert.equal(terminalTakesKey(true, 'Tab'), false);
  assert.equal(terminalTakesKey(false, 'Tab'), true);
  assert.equal(terminalTakesKey(true, 'Enter'), true);
  assert.equal(terminalTakesKey(true, 'a'), true);
});

test('the terminal asks the rule with the current ended state, not the one it opened with', () => {
  const view = readFileSync(new URL('../src/renderer/terminal/TerminalView.tsx', import.meta.url), 'utf8');
  assert.ok(view.includes('  const endedNow = useRef(ended);\n  endedNow.current = ended;\n'));
  assert.ok(view.includes('    terminal.attachCustomKeyEventHandler((event) => terminalTakesKey(endedNow.current, event.key));\n'));
});
