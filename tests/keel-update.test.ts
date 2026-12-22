import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import type { GitCommandName, GitResult, GitRunner } from '../src/main/git.ts';
import { checkKeelUpdate } from '../src/main/keelUpdate.ts';
import { gitSandbox, type GitSandbox } from './helpers/gitFixture.ts';

function originAndCheckout(t: test.TestContext): { box: GitSandbox; origin: string; checkout: string; head: (repo: string) => string } {
  const box = gitSandbox();
  t.after(() => box.cleanup());
  const origin = box.initRepo('origin');
  const checkout = path.join(box.dir, 'keel');
  box.fixtureGit(box.dir, 'clone', '-q', origin, checkout);
  return { box, origin, checkout, head: (repo) => box.fixtureGit(repo, 'rev-parse', 'HEAD').trim() };
}

test('a checkout at origin HEAD is current', async (t) => {
  const { box, checkout, head } = originAndCheckout(t);
  assert.deepEqual(await checkKeelUpdate(box.git, checkout), { kind: 'current', head: head(checkout) });
});

test('a commit on origin that was never fetched is an available update, and the check writes nothing to the checkout', async (t) => {
  const { box, origin, checkout, head } = originAndCheckout(t);
  box.commitFile(origin, 'new.txt', 'new\n');
  const refsBefore = box.fixtureGit(checkout, 'for-each-ref');

  assert.deepEqual(await checkKeelUpdate(box.git, checkout), { kind: 'available', head: head(checkout), latest: head(origin) });
  assert.equal(box.fixtureGit(checkout, 'for-each-ref'), refsBefore);
  assert.equal(box.fixtureGit(checkout, 'status', '--porcelain'), '');
});

test('a commit that was fetched but not pulled is still an available update', async (t) => {
  const { box, origin, checkout, head } = originAndCheckout(t);
  box.commitFile(origin, 'new.txt', 'new\n');
  box.fixtureGit(checkout, 'fetch', '-q');
  assert.deepEqual(await checkKeelUpdate(box.git, checkout), { kind: 'available', head: head(checkout), latest: head(origin) });
});

test('a checkout with local commits on top of origin HEAD is current', async (t) => {
  const { box, checkout, head } = originAndCheckout(t);
  box.commitFile(checkout, 'local.txt', 'local\n');
  assert.deepEqual(await checkKeelUpdate(box.git, checkout), { kind: 'current', head: head(checkout) });
});

test('an origin that cannot be reached is unknown, never current', async (t) => {
  const { box, checkout } = originAndCheckout(t);
  box.fixtureGit(checkout, 'remote', 'set-url', 'origin', path.join(box.dir, 'gone'));
  const update = await checkKeelUpdate(box.git, checkout);
  assert.equal(update.kind, 'unknown');
  assert.match(update.kind === 'unknown' ? update.detail : '', /^origin not reached: \S/);
});

test('a folder that is no checkout is unknown', async (t) => {
  const { box } = originAndCheckout(t);
  const update = await checkKeelUpdate(box.git, box.dir);
  assert.equal(update.kind, 'unknown');
  assert.match(update.kind === 'unknown' ? update.detail : '', /^no commit read in /);
});

const HEAD_ID = 'a'.repeat(40);
const LATEST_ID = 'b'.repeat(40);

function scriptedGit(answers: Partial<Record<GitCommandName, GitResult>>): GitRunner {
  return async (name) => answers[name] ?? { ok: false, code: 'unscripted', stderr: '' };
}

test('histories that diverged are an available update, which the pull will then refuse', async (t) => {
  const { box, origin, checkout, head } = originAndCheckout(t);
  box.commitFile(origin, 'new.txt', 'new\n');
  box.commitFile(checkout, 'local.txt', 'local\n');
  box.fixtureGit(checkout, 'fetch', '-q');
  assert.deepEqual(await checkKeelUpdate(box.git, checkout), { kind: 'available', head: head(checkout), latest: head(origin) });
});

