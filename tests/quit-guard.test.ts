import assert from 'node:assert/strict';
import test from 'node:test';
import { beforeQuitHandler } from '../src/main/quitGuard.ts';

function quitEvent() {
  let prevented = false;
  return { event: { preventDefault: () => (prevented = true) }, prevented: () => prevented };
}

test('repeated quit requests close the sessions once and quit once they are closed', async () => {
  let closes = 0;
  const exits: number[] = [];
  let finishClose!: () => void;
  const handler = beforeQuitHandler({
    closeAll: () => {
      closes++;
      return new Promise<void>((resolve) => (finishClose = resolve));
    },
    exit: (code) => exits.push(code),
    log: () => {},
    now: () => 0,
  });
  const first = quitEvent();
  const second = quitEvent();
  handler(first.event);
  handler(second.event);
  assert.equal(first.prevented(), true);
  assert.equal(second.prevented(), true);
  assert.equal(closes, 1);
  assert.deepEqual(exits, []);

  finishClose();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(exits, [0]);
  const after = quitEvent();
  handler(after.event);
  assert.equal(after.prevented(), false);
  assert.equal(closes, 1);
});

test('a failing close is logged and the app still exits, with the close time logged', async () => {
  const logged: Array<[string, Record<string, unknown> | undefined]> = [];
  const exits: number[] = [];
  let clock = 1000;
  const handler = beforeQuitHandler({
    closeAll: () => {
      clock += 250;
      return Promise.reject(new Error('ps failed'));
    },
    exit: (code) => exits.push(code),
    log: (event, fields) => logged.push([event, fields]),
    now: () => clock,
  });
  handler(quitEvent().event);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(exits, [0]);
  assert.deepEqual(logged, [
    ['app.quit_requested', undefined],
    ['app.close_failed', { message: 'ps failed' }],
    ['app.sessions_closed', { closeMs: 250 }],
  ]);
});
