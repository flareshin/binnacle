import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { ChatItem } from '../src/shared/chat.ts';
import { dockBadgeRefresher } from '../src/main/dockBadge.ts';

const OPEN_QUESTION: ChatItem = { kind: 'question', id: 'q1', questions: [], resolution: null };
const MAIN_DIR = path.join(import.meta.dirname, '../src/main');
const MAIN_SOURCE = readFileSync(path.join(MAIN_DIR, 'index.ts'), 'utf8');

test('the badge is set to the waiting count, only when it changes, and cleared when nothing waits', () => {
  let queue = 1;
  let chats: ChatItem[][] = [[OPEN_QUESTION]];
  const set: string[] = [];
  const refresh = dockBadgeRefresher({ queueLength: () => queue, liveChatItems: () => chats, terminalsAsking: () => 0, setBadge: (text) => set.push(text) });
  refresh();
  refresh();
  assert.deepEqual(set, ['2']);
  chats = [];
  refresh();
  queue = 0;
  refresh();
  assert.deepEqual(set, ['2', '1', '']);
});

test('main sets the Dock badge in one place, from the approval queue and the live chats only', () => {
  const setters = readdirSync(MAIN_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) => (readFileSync(path.join(MAIN_DIR, file), 'utf8').match(/\.setBadge\(/g) ?? []).map(() => file));
  assert.deepEqual(setters, ['index.ts']);
  assert.match(MAIN_SOURCE, /setBadge: \(text\) => app\.dock\?\.setBadge\(text\)/);
  assert.match(MAIN_SOURCE, /queueLength: \(\) => gate\?\.snapshot\(\)\.queue\.length \?\? 0/);
  assert.match(MAIN_SOURCE, /liveChatItems: \(\) => sessions\.views\(\)\.filter\(\(view\) => isTranscriptKind\(view\.kind\) && sessions\.isRunning\(view\.id\)\)\.map\(\(view\) => sessions\.chatItems\(view\.id\)\)/);
});

test('the badge is refreshed when a card arrives or is answered, a session changes state, the gate changes or the app changes', () => {
  assert.match(MAIN_SOURCE, /if \(item\.kind === 'permission' \|\| item\.kind === 'question'\) refreshDockBadge\(\);/);
  const stateHandler = MAIN_SOURCE.slice(MAIN_SOURCE.indexOf('      state: (sessionId, state) => {'));
  assert.match(stateHandler.slice(0, stateHandler.indexOf('\n      },\n')), /refreshDockBadge\(\);/);
  assert.match(MAIN_SOURCE, /const notifyChanged = \(\) => \{\n\s+currentWindow\(\)\?\.webContents\.send\(EVENT_CHANNELS\.appChanged\);\n\s+refreshDockBadge\(\);\n\s+showShownWorktree\(\);\n\s+\};/);
  assert.match(MAIN_SOURCE, /notifyChanged: \(\) => \{\n\s+currentWindow\(\)\?\.webContents\.send\(EVENT_CHANNELS\.gateChanged\);\n\s+refreshDockBadge\(\);\n\s+\},/);
});