test('an origin with no commits is reached but reports no HEAD', async (t) => {
  const { box, checkout } = originAndCheckout(t);
  const empty = path.join(box.dir, 'empty.git');
  box.fixtureGit(box.dir, 'init', '-q', '--bare', empty);
  box.fixtureGit(checkout, 'remote', 'set-url', 'origin', empty);
  assert.deepEqual(await checkKeelUpdate(box.git, checkout), { kind: 'unknown', detail: 'origin reported no HEAD commit' });
});

const READ = { headCommit: { ok: true, stdout: `${HEAD_ID}\n` }, originHeadCommit: { ok: true, stdout: `${LATEST_ID}\tHEAD\n` } } as const;

test('an unreadable origin answer, or a lookup or comparison that fails for any other reason, is unknown and never an update', async () => {
  const garbled = scriptedGit({ ...READ, originHeadCommit: { ok: true, stdout: 'warning: redirecting\n' } });
  assert.deepEqual(await checkKeelUpdate(garbled, '/k'), { kind: 'unknown', detail: 'origin reported no HEAD commit' });

  const brokenStore = scriptedGit({ ...READ, commitPresent: { ok: false, code: 128, stderr: 'fatal: bad object\n' } });
  assert.deepEqual(await checkKeelUpdate(brokenStore, '/k'), { kind: 'unknown', detail: "origin's commit not looked up: fatal: bad object" });

  const fatalCompare = scriptedGit({ ...READ, commitPresent: { ok: true, stdout: '' }, headContains: { ok: false, code: 128, stderr: 'fatal: corrupt\n' } });
  assert.deepEqual(await checkKeelUpdate(fatalCompare, '/k'), { kind: 'unknown', detail: "origin's commit not compared: fatal: corrupt" });

  const timedOut = scriptedGit({ ...READ, commitPresent: { ok: true, stdout: '' }, headContains: { ok: false, code: null, stderr: '' } });
  assert.deepEqual(await checkKeelUpdate(timedOut, '/k'), { kind: 'unknown', detail: "origin's commit not compared: exit null" });

  const stopped = scriptedGit({ ...READ, originHeadCommit: { ok: false, code: null, stderr: '', stoppedAfterMs: 60_000 } });
  assert.deepEqual(await checkKeelUpdate(stopped, '/k'), { kind: 'unknown', detail: 'origin not reached: git was stopped after 60 s' });
});

test("a failure names git's fatal line, not a warning printed before it", async () => {
  const warned = scriptedGit({ ...READ, originHeadCommit: { ok: false, code: 128, stderr: 'warning: redirecting to x\nfatal: unable to access\n' } });
  assert.deepEqual(await checkKeelUpdate(warned, '/k'), { kind: 'unknown', detail: 'origin not reached: fatal: unable to access' });
});

test('the comparison is asked only about the commit origin reported', async () => {
  const asked: Array<[GitCommandName, string, unknown]> = [];
  const git: GitRunner = async (name, cwd, params) => {
    asked.push([name, cwd, params]);
    if (name === 'headCommit') return { ok: true, stdout: `${HEAD_ID}\n` };
    if (name === 'originHeadCommit') return { ok: true, stdout: `${LATEST_ID}\tHEAD\n` };
    if (name === 'commitPresent') return { ok: true, stdout: `${LATEST_ID}\n` };
    return { ok: false, code: 1, stderr: '' };
  };
  assert.deepEqual(await checkKeelUpdate(git, '/k'), { kind: 'available', head: HEAD_ID, latest: LATEST_ID });
  assert.deepEqual(asked, [
    ['headCommit', '/k', undefined],
    ['originHeadCommit', '/k', undefined],
    ['commitPresent', '/k', { commit: LATEST_ID }],
    ['headContains', '/k', { commit: LATEST_ID }],
  ]);
});
