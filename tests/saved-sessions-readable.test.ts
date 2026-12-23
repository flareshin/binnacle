import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { sdkSavedSessions } from '../src/main/chat/sdkHistory.ts';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const LIMIT = 30;
const NO_OPEN_TABS: ReadonlySet<string> = new Set();

function boxFor(t: TestContext, worktreeName = 'web-app') {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'binnacle-saved-')));
  const configBefore = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(root, 'config');
  const closed: string[] = [];
  t.after(() => {
    for (const target of closed.reverse()) chmodSync(target, 0o755);
    if (configBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = configBefore;
    rmSync(root, { recursive: true });
  });
  const worktree = path.join(root, worktreeName);
  mkdirSync(worktree, { recursive: true });
  const projects = path.join(root, 'config', 'projects');
  return {
    root,
    worktree,
    projects,
    close: (target: string) => {
      chmodSync(target, 0);
      closed.push(target);
    },
    save: (folderName: string) => {
      const folder = path.join(projects, folderName);
      mkdirSync(folder, { recursive: true });
      const transcript = path.join(folder, `${SESSION_ID}.jsonl`);
      const prompt = { type: 'user', uuid: SESSION_ID, sessionId: SESSION_ID, parentUuid: null, isSidechain: false, cwd: worktree, timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: 'Fix the login redirect' } };
      writeFileSync(transcript, `${JSON.stringify(prompt)}\n`);
      return { folder, transcript };
    },
  };
}

function folderNameOf(worktree: string): string {
  return worktree.replace(/[^a-zA-Z0-9]/g, '-');
}

async function assertNothingSaved(worktree: string): Promise<void> {
  assert.deepEqual(await sdkSavedSessions.list(worktree, LIMIT), []);
  await sdkSavedSessions.requireReadable(worktree, NO_OPEN_TABS);
}

test('a worktree with no saved session lists none: no config dir yet, no folder for it, and an empty folder', async (t) => {
  const box = boxFor(t);
  await assertNothingSaved(box.worktree);
  mkdirSync(box.projects, { recursive: true });
  await assertNothingSaved(box.worktree);
  mkdirSync(path.join(box.projects, folderNameOf(box.worktree)));
  await assertNothingSaved(box.worktree);
});

test('a projects folder, a worktree folder or a transcript that may not be read is an error naming the path, not an empty list', async (t) => {
  for (const part of ['projects', 'folder', 'transcript'] as const) {
    await t.test(part, async (t) => {
      const box = boxFor(t);
      const saved = box.save(folderNameOf(box.worktree));
      assert.deepEqual((await sdkSavedSessions.list(box.worktree, LIMIT)).map((session) => session.sessionId), [SESSION_ID]);
      box.close({ projects: box.projects, ...saved }[part]);
      const namedPath = part === 'transcript' ? saved.transcript : saved.folder;
      await assert.rejects(sdkSavedSessions.requireReadable(box.worktree, NO_OPEN_TABS), (error: NodeJS.ErrnoException) => error.code === 'EACCES' && error.message.includes(namedPath));
    });
  }
});

test('the transcript of an open tab is not checked, but the folder still is', async (t) => {
  const box = boxFor(t);
  const { folder, transcript } = box.save(folderNameOf(box.worktree));
  const openTabs = new Set([SESSION_ID]);
  box.close(transcript);
  await sdkSavedSessions.requireReadable(box.worktree, openTabs);
  box.close(folder);
  await assert.rejects(sdkSavedSessions.requireReadable(box.worktree, openTabs), { code: 'EACCES' });
});

test('one saved session is reported missing only when it is missing; when its folder or transcript may not be read, asking for it is an error', async (t) => {
  for (const part of ['projects', 'folder', 'transcript'] as const) {
    await t.test(part, async (t) => {
      const box = boxFor(t);
      assert.equal(await sdkSavedSessions.exists(SESSION_ID, box.worktree), false);
      const saved = box.save(folderNameOf(box.worktree));
      assert.equal(await sdkSavedSessions.exists(SESSION_ID, box.worktree), true);
      box.close({ projects: box.projects, ...saved }[part]);
      await assert.rejects(sdkSavedSessions.exists(SESSION_ID, box.worktree), (error: NodeJS.ErrnoException) => error.code === 'EACCES' && error.message.includes(saved.transcript));
    });
  }
});

test('a missing saved session stays missing beside another transcript that may not be read', async (t) => {
  const box = boxFor(t);
  const { transcript } = box.save(folderNameOf(box.worktree));
  box.close(transcript);
  assert.equal(await sdkSavedSessions.exists('22222222-2222-4222-8222-222222222222', box.worktree), false);
});

test('a worktree reached through a link is checked in the folder of its real path', async (t) => {
  const box = boxFor(t);
  const { folder } = box.save(folderNameOf(box.worktree));
  const link = path.join(box.root, 'link');
  symlinkSync(box.worktree, link);
  assert.equal((await sdkSavedSessions.list(link, LIMIT)).length, 1);
  box.close(folder);
  await assert.rejects(sdkSavedSessions.requireReadable(link, NO_OPEN_TABS), { code: 'EACCES' });
});

test('a path too long for a folder name is checked in the shortened folder claude uses', async (t) => {
  const box = boxFor(t, path.join('x'.repeat(120), 'y'.repeat(120)));
  const { folder } = box.save(`${folderNameOf(box.worktree).slice(0, 200)}-1a2b3c`);
  assert.equal((await sdkSavedSessions.list(box.worktree, LIMIT)).length, 1);
  box.close(folder);
  await assert.rejects(sdkSavedSessions.requireReadable(box.worktree, NO_OPEN_TABS), { code: 'EACCES' });
});

test('a worktree folder stored in decomposed Hangul is checked under its composed name', async (t) => {
  const box = boxFor(t, '한글'.normalize('NFD'));
  const { folder } = box.save(`${folderNameOf(box.root)}---`);
  assert.equal((await sdkSavedSessions.list(box.worktree, LIMIT)).length, 1);
  box.close(folder);
  await assert.rejects(sdkSavedSessions.requireReadable(box.worktree, NO_OPEN_TABS), { code: 'EACCES' });
});

test('an unreadable file that is not a session transcript does not count', async (t) => {
  const box = boxFor(t);
  const { folder, transcript } = box.save(folderNameOf(box.worktree));
  const agentFile = path.join(folder, 'agent-ab12.jsonl');
  renameSync(transcript, agentFile);
  box.close(agentFile);
  await assertNothingSaved(box.worktree);
});

test('a worktree whose own folder is gone still lists none', async (t) => {
  const box = boxFor(t);
  mkdirSync(box.projects, { recursive: true });
  renameSync(box.worktree, `${box.worktree}-moved`);
  await assertNothingSaved(box.worktree);
});
