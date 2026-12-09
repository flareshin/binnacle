import assert from 'node:assert/strict';
import test from 'node:test';
import { latestSessionTitleFrom } from '../src/main/sdkSessionTitle.ts';
import { MAX_TITLE_CHARS, readsSessionConfigDir, shownTitle, WorktreeTitleReader, type LatestSessionTitle } from '../src/main/worktreeTitles.ts';

const WORKTREES = [
  { id: 'w1', path: '/repo' },
  { id: 'w2', path: '/repo/.claude/worktrees/modest-bose' },
  { id: 'w3', path: '/repo/.claude/worktrees/no-session' },
];

function reader(latestSessionTitle: LatestSessionTitle, readsConfigDir = true) {
  const logged: Array<[string, Record<string, unknown> | undefined]> = [];
  const titles = new WorktreeTitleReader({ latestSessionTitle, worktrees: () => WORKTREES, promptedChatIdsIn: (worktreeId) => (worktreeId === 'w2' ? ['chat-1'] : []), readsSessionConfigDir: readsConfigDir, log: (event, fields) => logged.push([event, fields]) });
  return { titles, logged };
}

test('each worktree gets the title of its latest Claude session, and a worktree with no session gets none', async () => {
  const byPath: Record<string, string> = { '/repo': '진행상황 확인', '/repo/.claude/worktrees/modest-bose': 'keel 업데이트 연동' };
  const { titles, logged } = reader(async (worktreePath) => byPath[worktreePath] ?? null);
  assert.deepEqual(await titles.read(), { w1: '진행상황 확인', w2: 'keel 업데이트 연동' });
  assert.deepEqual(logged, []);
});

test('the title lookup for a worktree is given the ids of the sessions binnacle itself started there', async () => {
  const asked: Array<[string, readonly string[]]> = [];
  const { titles } = reader(async (worktreePath, promptedChatIds) => {
    asked.push([worktreePath, promptedChatIds]);
    return null;
  });
  await titles.read();
  assert.deepEqual(asked, [
    ['/repo', []],
    ['/repo/.claude/worktrees/modest-bose', ['chat-1']],
    ['/repo/.claude/worktrees/no-session', []],
  ]);
});

test('a session title is shown as one line without control, invisible or direction-override characters, cut at the limit', () => {
  assert.equal(shownTitle('  fix\u0007 the\n\tlogin \u202Eflow\u2066\u200B  '), 'fix the login flow');
  for (const unseen of ['', ' \n ', '\u0000\n \u200F', '\u200B\u2060\u200D', '\u3164', '\u2800', '\u061C\uFEFF', '\u115F\u1160\uFFA0', '\u200D\u200C', '\u{E0067}\u{E0065}']) assert.equal(shownTitle(unseen), null, JSON.stringify(unseen));
  assert.equal(shownTitle('fix\u{E0067}\u{E0065}'), 'fix');
  assert.equal(shownTitle('\u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u0645\u06CC\u200C\u062E'), '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u0645\u06CC\u200C\u062E');
  assert.equal(shownTitle('가'.repeat(MAX_TITLE_CHARS + 5)), `${'가'.repeat(MAX_TITLE_CHARS - 1)}…`);
  assert.equal(shownTitle('😀'.repeat(MAX_TITLE_CHARS)), '😀'.repeat(MAX_TITLE_CHARS));
  assert.equal(shownTitle(`${'a'.repeat(MAX_TITLE_CHARS - 2)}🇰🇷🇰🇷🇰🇷`), `${'a'.repeat(MAX_TITLE_CHARS - 2)}🇰🇷…`);
});

test('a session title cannot carry the marks binnacle uses for signed, waiting, failed and working states', () => {
  assert.equal(shownTitle('\u26BF approval recorded \u25CF\u25B2\u25CC'), 'approval recorded');
});

test('a session title cannot carry the unseen mark either', () => {
  assert.equal(shownTitle('\u25C6 done, look here'), 'done, look here');
});

interface StoredSession {
  sessionId: string;
  summary: string;
  lastModified: number;
  programmatic: boolean;
}

function stored(sessions: StoredSession[]) {
  const asked: unknown[] = [];
  const latest = latestSessionTitleFrom({
    newestInteractive: async (options) => {
      asked.push(options);
      return sessions.filter((session) => !session.programmatic).sort((a, b) => b.lastModified - a.lastModified).slice(0, options.limit);
    },
    byId: async (sessionId, options) => {
      asked.push([sessionId, options]);
      return sessions.find((session) => session.sessionId === sessionId);
    },
  });
  return { asked, latest };
}

