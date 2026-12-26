import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import type { CloseHold, SessionState } from '../src/shared/ipc.ts';
import type { TickTimer } from '../src/renderer/chat/chatView.ts';
import { readShellHolds, rereadShellHold } from '../src/renderer/state/shellHoldReread.ts';
import { closeTabReasonAfterReread, closeTabReasonShown, closeTabText, SHELL_AT_PROMPT, SHELL_ENDED, stoppingSessionText } from '../src/renderer/state/sheetText.ts';
import { closeTabWarning, dockBadgeText, isAwaitingOwner, ownerWaitingCount } from '../src/shared/ownerAttention.ts';

const OPEN_PERMISSION: ChatItem = { kind: 'permission', id: 'p1', tool: 'Bash', target: 'npm test', detail: null, input: '{}', allowSession: true, resolution: null };
const ANSWERED_PERMISSION: ChatItem = { ...OPEN_PERMISSION, resolution: 'allow_once' };
const OPEN_QUESTION: ChatItem = { kind: 'question', id: 'q1', questions: [], resolution: null };
const MESSAGE: ChatItem = { kind: 'message', id: 'm1', author: 'Claude', text: 'done' };

const WORKING: SessionState = { phase: 'working' };
const WAITING: SessionState = { phase: 'waiting', estimated: false };
const ENDED: SessionState = { phase: 'ended', exitCode: 0 };

test('a permission card or question with no answer yet is waiting on the owner; an answered one or a message is not', () => {
  assert.equal(isAwaitingOwner(OPEN_PERMISSION), true);
  assert.equal(isAwaitingOwner(OPEN_QUESTION), true);
  assert.equal(isAwaitingOwner(ANSWERED_PERMISSION), false);
  assert.equal(isAwaitingOwner({ ...OPEN_QUESTION, resolution: { kind: 'answered', answer: 'yes' } }), false);
  assert.equal(isAwaitingOwner({ ...OPEN_QUESTION, resolution: { kind: 'cancelled' } }), false);
  assert.equal(isAwaitingOwner(MESSAGE), false);
});

test('closing a tab asks first while its session works or waits on a card, and not when it is idle at the prompt or ended', () => {
  assert.equal(closeTabWarning(WORKING, []), 'working');
  assert.equal(closeTabWarning(WORKING, [OPEN_PERMISSION]), 'working');
  assert.equal(closeTabWarning(WAITING, [MESSAGE, OPEN_PERMISSION]), 'awaiting_owner');
  assert.equal(closeTabWarning(WAITING, [OPEN_QUESTION]), 'awaiting_owner');
  assert.equal(closeTabWarning(WAITING, [ANSWERED_PERMISSION, MESSAGE]), null);
  assert.equal(closeTabWarning({ phase: 'waiting', estimated: true }, []), null);
  assert.equal(closeTabWarning({ phase: 'waiting', estimated: false, decision: true }, []), 'awaiting_owner');
  assert.equal(closeTabWarning(ENDED, [OPEN_PERMISSION]), null);
  assert.equal(closeTabWarning({ phase: 'starting' }, []), null);
});

test('the Dock count is the approval queue plus each session with an unanswered card, counted once per session', () => {
  assert.equal(ownerWaitingCount(0, [], 0), 0);
  assert.equal(ownerWaitingCount(2, [], 0), 2);
  assert.equal(ownerWaitingCount(1, [[OPEN_PERMISSION, OPEN_QUESTION], [MESSAGE], [ANSWERED_PERMISSION, OPEN_QUESTION]], 0), 3);
  assert.equal(ownerWaitingCount(1, [[OPEN_QUESTION]], 2), 4);
});

test('the Dock badge shows the count and is cleared at zero', () => {
  assert.equal(dockBadgeText(0), '');
  assert.equal(dockBadgeText(3), '3');
  assert.equal(dockBadgeText(-1), '');
});

