import assert from 'node:assert/strict';
import test from 'node:test';
import { ActivityEstimate, KEYSTROKE_ECHO_MS, WAITING_AFTER_SILENCE_MS } from '../src/main/activity.ts';

test('the thresholds are 3 s of silence and a 300 ms keystroke echo window', () => {
  assert.equal(WAITING_AFTER_SILENCE_MS, 3000);
  assert.equal(KEYSTROKE_ECHO_MS, 300);
});

test('a session starts, works on output and is estimated waiting after 3 s of silence', () => {
  const activity = new ActivityEstimate();
  assert.equal(activity.phaseAt(0), 'starting');
  activity.noteOutput(1000);
  assert.equal(activity.phaseAt(1000), 'working');
  assert.equal(activity.phaseAt(3999), 'working');
  assert.equal(activity.phaseAt(4000), 'waiting');
  activity.noteOutput(5000);
  assert.equal(activity.phaseAt(5000), 'working');
});

test('output within 300 ms of a keystroke is echo and keeps the session waiting', () => {
  const activity = new ActivityEstimate();
  activity.noteOutput(0);
  assert.equal(activity.phaseAt(3000), 'waiting');
  activity.noteKeystroke(10_000);
  activity.noteOutput(10_050);
  activity.noteOutput(10_300);
  assert.equal(activity.phaseAt(10_300), 'waiting');
  activity.noteOutput(10_301);
  assert.equal(activity.phaseAt(10_301), 'working');
});