const TERMINAL: StoredSession = { sessionId: 'term-1', summary: 'terminal topic', lastModified: 200, programmatic: false };
const OLD_CHAT: StoredSession = { sessionId: 'chat-0', summary: 'old chat topic', lastModified: 100, programmatic: true };
const OWN_CHAT: StoredSession = { sessionId: 'chat-1', summary: 'chat topic', lastModified: 300, programmatic: true };
const SCRIPTED: StoredSession = { sessionId: 'script-1', summary: 'reviewer prompt', lastModified: 400, programmatic: true };

test('with no Chat of its own, binnacle asks once for the newest interactive session of that folder alone', async () => {
  const { asked, latest } = stored([TERMINAL, SCRIPTED]);
  assert.equal(await latest('/repo', []), 'terminal topic');
  assert.deepEqual(asked, [{ dir: '/repo', includeWorktrees: false, includeProgrammatic: false, limit: 1 }]);
  assert.equal(await stored([SCRIPTED]).latest('/repo', []), null);
});

test('a Chat tab binnacle started counts for the title when it is the newest, whatever order its ids come in, and a scripted session never does', async () => {
  assert.equal(await stored([TERMINAL, OLD_CHAT, OWN_CHAT, SCRIPTED]).latest('/repo', ['chat-0', 'chat-1']), 'chat topic');
  assert.equal(await stored([TERMINAL, OLD_CHAT, OWN_CHAT, SCRIPTED]).latest('/repo', ['chat-1', 'chat-0']), 'chat topic');
  assert.equal(await stored([OWN_CHAT, SCRIPTED]).latest('/repo', ['chat-1']), 'chat topic');
  assert.equal(await stored([{ ...TERMINAL, lastModified: 350 }, OWN_CHAT, SCRIPTED]).latest('/repo', ['chat-1']), 'terminal topic');
  assert.equal(await stored([TERMINAL, SCRIPTED]).latest('/repo', ['chat-never-written']), 'terminal topic');
});

test('each Chat of its own is looked up by id in that folder, so the folder is never listed whole', async () => {
  const { asked, latest } = stored([TERMINAL, OWN_CHAT]);
  await latest('/repo', ['chat-1', 'chat-2']);
  assert.deepEqual(asked, [{ dir: '/repo', includeWorktrees: false, includeProgrammatic: false, limit: 1 }, ['chat-1', { dir: '/repo' }], ['chat-2', { dir: '/repo' }]]);
});

test('a worktree whose sessions cannot be read gets no title, the others keep theirs, and the failure is logged once until it reads again', async () => {
  let failing = true;
  const { titles, logged } = reader(async (worktreePath) => {
    if (worktreePath === '/repo' && failing) throw new Error('EACCES');
    return 'named';
  });
  assert.deepEqual(await titles.read(), { w2: 'named', w3: 'named' });
  assert.deepEqual(await titles.read(), { w2: 'named', w3: 'named' });
  assert.deepEqual(logged, [['worktree_titles.unread', { worktreePath: '/repo', message: 'EACCES' }]]);
  failing = false;
  assert.deepEqual(await titles.read(), { w1: 'named', w2: 'named', w3: 'named' });
  failing = true;
  await titles.read();
  assert.equal(logged.length, 2);
});

test('no session file is read and no title is shown when binnacle and its sessions use different Claude config dirs', async () => {
  let reads = 0;
  const { titles, logged } = reader(async () => {
    reads += 1;
    return 'from another config dir';
  }, false);
  assert.deepEqual(await titles.read(), {});
  assert.equal(reads, 0);
  assert.deepEqual(logged.map(([event]) => event), ['worktree_titles.off']);
});

test('binnacle reads the session config dir only when its own environment resolves to the same directory', () => {
  assert.equal(readsSessionConfigDir('/Users/owner', {}, {}), true);
  assert.equal(readsSessionConfigDir('/Users/owner', {}, { CLAUDE_CONFIG_DIR: '/Users/owner/.claude' }), true);
  assert.equal(readsSessionConfigDir('/Users/owner', {}, { CLAUDE_CONFIG_DIR: '/Users/owner/.claude-work' }), false);
  assert.equal(readsSessionConfigDir('/Users/owner', { CLAUDE_CONFIG_DIR: '/tmp/other' }, {}), false);
  assert.equal(readsSessionConfigDir('/Users/owner', { CLAUDE_CONFIG_DIR: '' }, {}), false);
  assert.equal(readsSessionConfigDir('/Users/owner', { CLAUDE_CONFIG_DIR: '.claude' }, {}), false);
  assert.equal(readsSessionConfigDir('/Users/owner', {}, { CLAUDE_CONFIG_DIR: '' }), false);
  assert.equal(readsSessionConfigDir('/Users/owner', {}, { CLAUDE_CONFIG_DIR: 'rel' }), false);
});