test('the tab close button and Close Tab both go through the one close request in the window', () => {
  const app = readFileSync(path.join(import.meta.dirname, '../src/renderer/App.tsx'), 'utf8');
  assert.match(app, /onCloseSession=\{requestCloseTab\}/);
  assert.ok(app.includes("    else if (command === 'close-tab') {\n      const target = closeTabTarget(gateRegionsDrawn(gateInColumn, gateExpanded).includes('overlay-panel'), activeSessionId);\n      if (target === 'overlay-panel') setGateExpanded(false);\n      else if (target === 'tab' && activeSessionId !== null) requestCloseTab(activeSessionId);\n    }"));
  assert.ok(app.includes("    const fromContent = focusIsInContentOf(session.id);\n    const warning = closeTabWarning(session.state, chatItems[session.id] ?? []);\n    if (warning !== null) setSheet({ kind: 'closeTab', session, reason: warning, fromContent });\n    else if (session.kind === 'shell') void closeUnlessHeld(session, fromContent);\n    else void closeSession(session.id, fromContent);\n"));
  assert.ok(app.includes("    const closeAnswer = await api.closeSession(session.id, false);\n    if (!closeAnswer.closed) {\n      if (sessionsNow.current.some((open) => open.id === session.id)) setSheet((shown) => shown ?? { kind: 'closeTab', session, reason: closeAnswer.hold, fromContent });\n      return;\n    }\n    if (fromContent) setClosedFromContent(session.id);\n    forgetSession(session.id);\n"));
  const main = readFileSync(path.join(import.meta.dirname, '../src/main/index.ts'), 'utf8');
  assert.ok(main.includes("import { listProcessMemory, osProcessControl, readForeground } from './processControl.ts';"));
  assert.ok(main.includes('    {\n      spawnPty: spawnNodePty,\n      killTree,\n      readForeground,\n'));
  const preload = readFileSync(path.join(import.meta.dirname, '../src/preload/index.ts'), 'utf8');
  assert.ok(preload.includes('  closeSession: (sessionId, confirmed) => ipcRenderer.invoke(INVOKE_CHANNELS.closeSession, sessionId, confirmed),\n'));
  const startup = readFileSync(path.join(import.meta.dirname, '../src/main/startup.ts'), 'utf8');
  assert.ok(startup.includes('    closeSession: async (sessionId, confirmed) => (await ready()).controller.closeSession(sessionId, confirmed),\n'));
  assert.ok(preload.includes('  sessionHold: (sessionId) => ipcRenderer.invoke(INVOKE_CHANNELS.sessionHold, sessionId),\n'));
  assert.ok(startup.includes('    sessionHold: async (sessionId) => (await ready()).controller.sessionHold(sessionId),\n'));
  const sheets = readFileSync(path.join(import.meta.dirname, '../src/renderer/components/Sheets.tsx'), 'utf8');
  assert.ok(sheets.includes("    if (typeof opened === 'string' || readHold === undefined) return;\n    return rereadShellHold(() => readHold(sessionId), (hold) => setReread(closeTabReasonAfterReread(hold)));\n  }, [sessionId, opened, readHold]);\n"), 'a chat or agent terminal warning is not re-read');
  assert.ok(sheets.includes('  const shown = closeTabReasonShown(useShellHoldReread(session.id, reason, readHold), shellIsOpen);\n'));
  assert.ok(app.includes("          readHold={api.sessionHold}\n          shellIsOpen={sessions.some((session) => session.id === sheet.session.id && session.state.phase === 'open')}\n        />"));
  assert.ok(sheets.includes('      <p className="sheet-text">{closeTabText(session.label, shown)}</p>'));
  assert.ok(app.includes("      forgetSession(sessionId);\n      await api.closeSession(sessionId, true);\n"));
  assert.ok(app.includes("      {sheet?.kind === 'closeTab' && (\n        <CloseTabSheet\n          session={sheet.session}\n          reason={sheet.reason}\n          onClose={() => {\n            setSheet(null);\n            void closeSession(sheet.session.id, sheet.fromContent);\n          }}\n          onDone={closeSheet}\n          readHold={api.sessionHold}\n          shellIsOpen={sessions.some((session) => session.id === sheet.session.id && session.state.phase === 'open')}\n        />\n      )}\n"));
});

