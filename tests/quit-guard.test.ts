import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { quitGuard, quitPrompt, sessionsToAskAbout, type QuitGuardDeps } from '../src/main/quitGuard.ts';

function beforeQuitHandler(deps: Pick<QuitGuardDeps, 'closeAll' | 'beforeExit' | 'exit' | 'log' | 'now'>) {
  return quitGuard({ sessionsToEnd: () => 0, askToQuit: () => Promise.reject(new Error('not asked')), requestQuit: () => {}, ...deps }).beforeQuit;
}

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

async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setImmediate(resolve));
}

test('the step before exit runs after the sessions are closed and before the exit, once, and a quit during it is held', async () => {
  const steps: string[] = [];
  let finishStep!: () => void;
  const handler = beforeQuitHandler({
    closeAll: async () => void steps.push('close'),
    beforeExit: (sessionsClosed) => {
      steps.push(`before exit, closed ${sessionsClosed}`);
      return new Promise<void>((resolve) => (finishStep = resolve));
    },
    exit: (code) => steps.push(`exit ${code}`),
    log: (event) => steps.push(event),
    now: () => 0,
  });
  handler(quitEvent().event);
  await settle();
  assert.deepEqual(steps, ['app.quit_requested', 'close', 'app.sessions_closed', 'before exit, closed true']);
  const during = quitEvent();
  handler(during.event);
  assert.equal(during.prevented(), true);

  finishStep();
  await settle();
  assert.deepEqual(steps, ['app.quit_requested', 'close', 'app.sessions_closed', 'before exit, closed true', 'exit 0']);
});

test('a failing step before exit is logged and the app still exits', async () => {
  const logged: Array<[string, Record<string, unknown> | undefined]> = [];
  const exits: number[] = [];
  const handler = beforeQuitHandler({
    closeAll: async () => undefined,
    beforeExit: () => Promise.reject(new Error('rename failed')),
    exit: (code) => exits.push(code),
    log: (event, fields) => logged.push([event, fields]),
    now: () => 0,
  });
  handler(quitEvent().event);
  await settle();
  assert.deepEqual(exits, [0]);
  assert.deepEqual(logged, [
    ['app.quit_requested', undefined],
    ['app.sessions_closed', { closeMs: 0 }],
    ['app.before_exit_failed', { message: 'rename failed' }],
  ]);
});

test('when closing the sessions failed, the step before exit is told so and the app still exits', async () => {
  const told: boolean[] = [];
  const exits: number[] = [];
  const handler = beforeQuitHandler({
    closeAll: () => Promise.reject(new Error('kill failed')),
    beforeExit: async (sessionsClosed) => void told.push(sessionsClosed),
    exit: (code) => exits.push(code),
    log: () => {},
    now: () => 0,
  });
  handler(quitEvent().event);
  await settle();
  assert.deepEqual(told, [false]);
  assert.deepEqual(exits, [0]);
});

function askingGuard(liveSessions: { count: number }) {
  const steps: string[] = [];
  const answers: Array<(quit: boolean) => void> = [];
  const guard = quitGuard({
    sessionsToEnd: () => liveSessions.count,
    askToQuit: (sessions) => {
      steps.push(`ask ${sessions}`);
      return new Promise<boolean>((resolve) => answers.push(resolve));
    },
    requestQuit: () => {
      steps.push('quit requested');
      guard.beforeQuit(quitEvent().event);
    },
    whenQuitting: () => steps.push('stop polling'),
    closeAll: async () => void steps.push('close'),
    exit: (code) => steps.push(`exit ${code}`),
    log: () => {},
    now: () => 0,
  });
  return { guard, steps, answers };
}

test('with a live session a quit asks first, and Cancel closes nothing, stops nothing and leaves the next quit to ask again', async () => {
  const { guard, steps, answers } = askingGuard({ count: 2 });
  const first = quitEvent();
  guard.beforeQuit(first.event);
  assert.equal(first.prevented(), true);
  assert.deepEqual(steps, ['ask 2']);

  answers[0]!(false);
  await settle();
  assert.deepEqual(steps, ['ask 2']);

  guard.beforeQuit(quitEvent().event);
  assert.deepEqual(steps, ['ask 2', 'ask 2']);
  answers[1]!(true);
  await settle();
  assert.deepEqual(steps, ['ask 2', 'ask 2', 'stop polling', 'close', 'exit 0']);
});

test('quit requests while the question is open show no second question', async () => {
  const { guard, steps, answers } = askingGuard({ count: 1 });
  guard.beforeQuit(quitEvent().event);
  const again = quitEvent();
  guard.beforeQuit(again.event);
  const closing = quitEvent();
  guard.windowClose(closing.event);
  assert.equal(again.prevented(), true);
  assert.equal(closing.prevented(), true);
  assert.deepEqual(steps, ['ask 1', 'quit requested']);
  answers[0]!(true);
  await settle();
  assert.deepEqual(steps, ['ask 1', 'quit requested', 'stop polling', 'close', 'exit 0']);
  assert.equal(answers.length, 1);
});

