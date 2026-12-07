import assert from 'node:assert/strict';
import test from 'node:test';
import { clampDrawerHeight, drawerMaxPx, layoutMode, neighborId } from '../src/renderer/state/layout.ts';
import { gateBadgeLabel, gateRowValue } from '../src/renderer/state/gateText.ts';
import { GATE_BADGE_CODES } from '../src/renderer/state/viewModel.ts';

test('below 1100 px the gate panel is a rail; below 900 px the sidebar is a rail too', () => {
  assert.equal(layoutMode(1440), 'full');
  assert.equal(layoutMode(1100), 'full');
  assert.equal(layoutMode(1099), 'gate-rail');
  assert.equal(layoutMode(1000), 'gate-rail');
  assert.equal(layoutMode(900), 'gate-rail');
  assert.equal(layoutMode(899), 'compact');
  assert.equal(layoutMode(850), 'compact');
});

test('the diff drawer height stays between 220 px and 45% of the center column', () => {
  assert.equal(clampDrawerHeight(100, 1000), 220);
  assert.equal(clampDrawerHeight(300.4, 1000), 300);
  assert.equal(clampDrawerHeight(900, 1000), 450);
  assert.equal(drawerMaxPx(400), 220);
  assert.equal(clampDrawerHeight(300, 400), 220);
});

test('worktree navigation wraps and starts from an end when nothing is selected', () => {
  const ids = ['w1', 'w2', 'w3'];
  assert.equal(neighborId(ids, 'w2', 1), 'w3');
  assert.equal(neighborId(ids, 'w3', 1), 'w1');
  assert.equal(neighborId(ids, 'w1', -1), 'w3');
  assert.equal(neighborId(ids, null, 1), 'w1');
  assert.equal(neighborId(ids, null, -1), 'w3');
  assert.equal(neighborId([], null, 1), null);
});

test('gate badges read as words for VoiceOver, and every rail code has a label', () => {
  assert.equal(gateBadgeLabel('NEEDS_FIXES'), 'gate: needs fixes');
  assert.equal(gateBadgeLabel('needs approval'), 'gate: needs approval');
  assert.equal(gateBadgeLabel('push-ready*'), 'gate: push-ready');
  assert.equal(gateBadgeLabel(null), 'gate: checking…');
  for (const badge of Object.keys(GATE_BADGE_CODES)) assert.doesNotMatch(gateBadgeLabel(badge as never), /\*|_/);
});

test('keyboard focus draws a 2px sky ring and no rule removes an outline', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /:focus-visible \{\n  outline: 2px solid var\(--sky\);/);
  assert.doesNotMatch(css, /outline:\s*(none|0)\b/);
});

test('the approval queue names each gated worktree whose show could not be read instead of dropping it', async () => {
  const { queueUnreadText } = await import('../src/renderer/state/gateText.ts');
  assert.equal(queueUnreadText({ worktreeId: 'w1', rootRunId: 'rv-20261207T101712Z-f58ac8', detail: 'exit 2: no origin' }, 'feat-login'), 'feat-login rv-20261207T101712Z-f58ac8: keel evidence show could not be read (exit 2: no origin)');
  assert.equal(queueUnreadText({ worktreeId: 'w1', rootRunId: null, detail: 'timed out' }, 'feat-login'), 'feat-login: keel evidence show could not be read (timed out)');
});

test('a modal sheet is centred: the global margin reset would pin it to the top-left corner', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\* \{\n  box-sizing: border-box;\n  margin: 0;/);
  const sheetRule = css.slice(css.indexOf('\ndialog.sheet {'), css.indexOf('}', css.indexOf('\ndialog.sheet {')));
  assert.match(sheetRule, /\n  margin: auto;/);
});

test('a sheet names itself with a level-1 heading, the first heading in a modal', async () => {
  const { readFileSync } = await import('node:fs');
  const sheet = readFileSync(new URL('../src/renderer/components/Sheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /<h1 id=\{titleId\} className="sheet-title">/);
});

test('while keel is being read, a gate panel row shows checking… instead of the last value', () => {
  assert.equal(gateRowValue('PASS', true), 'checking…');
  assert.equal(gateRowValue('PASS', false), 'PASS');
  assert.equal(gateRowValue(null, false), null);
});
