import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { hookRunFrom, onlyKeelHooks, PinnedFiles, readGuard, watchedFiles, type CodexGuard } from '../src/main/codex/codexGuard.ts';
import type { CommandRun } from '../src/main/keelSetup.ts';

const HOOKS_TEXT = '{"hooks":{}}\n';

function guardedHome(t: TestContext): { home: string; guard: CodexGuard } {
  const home = mkdtempSync(path.join(os.tmpdir(), 'binnacle-guard-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(path.join(home, '.codex'));
  const hooksFile = path.join(home, '.codex', 'hooks.json');
  writeFileSync(hooksFile, HOOKS_TEXT);
  return { home, guard: { hooksFile, hooksText: HOOKS_TEXT, scripts: [path.join(home, 'guard.ts')] } };
}

const readIn = (home: string, run: () => Promise<CommandRun>, linkFound = true) => readGuard({ home, env: {}, isExecutable: async () => linkFound, run });

test("keel's Codex hook is ready only when its hooks file is there and keel's own check finds no drift", async (t) => {
  const { home, guard } = guardedHome(t);
  const ran: [string, readonly string[]][] = [];
  const reading = await readGuard({
    home,
    env: {},
    isExecutable: async () => true,
    run: async (file, args) => {
      ran.push([file, args]);
      return { exitCode: 0, stdout: '' };
    },
  });
  assert.deepEqual(ran, [[path.join(home, 'git/keel/codex/bin/link'), ['--check']]]);
  const scripts = ['codex/hooks/pre-tool-use.ts', 'hooks/git-guard/git-guard.ts', 'hooks/ship-gate/ship-gate.ts'].map((script) => path.join(home, 'git/keel', script));
  assert.deepEqual(reading, { ok: true, guard: { ...guard, scripts } });

  const refusals: [() => Promise<CommandRun>, boolean, RegExp][] = [
    [async () => ({ exitCode: 1, stdout: '' }), true, /exit 1, drift/],
    [async () => ({ exitCode: null, stdout: '', failure: 'timed out' }), true, /timed out/],
    [async () => assert.fail('nothing to run'), false, /link not found/],
  ];
  for (const [run, linkFound, why] of refusals) {
    const refused = await readIn(home, run, linkFound);
    assert.match(refused.ok ? '' : refused.detail, why);
  }
  const rewritten = await readIn(home, async () => {
    writeFileSync(guard.hooksFile, '{}');
    return { exitCode: 0, stdout: '' };
  });
  assert.match(rewritten.ok ? '' : rewritten.detail, /changed during the check/);
  rmSync(guard.hooksFile);
  const missing = await readIn(home, async () => assert.fail('nothing to check'));
  assert.match(missing.ok ? '' : missing.detail, /not installed/);
});

const keelHook = (guard: CodexGuard) => ({ key: 'keel:0', sourcePath: guard.hooksFile, eventName: 'preToolUse', handlerType: 'command', async: false, matcher: 'Bash|apply_patch|Edit|Write', enabled: true, isManaged: false, currentHash: 'sha256:1' });
const listed = (...hooks: unknown[]) => ({ data: [{ hooks }] });

test("only the hooks of keel's file are trusted, by the hash codex reports, and every other hook is switched off", (t) => {
  const { guard } = guardedHome(t);
  const other = { ...keelHook(guard), key: 'mine:0', sourcePath: '/etc/elsewhere/config.toml', eventName: 'permissionRequest', trustStatus: 'trusted' };
  assert.deepEqual(onlyKeelHooks(guard, listed(other, keelHook(guard), { ...keelHook(guard), key: 'keel:1', matcher: 'mcp__github__.*', currentHash: 'sha256:2' })), {
    'mine:0': { enabled: false },
    'keel:0': { enabled: true, trusted_hash: 'sha256:1' },
    'keel:1': { enabled: true, trusted_hash: 'sha256:2' },
  });
});

test('no hook is trusted when the list is not what keel installed', (t) => {
  const { guard } = guardedHome(t);
  const keel = keelHook(guard);
  const lists: Record<string, unknown>[] = [
    {},
    { data: [] },
    listed(),
    listed('keel'),
    listed({ ...keel, sourcePath: '/elsewhere/hooks.json' }),
    listed({ ...keel, enabled: false }),
    listed({ ...keel, async: true }),
    listed({ ...keel, handlerType: 'prompt' }),
    listed({ ...keel, eventName: 'permissionRequest' }),
    listed({ ...keel, currentHash: undefined }),
    listed({ ...keel, matcher: 'Bash' }),
    listed({ ...keel, matcher: null }),
    listed(keel, { key: 'company', sourcePath: '/etc/codex/hooks.json', isManaged: true }),
  ];
  for (const list of lists) assert.equal(onlyKeelHooks(guard, list), null, JSON.stringify(list));
  writeFileSync(guard.hooksFile, `${HOOKS_TEXT} `);
  assert.equal(onlyKeelHooks(guard, listed(keel)), null);
});

test('a hook run is read as passed for its call, blocked with keel’s rule, failed, or not keel’s', (t) => {
  const { guard } = guardedHome(t);
  const run = { id: `pre-tool-use:0:${guard.hooksFile}:call_1`, eventName: 'preToolUse', sourcePath: guard.hooksFile, displayOrder: 0, status: 'completed', entries: [] };
  assert.deepEqual(hookRunFrom(guard, { run }), { kind: 'passed', callId: 'call_1' });
  assert.deepEqual(hookRunFrom(guard, { run: { ...run, status: 'running' } }), { kind: 'running' });
  const text = 'keel Codex guard: [F-hookskip] git-guard: blocked\n- why';
  assert.deepEqual(hookRunFrom(guard, { run: { ...run, status: 'blocked', entries: [{ kind: 'feedback', text }] } }), { kind: 'blocked', id: run.id, hook: 'git-guard', ruleId: 'F-hookskip', reason: text });
  const plain = hookRunFrom(guard, { run: { ...run, status: 'blocked', entries: [{ kind: 'feedback', text: 'no' }] } });
  assert.deepEqual(plain, { kind: 'blocked', id: run.id, hook: 'keel Codex guard', ruleId: 'blocked', reason: 'no' });
  for (const status of ['failed', 'stopped', 'new-status', undefined]) assert.equal(hookRunFrom(guard, { run: { ...run, status } }).kind, 'failed', String(status));
  for (const params of [{}, { run: { ...run, sourcePath: '/elsewhere/hooks.json' } }, { run: { ...run, eventName: 'permissionRequest' } }]) assert.equal(hookRunFrom(guard, params).kind, 'unexpected');
  assert.equal(hookRunFrom(null, { run }).kind, 'unexpected');
});

test("the hook, its scripts and the user's and the project's Codex config are watched, and a file that appears, changes or goes is named", (t) => {
  const { home, guard } = guardedHome(t);
  const cwd = path.join(home, 'wt');
  mkdirSync(path.join(cwd, '.codex'), { recursive: true });
  writeFileSync(guard.scripts[0]!, 'one');
  const files = watchedFiles(guard, cwd);
  assert.deepEqual(files, [guard.hooksFile, path.join(home, '.codex/config.toml'), path.join(cwd, '.codex/hooks.json'), path.join(cwd, '.codex/config.toml'), guard.scripts[0]]);
  for (const file of files) {
    const pinned = new PinnedFiles(files);
    assert.equal(pinned.changed(), null);
    writeFileSync(file, `changed ${path.basename(file)}`);
    assert.equal(pinned.changed(), file);
  }
  const pinned = new PinnedFiles(files);
  rmSync(guard.scripts[0]!);
  assert.equal(pinned.changed(), guard.scripts[0]);
});
