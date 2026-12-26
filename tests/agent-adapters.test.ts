import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { AgentDeps } from '../src/main/agents/agentAdapter.ts';
import { agentAdapters } from '../src/main/agents/agentAdapters.ts';

const BARE: AgentDeps = {
  spawnPty: () => {
    throw new Error('nothing is started here');
  },
  now: () => 0,
  log: () => {},
};

test('each session kind has one adapter, which holds what used to be decided by kind', () => {
  const traits = Object.entries(agentAdapters(BARE)).map(([kind, { name, startState, numbering, offersResume, hangUpFirst, takesOneTurnAtATime }]) => [kind, name, startState.phase, numbering, offersResume, hangUpFirst, takesOneTurnAtATime]);
  assert.deepEqual(traits, [
    ['terminal', 'Agent terminal', 'starting', 'never_reused', true, false, false],
    ['chat', 'Chat', 'starting', 'never_reused', true, false, false],
    ['shell', 'Shell', 'open', 'lowest_free', false, true, false],
    ['codex', 'Codex', 'starting', 'never_reused', true, false, true],
  ]);
});

test('a chat or a Codex chat with no starter says it is not available; a terminal and a Shell always are', () => {
  const { terminal, chat, shell, codex } = agentAdapters(BARE);
  assert.deepEqual([terminal.unavailable(), chat.unavailable(), shell.unavailable(), codex.unavailable()], [null, 'Chat is not available', null, 'Codex is not available']);
});

test('SessionManager names no session kind', () => {
  const source = readFileSync(new URL('../src/main/sessionManager.ts', import.meta.url), 'utf8');
  assert.deepEqual(source.match(/'(?:terminal|chat|shell|codex)'/g), null);
});