test('the close sheet says why it asks and that closing stops the session', () => {
  assert.equal(closeTabText('Chat 2', 'working'), 'Chat 2 is working. Closing the tab stops it.');
  assert.equal(closeTabText('Agent terminal 1', 'awaiting_owner'), 'Agent terminal 1 is waiting for your answer. Closing the tab stops it.');
  assert.equal(closeTabText('Shell 1', { kind: 'running', name: 'sleep', background: 0 }), 'Shell 1 is running sleep. Closing the tab stops it.');
  assert.equal(closeTabText('Shell 1', { kind: 'running', name: 'a\u202eb', background: 0 }), 'Shell 1 is running a[U+202E]b. Closing the tab stops it.');
  assert.equal(closeTabText('Shell 1', { kind: 'running', name: null, background: 0 }), 'Shell 1 is running a command. Closing the tab stops it.');
  assert.equal(closeTabText('Shell 1', { kind: 'running', name: 'sleep', background: 1 }), 'Shell 1 is running sleep and has 1 more command in the background. Closing the tab stops them.');
  assert.equal(closeTabText('Shell 1', { kind: 'running', name: null, background: 3 }), 'Shell 1 is running a command and has 3 more commands in the background. Closing the tab stops them.');
  assert.deepEqual(closeTabReasonAfterReread(null), SHELL_AT_PROMPT);
  assert.deepEqual(closeTabReasonAfterReread({ kind: 'unknown' }), { kind: 'unknown' });
  assert.equal(closeTabText('Shell 1', SHELL_AT_PROMPT), 'Shell 1 is at its prompt now. Nothing is running in it.');
  assert.equal(closeTabText('Shell 1', SHELL_ENDED), 'Shell 1 has ended. Nothing is running in it.');
  const sleeping = { kind: 'running', name: 'sleep', background: 0 } as const;
  assert.deepEqual(closeTabReasonShown(sleeping, true), sleeping);
  assert.deepEqual(closeTabReasonShown(sleeping, false), SHELL_ENDED, 'a shell that exited under the open sheet is not described by its last read');
  assert.deepEqual(closeTabReasonShown(SHELL_AT_PROMPT, false), SHELL_ENDED);
  assert.equal(closeTabReasonShown('working', false), 'working', 'a chat or agent terminal warning is not a shell read');
  assert.equal(closeTabText('Shell 2', { kind: 'unknown' }), 'Shell 2 may be running a command. Closing the tab stops it.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: 'sleep', count: 1, stopped: 0 }), 'Shell 1 has sleep running in the background. Closing the tab stops it.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: 'a\u202eb', count: 1, stopped: 0 }), 'Shell 1 has a[U+202E]b running in the background. Closing the tab stops it.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: null, count: 1, stopped: 0 }), 'Shell 1 has a command running in the background. Closing the tab stops it.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: null, count: 3, stopped: 0 }), 'Shell 1 has 3 commands running in the background. Closing the tab stops them.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: 'sleep', count: 1, stopped: 1 }), 'Shell 1 has sleep stopped in the background. Closing the tab ends it.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: null, count: 1, stopped: 1 }), 'Shell 1 has a command stopped in the background. Closing the tab ends it.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: null, count: 3, stopped: 3 }), 'Shell 1 has 3 stopped commands in the background. Closing the tab ends them.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: null, count: 3, stopped: 1 }), 'Shell 1 has 3 commands in the background, 1 of them stopped. Closing the tab ends them.');
  assert.equal(closeTabText('Shell 1', { kind: 'background', name: 'sleep', count: 2, stopped: 0 }), 'Shell 1 has 2 commands running in the background. Closing the tab stops them.');
});

test('Show Next Tab and Show Previous Tab step through the selected worktree\'s tabs and wrap; Close Tab is not in the palette', () => {
  const app = readFileSync(path.join(import.meta.dirname, '../src/renderer/App.tsx'), 'utf8');
  assert.match(app, /const next = neighborId\(tabs\.map\(\(tab\) => tab\.id\), activeSessionId, command === 'next-tab' \? 1 : -1\);/);
  assert.match(app, /\} else if \(command === 'next-worktree' \|\| command === 'previous-worktree'\) \{/);
  const palette = readFileSync(path.join(import.meta.dirname, '../src/renderer/state/palette.ts'), 'utf8');
  assert.doesNotMatch(palette, /close-tab/);
});

