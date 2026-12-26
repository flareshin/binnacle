import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CODEX_ASKING_REFUSAL, CODEX_BUSY_REFUSAL, CODEX_IMAGE_REFUSAL, CODEX_LIMITS_TEXT, codexSendRefusal, composerPlaceholder, showsStop, workingText } from '../src/renderer/chat/chatView.ts';
import { startSessionOfKind } from '../src/renderer/state/newTask.ts';
import type { ChatItem } from '../src/shared/chat.ts';
import { isTranscriptKind } from '../src/shared/ipc.ts';

const CHAT_VIEW = readFileSync(new URL('../src/renderer/chat/ChatView.tsx', import.meta.url), 'utf8');
const APP = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
const SESSION_AREA = readFileSync(new URL('../src/renderer/components/SessionArea.tsx', import.meta.url), 'utf8');

test('a Codex chat refuses a message while Codex answers and says why; a claude chat never does, since it queues', () => {
  assert.equal(codexSendRefusal('codex', 'working', []), CODEX_BUSY_REFUSAL);
  assert.equal(codexSendRefusal('codex', 'waiting', []), null);
  assert.equal(codexSendRefusal('claude', 'working', []), null);
  assert.match(CHAT_VIEW, /const busy = codexSendRefusal\(agent, state\.phase, items\);\n    if \(busy !== null\) \{\n      setSendError\(busy\);\n      return;\n    \}\n    sendingRef\.current = true;/);
});

test('while a Codex request waits for the owner its turn is still running: a message is refused and Stop stays; a claude chat queues as before', () => {
  const open: ChatItem = { kind: 'permission', id: 'p', tool: 'Shell', target: 'touch x', detail: null, input: '{}', allowSession: false, denyOnly: 'why', resolution: null };
  const denied: ChatItem = { ...open, resolution: 'deny' };
  assert.equal(codexSendRefusal('codex', 'waiting', [open]), CODEX_ASKING_REFUSAL);
  assert.equal(codexSendRefusal('codex', 'waiting', [denied]), null);
  assert.equal(codexSendRefusal('claude', 'waiting', [open]), null);
  assert.equal(showsStop('codex', 'waiting', [open]), true);
  assert.equal(showsStop('codex', 'waiting', [denied]), false);
  assert.equal(showsStop('claude', 'waiting', [open]), false);
  assert.equal(showsStop('claude', 'working', []), true);
  assert.match(CHAT_VIEW, /\{showsStop\(agent, state\.phase, items\) && \(\n\s+<button type="button" className="btn-ui" onClick=\{\(\) => void api\.chatStop\(sessionId\)\}>/);
});

test('a Codex chat attaches no image and says so; its footer states its limits in place of the model controls', () => {
  assert.equal(CODEX_IMAGE_REFUSAL, 'Not attached: Codex Chat takes text only.');
  assert.match(CHAT_VIEW, /const attachPasted = async \(files: File\[\]\) => \{\n    if \(agent === 'codex'\) \{\n      setSendError\(CODEX_IMAGE_REFUSAL\);\n      return;\n    \}/);
  assert.equal(CODEX_LIMITS_TEXT, 'Codex · Read-only requested · No MCP servers');
  assert.match(CHAT_VIEW, /\{agent === 'codex' \? <span className="chat-meta">Text only<\/span> : <ChatControlsBar api=\{api\} sessionId=\{sessionId\} controls=\{controls\} \/>\}/);
  assert.match(CHAT_VIEW, /\{agent === 'codex' \? CODEX_LIMITS_TEXT : AUTH_NOT_READ_TEXT\}/);
});

test('the working line and the composer hint name the agent; Codex is offered no slash commands', () => {
  assert.equal(workingText('claude'), 'claude is working');
  assert.equal(workingText('codex'), 'codex is working');
  assert.equal(composerPlaceholder('claude'), 'Message… (/ for commands, @ for files)');
  assert.equal(composerPlaceholder('codex'), 'Message Codex… (@ for files)');
});

test('chat and codex sessions are drawn as chats; terminal and shell are not', () => {
  assert.deepEqual((['terminal', 'chat', 'shell', 'codex'] as const).map(isTranscriptKind), [false, true, false, true]);
});

test('each kind starts through its own call: chat and codex take the worktree alone, terminal and shell take a size and their kind', async () => {
  const calls: string[] = [];
  const result = { ok: false as const, error: 'x' };
  const api = {
    createChat: async (worktreeId: string) => (calls.push(`chat ${worktreeId}`), result),
    createCodexChat: async (worktreeId: string) => (calls.push(`codex ${worktreeId}`), result),
    createSession: async (worktreeId: string, cols: number, rows: number, kind?: string) => (calls.push(`session ${worktreeId} ${cols}x${rows} ${kind}`), result),
  };
  for (const kind of ['chat', 'codex', 'terminal', 'shell'] as const) await startSessionOfKind(api, 'w1', kind, { cols: 80, rows: 24 });
  assert.deepEqual(calls, ['chat w1', 'codex w1', 'session w1 80x24 terminal', 'session w1 80x24 shell']);
});

test('the New Codex Chat menu command reaches the session area, which starts a codex session without measuring a terminal', () => {
  assert.match(APP, /else if \(command === 'new-codex-chat'\) setNewCodexSignal\(\(count\) => count \+ 1\);/);
  assert.match(APP, /newCodexSignal=\{newCodexSignal\}/);
  assert.match(SESSION_AREA, /useEffect\(\(\) => \{\n    if \(props\.newCodexSignal > 0\) createFromShortcut\('codex'\);\n  \}, \[props\.newCodexSignal\]\);/);
  assert.match(SESSION_AREA, /if \(isTranscriptKind\(session\.kind\)\) \{\n            return <ChatView key=\{session\.id\} api=\{api\} sessionId=\{session\.id\} agent=\{session\.kind === 'codex' \? 'codex' : 'claude'\} /);
  assert.match(SESSION_AREA, /draftNote=\{props\.draftNote\?\.sessionId === session\.id \? props\.draftNote : null\}/);
  assert.match(SESSION_AREA, /const measured = !isTranscriptKind\(kind\) && measureRef\.current \? measureTerminalSize\(/);
});

test('each snapshot fetches the items of chat and codex tabs alike, and the composer takes its hint from the agent', () => {
  assert.match(APP, /for \(const session of latest\.sessions\.filter\(\(candidate\) => isTranscriptKind\(candidate\.kind\)\)\) \{\n          void api\.chatItems\(session\.id\)/);
  assert.match(CHAT_VIEW, /placeholder=\{composerPlaceholder\(agent\)\}/);
});
