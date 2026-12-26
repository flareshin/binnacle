import assert from 'node:assert/strict';
import test from 'node:test';
import { TerminalActivity, KEYSTROKE_ECHO_MS, WAITING_AFTER_SILENCE_MS, isOnlyTerminalReports } from '../src/main/activity.ts';

test('the thresholds are 3 s of silence and a 300 ms keystroke echo window', () => {
  assert.equal(WAITING_AFTER_SILENCE_MS, 3000);
  assert.equal(KEYSTROKE_ECHO_MS, 300);
});

test('a session starts, works on output and is estimated waiting after 3 s of silence', () => {
  const activity = new TerminalActivity();
  assert.equal(activity.stateAt(0).phase, 'starting');
  activity.noteOutput(1000);
  assert.equal(activity.stateAt(1000).phase, 'working');
  assert.equal(activity.stateAt(3999).phase, 'working');
  assert.equal(activity.stateAt(4000).phase, 'waiting');
  activity.noteOutput(5000);
  assert.equal(activity.stateAt(5000).phase, 'working');
});

test('output within 300 ms of a keystroke is echo and keeps the session waiting', () => {
  const activity = new TerminalActivity();
  activity.noteOutput(0);
  assert.equal(activity.stateAt(3000).phase, 'waiting');
  activity.noteWritten('y', 10_000);
  activity.noteOutput(10_050);
  activity.noteOutput(10_300);
  assert.equal(activity.stateAt(10_300).phase, 'waiting');
  activity.noteOutput(10_301);
  assert.equal(activity.stateAt(10_301).phase, 'working');
});

test('replies xterm sends by itself are not owner typing: mode, device and cursor reports, focus in and out, DCS and OSC answers', () => {
  const ESC = '\u001b';
  const reports = [`${ESC}[?2026;2$y`, `${ESC}[?1;2c`, `${ESC}[>0;276;0c`, `${ESC}[12;40R`, `${ESC}[0n`, `${ESC}[8;24;80t`, `${ESC}[?6c`, `${ESC}[?1u`, `${ESC}[I`, `${ESC}[O`, `${ESC}P>|xterm.js(6.0.0)${ESC}\\`, `${ESC}]11;rgb:0000/0000/0000\u0007`];
  for (const report of reports) assert.equal(isOnlyTerminalReports(report), true, JSON.stringify(report));
  assert.equal(isOnlyTerminalReports(reports.join('')), true);
  for (const typed of ['y', '\r', `${ESC}[A`, `${ESC}[3~`, `${ESC}`, `${ESC}[97u`, `${ESC}[I` + 'ls', '']) assert.equal(isOnlyTerminalReports(typed), false, JSON.stringify(typed));

  const activity = new TerminalActivity();
  activity.noteWritten(`${ESC}[?2026;2$y`, 0);
  activity.noteWritten(`${ESC}[O`, 1);
  assert.equal(activity.ownerTyped(), false);
  activity.noteWritten('fix the bug\r', 2);
  assert.equal(activity.ownerTyped(), true);
});

const ASK = { kind: 'asks', call: 'Bash npm test' } as const;
const FINISHED = { phase: 'waiting', estimated: false } as const;
const ASKING = { ...FINISHED, decision: true } as const;

test('once claude reports a turn, silence does not end it and output does not restart it', () => {
  const activity = new TerminalActivity();
  activity.noteOutput(0);
  activity.noteEvent({ kind: 'turn_started' });
  assert.deepEqual(activity.stateAt(600_000), { phase: 'working' });
  activity.noteEvent({ kind: 'turn_ended' });
  activity.noteOutput(600_001);
  assert.deepEqual(activity.stateAt(600_001), FINISHED);
});

test('a permission request waits for a decision until that call is done; another call or a subagent call finishing meanwhile does not end it', () => {
  const activity = new TerminalActivity();
  activity.noteEvent({ kind: 'turn_started' });
  activity.noteEvent(ASK);
  activity.noteEvent({ kind: 'tool_done', call: 'Read a.ts', mainThread: true });
  activity.noteEvent({ kind: 'tool_done', call: 'Read b.ts', mainThread: false });
  assert.deepEqual(activity.stateAt(0), ASKING);
  activity.noteEvent({ kind: 'tool_done', call: ASK.call, mainThread: true });
  assert.deepEqual(activity.stateAt(0), { phase: 'working' });
});

test('a key pressed on a permission request may have answered it, so the state is estimated until claude reports again', () => {
  const activity = new TerminalActivity();
  activity.noteEvent(ASK);
  activity.noteWritten('\u001b[I', 0);
  assert.deepEqual(activity.stateAt(0), ASKING);
  activity.noteWritten('1', 1000);
  activity.noteOutput(2000);
  assert.deepEqual(activity.stateAt(2000), { phase: 'working' });
  assert.deepEqual(activity.stateAt(5000), { phase: 'waiting', estimated: true });
  activity.noteEvent({ kind: 'tool_done', call: ASK.call, mainThread: true });
  assert.deepEqual(activity.stateAt(9000), { phase: 'working' });
});

test('Esc or Ctrl-C in a running turn may have interrupted it, which claude does not report as a finished turn; other typing leaves it working', () => {
  for (const key of ['\u001b', '\u0003']) {
    const activity = new TerminalActivity();
    activity.noteOutput(0);
    activity.noteEvent({ kind: 'turn_started' });
    activity.noteWritten('next message', 1000);
    assert.deepEqual(activity.stateAt(10_000), { phase: 'working' });
    activity.noteWritten(key, 10_000);
    assert.deepEqual(activity.stateAt(10_000), { phase: 'waiting', estimated: true });
  }
});

test('a subagent call that finishes after the turn leaves the turn finished; a main thread call means claude went on', () => {
  const activity = new TerminalActivity();
  activity.noteEvent({ kind: 'turn_ended' });
  activity.noteEvent({ kind: 'tool_done', call: 'x', mainThread: false });
  assert.deepEqual(activity.stateAt(0), FINISHED);
  activity.noteEvent({ kind: 'tool_done', call: 'y', mainThread: true });
  assert.deepEqual(activity.stateAt(0), { phase: 'working' });
});
