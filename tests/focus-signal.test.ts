import assert from 'node:assert/strict';
import test from 'node:test';
import { FocusSignalTracker } from '../src/renderer/state/focusSignal.ts';

test('a view mounted after an earlier shortcut does not take focus until the shortcut fires again', () => {
  const tracker = new FocusSignalTracker(3);
  assert.equal(tracker.shouldFocus(3, true), false);
  assert.equal(tracker.shouldFocus(4, true), true);
});

test('a visible view takes focus once per shortcut', () => {
  const tracker = new FocusSignalTracker(0);
  assert.equal(tracker.shouldFocus(1, true), true);
  assert.equal(tracker.shouldFocus(1, true), false);
  assert.equal(tracker.shouldFocus(2, true), true);
});

test('becoming visible does not take focus: a shortcut fired while hidden is spent', () => {
  const tracker = new FocusSignalTracker(0);
  assert.equal(tracker.shouldFocus(0, false), false);
  assert.equal(tracker.shouldFocus(0, true), false);
  assert.equal(tracker.shouldFocus(1, false), false);
  assert.equal(tracker.shouldFocus(1, true), false);
});