test('closing the window with a live session keeps the window and asks once through the quit; Cancel leaves the window open', async () => {
  const { guard, steps, answers } = askingGuard({ count: 1 });
  const close = quitEvent();
  guard.windowClose(close.event);
  assert.equal(close.prevented(), true);
  assert.deepEqual(steps, ['quit requested', 'ask 1']);
  answers[0]!(false);
  await settle();
  assert.deepEqual(steps, ['quit requested', 'ask 1']);
});

test('with no live session nothing is asked: the window closes and the quit closes sessions and exits', async () => {
  const { guard, steps } = askingGuard({ count: 0 });
  const close = quitEvent();
  guard.windowClose(close.event);
  assert.equal(close.prevented(), false);
  guard.beforeQuit(quitEvent().event);
  await settle();
  assert.deepEqual(steps, ['stop polling', 'close', 'exit 0']);
  const afterExit = quitEvent();
  guard.windowClose(afterExit.event);
  assert.equal(afterExit.prevented(), false);
});

test('a question that fails to show keeps the app open', async () => {
  const exits: number[] = [];
  const logged: string[] = [];
  const guard = quitGuard({
    sessionsToEnd: () => 1,
    askToQuit: () => Promise.reject(new Error('no window')),
    requestQuit: () => {},
    closeAll: async () => undefined,
    exit: (code) => exits.push(code),
    log: (event) => logged.push(event),
    now: () => 0,
  });
  guard.beforeQuit(quitEvent().event);
  await settle();
  assert.deepEqual(exits, []);
  assert.deepEqual(logged, ['app.quit_requested', 'app.quit_asked', 'app.quit_ask_failed', 'app.quit_cancelled']);
});

test('Restart to Update and an unattended smoke run are not asked; otherwise the count is the live sessions', () => {
  assert.equal(sessionsToAskAbout({ liveSessions: 3, installRequested: false, unattended: false }), 3);
  assert.equal(sessionsToAskAbout({ liveSessions: 3, installRequested: true, unattended: false }), 0);
  assert.equal(sessionsToAskAbout({ liveSessions: 3, installRequested: false, unattended: true }), 0);
  assert.equal(sessionsToAskAbout({ liveSessions: 0, installRequested: false, unattended: false }), 0);
});

test('the question says how many running sessions stop, with Quit and Cancel', () => {
  assert.deepEqual(quitPrompt(1, 0), {
    type: 'warning',
    buttons: ['Quit', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    message: 'Quit binnacle?',
    detail: '1 running session will stop. A Chat or Agent Terminal tab comes back ended and read-only at the next launch.',
  });
  assert.equal(quitPrompt(3, 1).detail, '3 running sessions will stop. A Chat or Agent Terminal tab comes back ended and read-only at the next launch; a Shell tab does not come back.');
});

test('the question names only the kinds of tab that run: only Shell tabs, none, or both', () => {
  assert.equal(quitPrompt(2, 2).detail, '2 running sessions will stop. A Shell tab does not come back.');
  assert.equal(quitPrompt(2, 0).detail, '2 running sessions will stop. A Chat or Agent Terminal tab comes back ended and read-only at the next launch.');
  assert.equal(quitPrompt(2, 1).detail, '2 running sessions will stop. A Chat or Agent Terminal tab comes back ended and read-only at the next launch; a Shell tab does not come back.');
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes('    askToQuit: (count) => askToQuit(currentWindow(), count, sessions.liveCount(\'shell\')),\n'));
  assert.ok(main.includes('async function askToQuit(window: BrowserWindow | null, sessions: number, shells: number): Promise<boolean> {\n  const prompt = quitPrompt(sessions, shells);\n'));
});

test('main routes every quit and the window close through one guard and stops the gate poll and the painter only when the quit goes ahead', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(main, /app\.on\('before-quit', guard\.beforeQuit\);\n\s+currentWindow\(\)\?\.on\('close', guard\.windowClose\);/);
  assert.match(main, /whenQuitting: \(\) => \{\n\s+gate\.stop\(\);\n\s+stopPainter\(\);\n\s+\}/);
  assert.match(main, /sessionsToAskAbout\(\{ liveSessions: sessions\.liveCount\(\), installRequested: updates\.installRequested\(\), unattended \}\)/);
  assert.match(main, /const unattended = smoke !== null && SMOKE_PATH_ENABLED;/);
  assert.equal(main.match(/app\.on\('before-quit'/g)?.length, 1);
});