test('the open Close tab sheet asks for the shell hold once a second, one read at a time, and stops when it closes', async () => {
  const ticks: Array<() => void> = [];
  const cleared: unknown[] = [];
  const timer: TickTimer = { set: (run, intervalMs) => (ticks.push(run), intervalMs), clear: (handle) => void cleared.push(handle) };
  const answers: Array<(hold: CloseHold | null) => void> = [];
  const failures: Array<(error: Error) => void> = [];
  const shown: Array<CloseHold | null> = [];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const stop = rereadShellHold(() => new Promise((resolve, reject) => (answers.push(resolve), failures.push(reject))), (hold) => shown.push(hold), timer);
  assert.equal(ticks.length, 1);
  assert.equal(answers.length, 0, 'nothing is read before the first second');

  ticks[0]!();
  ticks[0]!();
  assert.equal(answers.length, 1, 'a tick during a read starts no second read');
  answers[0]!({ kind: 'unknown' });
  await settle();
  assert.deepEqual(shown, [{ kind: 'unknown' }]);

  ticks[0]!();
  failures[1]!(new Error('read failed'));
  await settle();
  assert.deepEqual(shown, [{ kind: 'unknown' }], 'a failed read keeps what was shown');
  ticks[0]!();
  assert.equal(answers.length, 3, 'a failed read does not stop the next one');
  answers[2]!(null);
  await settle();
  assert.deepEqual(shown, [{ kind: 'unknown' }, null]);

  ticks[0]!();
  stop();
  assert.deepEqual(cleared, [1000]);
  answers[3]!({ kind: 'unknown' });
  await settle();
  assert.deepEqual(shown, [{ kind: 'unknown' }, null], 'an answer that lands after the sheet closed is dropped');
});

test('a Remove sheet names what each Shell that stops is running, without the Close tab ending', () => {
  assert.equal(stoppingSessionText('Chat 1', null), 'Chat 1');
  assert.equal(stoppingSessionText('Shell 1', { kind: 'running', name: 'sleep', background: 0 }), 'Shell 1 is running sleep');
  assert.equal(stoppingSessionText('Shell 1', { kind: 'running', name: 'vim', background: 2 }), 'Shell 1 is running vim and has 2 more commands in the background');
  assert.equal(stoppingSessionText('Shell 2', { kind: 'background', name: 'sleep', count: 1, stopped: 1 }), 'Shell 2 has sleep stopped in the background');
  assert.equal(stoppingSessionText('Shell 2', { kind: 'background', name: null, count: 3, stopped: 1 }), 'Shell 2 has 3 commands in the background, 1 of them stopped');
  assert.equal(stoppingSessionText('Shell 3', { kind: 'unknown' }), 'Shell 3 may be running a command');
});

test('the holds of the sessions a Remove sheet lists are read once each; idle, failed and late answers add nothing', async () => {
  const asked: string[] = [];
  const answers = new Map<string, (hold: CloseHold | null) => void>();
  const shown: Array<[string, CloseHold]> = [];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const readHold = (sessionId: string) => {
    asked.push(sessionId);
    if (sessionId === 'fails') return Promise.reject(new Error('read failed'));
    return new Promise<CloseHold | null>((resolve) => answers.set(sessionId, resolve));
  };
  const stop = readShellHolds(['busy', 'idle', 'fails', 'late'], readHold, (sessionId, hold) => shown.push([sessionId, hold]));
  assert.deepEqual(asked, ['busy', 'idle', 'fails', 'late']);
  answers.get('busy')!({ kind: 'running', name: 'sleep', background: 0 });
  answers.get('idle')!(null);
  await settle();
  assert.deepEqual(shown, [['busy', { kind: 'running', name: 'sleep', background: 0 }]]);
  stop();
  answers.get('late')!({ kind: 'unknown' });
  await settle();
  assert.equal(shown.length, 1, 'an answer that lands after the sheet closed is dropped');
  assert.equal(asked.length, 4);
});
