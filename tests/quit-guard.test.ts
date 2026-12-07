import assert from 'node:assert/strict';
import test from 'node:test';
import { beforeQuitHandler } from '../src/main/quitGuard.ts';

function quitEvent() {
  let prevented = false;
  return { event: { preventDefault: () => (prevented = true) }, prevented: () => prevented };
}

test('repeated quit requests close the sessions once and quit once they are closed', async () => {
  let closes = 0;
  let quits = 0;
  let finishClose!: () => void;
  const handler = beforeQuitHandler({
    closeAll: () => {
      closes++;
      return new Promise<void>((resolve) => (finishClose = resolve));
    },
    quit: () => quits++,
    log: () => {},
  });
  const first = quitEvent();
  const second = quitEvent();
  handler(first.event);
  handler(second.event);
  assert.equal(first.prevented(), true);
  assert.equal(second.prevented(), true);
  assert.equal(closes, 1);
  assert.equal(quits, 0);

  finishClose();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(quits, 1);
  const after = quitEvent();
  handler(after.event);
  assert.equal(after.prevented(), false);
  assert.equal(closes, 1);
});

test('a failing close is logged and the app still quits', async () => {
  const logged: string[] = [];
  let quits = 0;
  const handler = beforeQuitHandler({
    closeAll: () => Promise.reject(new Error('ps failed')),
    quit: () => quits++,
    log: (event) => logged.push(event),
  });
  handler(quitEvent().event);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(quits, 1);
  assert.deepEqual(logged, ['app.quit_requested', 'app.close_failed', 'app.sessions_closed']);
});
