import assert from 'node:assert/strict';
import test from 'node:test';
import { ActivityEstimate, KEYSTROKE_ECHO_MS, WAITING_AFTER_SILENCE_MS, isOnlyTerminalReports } from '../src/main/activity.ts';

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

test('replies xterm sends by itself are not owner typing: mode, device and cursor reports, focus in and out, DCS and OSC answers', () => {
  const ESC = '\u001b';
  const reports = [`${ESC}[?2026;2$y`, `${ESC}[?1;2c`, `${ESC}[>0;276;0c`, `${ESC}[12;40R`, `${ESC}[0n`, `${ESC}[8;24;80t`, `${ESC}[?6c`, `${ESC}[?1u`, `${ESC}[I`, `${ESC}[O`, `${ESC}P>|xterm.js(6.0.0)${ESC}\\`, `${ESC}]11;rgb:0000/0000/0000\u0007`];
  for (const report of reports) assert.equal(isOnlyTerminalReports(report), true, JSON.stringify(report));
  assert.equal(isOnlyTerminalReports(reports.join('')), true);
  for (const typed of ['y', '\r', `${ESC}[A`, `${ESC}[3~`, `${ESC}`, `${ESC}[97u`, `${ESC}[I` + 'ls', '']) assert.equal(isOnlyTerminalReports(typed), false, JSON.stringify(typed));

  const activity = new ActivityEstimate();
  activity.noteWritten(`${ESC}[?2026;2$y`, 0);
  activity.noteWritten(`${ESC}[O`, 1);
  assert.equal(activity.ownerTyped(), false);
  activity.noteWritten('fix the bug\r', 2);
  assert.equal(activity.ownerTyped(), true);
});
