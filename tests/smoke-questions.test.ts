import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_SETTING_SOURCES, chatQueryOptions, SETTING_SOURCES_WITHOUT_USER, smokeSettingSources, USER_SETTINGS_LEFT_OUT_STEP, type ChatQueryRequest } from '../src/main/chat/chatQuery.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { scratchRepoRefusal } from '../src/main/smokeScratch.ts';

type SdkQueryModule = typeof import('../src/main/chat/sdkQuery.ts');

const STEP_ENV = { BINNACLE_SMOKE_REPO: '/private/tmp/scratch-repo', BINNACLE_SMOKE_STEP: USER_SETTINGS_LEFT_OUT_STEP };
let loads = 0;

async function runSettingSources(smokeBuild: boolean, env: Record<string, string>): Promise<SdkQueryModule['RUN_SETTING_SOURCES']> {
  const flags = globalThis as { __BINNACLE_SMOKE_BUILD__?: boolean };
  const saved = { REPO: process.env.BINNACLE_SMOKE_REPO, STEP: process.env.BINNACLE_SMOKE_STEP };
  delete process.env.BINNACLE_SMOKE_REPO;
  delete process.env.BINNACLE_SMOKE_STEP;
  Object.assign(process.env, env);
  flags.__BINNACLE_SMOKE_BUILD__ = smokeBuild;
  try {
    loads += 1;
    const loaded = (await import(new URL(`../src/main/chat/sdkQuery.ts?load=${loads}`, import.meta.url).href)) as SdkQueryModule;
    return loaded.RUN_SETTING_SOURCES;
  } finally {
    delete flags.__BINNACLE_SMOKE_BUILD__;
    for (const [name, value] of [['BINNACLE_SMOKE_REPO', saved.REPO], ['BINNACLE_SMOKE_STEP', saved.STEP]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function request(): ChatQueryRequest {
  return {
    sessionId: '11111111-2222-4333-8444-555555555555',
    resume: false,
    cwd: '/repos/scratch',
    claudePath: '/Users/owner/.local/bin/claude',
    env: buildSpawnEnv({ home: '/Users/owner', user: 'owner', shell: '/bin/zsh', tmpdir: '/tmp' }, {}, []),
    askOwner: async () => ({ behavior: 'deny', message: 'test' }),
    spawn: () => {
      throw new Error('not spawned in this test');
    },
  };
}

function withoutCallbacks(options: Options): Record<string, unknown> {
  const { canUseTool: _canUseTool, hooks, ...rest } = options;
  return { ...rest, hookEvents: Object.keys(hooks ?? {}) };
}

test('a smoke build started for the questions step starts chats without user settings', async () => {
  assert.deepEqual(await runSettingSources(true, STEP_ENV), ['project', 'local']);
});

test('a smoke build started for any other step, or without a smoke repo, keeps user, project and local settings', async () => {
  assert.deepEqual(await runSettingSources(true, { ...STEP_ENV, BINNACLE_SMOKE_STEP: 's15-tools' }), ['user', 'project', 'local']);
  assert.deepEqual(await runSettingSources(true, { BINNACLE_SMOKE_STEP: USER_SETTINGS_LEFT_OUT_STEP }), ['user', 'project', 'local']);
  assert.deepEqual(await runSettingSources(true, {}), ['user', 'project', 'local']);
});

test('a release build keeps user, project and local settings even when the environment names the questions step', async () => {
  assert.equal(await runSettingSources(false, STEP_ENV), CHAT_SETTING_SOURCES);
  assert.equal(await runSettingSources(false, {}), CHAT_SETTING_SOURCES);
});

test('in a release build the chat options are the same with and without the questions step in the environment', async () => {
  const base = request();
  const withStep = chatQueryOptions(base, await runSettingSources(false, STEP_ENV));
  const without = chatQueryOptions(base, await runSettingSources(false, {}));
  assert.deepEqual(withoutCallbacks(withStep), withoutCallbacks(without));
  assert.deepEqual(withoutCallbacks(withStep), withoutCallbacks(chatQueryOptions(base)));
  assert.deepEqual(withStep.settingSources, ['user', 'project', 'local']);
});

test('the switch changes only the setting sources: every other option, the permission hook and canUseTool stay', () => {
  const base = request();
  const usual = chatQueryOptions(base);
  const switched = chatQueryOptions(base, SETTING_SOURCES_WITHOUT_USER);
  assert.deepEqual(switched.settingSources, ['project', 'local']);
  assert.deepEqual({ ...withoutCallbacks(switched), settingSources: null }, { ...withoutCallbacks(usual), settingSources: null });
  assert.equal(typeof switched.canUseTool, 'function');
  assert.equal(switched.hooks?.PermissionRequest?.length, 1);
});

test('the step decision reads only the smoke repo and step names', () => {
  assert.equal(smokeSettingSources(STEP_ENV), SETTING_SOURCES_WITHOUT_USER);
  assert.equal(smokeSettingSources({ ...STEP_ENV, BINNACLE_SMOKE_STEP: 's15' }), CHAT_SETTING_SOURCES);
  assert.equal(smokeSettingSources({ BINNACLE_SMOKE_STEP: USER_SETTINGS_LEFT_OUT_STEP, BINNACLE_SMOKE_REPO: '' }), CHAT_SETTING_SOURCES);
});

test('the questions step runs only against a repo strictly inside a scratch folder, compared after resolving links', (t) => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'binnacle-scratch-'));
  const outside = mkdtempSync(path.join(os.tmpdir(), 'binnacle-outside-'));
  t.after(() => {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
    rmSync(sibling, { recursive: true, force: true });
  });
  const sibling = `${scratch}-sibling`;
  mkdirSync(sibling);
  const repo = path.join(scratch, 'repo');
  mkdirSync(repo);
  const outsideRepo = path.join(outside, 'repo');
  mkdirSync(outsideRepo);
  const linkOut = path.join(scratch, 'link-out');
  symlinkSync(outsideRepo, linkOut);

  assert.equal(scratchRepoRefusal(repo, [scratch]), null);
  assert.match(scratchRepoRefusal(outsideRepo, [scratch]) ?? '', /is not under a scratch folder/);
  assert.match(scratchRepoRefusal(linkOut, [scratch]) ?? '', /is not under a scratch folder/);
  assert.match(scratchRepoRefusal(scratch, [scratch]) ?? '', /is not under a scratch folder/);
  assert.match(scratchRepoRefusal(path.join(scratch, 'missing'), [scratch]) ?? '', /does not exist/);
  assert.match(scratchRepoRefusal('repo', [scratch]) ?? '', /is not absolute/);
  assert.match(scratchRepoRefusal(sibling, [scratch]) ?? '', /is not under a scratch folder/);
  assert.match(scratchRepoRefusal(repo, [path.join(scratch, 'missing-root')]) ?? '', /is not under a scratch folder/);
});

test('the owner checkout of binnacle is refused as a smoke repo', () => {
  const checkout = path.resolve(import.meta.dirname, '..');
  assert.match(scratchRepoRefusal(checkout, [os.tmpdir(), '/private/tmp']) ?? '', /is not under a scratch folder/);
});

test('the questions step checks the repo and the switch before it adds the project or opens a chat, and the step start logs the setting sources', () => {
  const smoke = readFileSync(new URL('../src/main/smoke.ts', import.meta.url), 'utf8');
  const scenario = smoke.slice(smoke.indexOf('async function questionCardScenario('), smoke.indexOf('function userSettingsStillLoaded('));
  const refusedAt = scenario.indexOf("const refusal = scratchRepoRefusal(repo, SCRATCH_ROOTS) ?? userSettingsStillLoaded();\n  if (refusal !== null) throw new Error(");
  assert.ok(refusedAt > 0);
  assert.ok(refusedAt < scenario.indexOf('projectFor('));
  assert.ok(refusedAt < scenario.indexOf('openChat('));
  assert.ok(smoke.includes("    else if (request.step === 's15-questions') await questionCardScenario(request.repo, context);"));
  assert.ok(smoke.includes("log('smoke.begin', { step: request.step, repo: request.repo, userData: app.getPath('userData'), settingSources: RUN_SETTING_SOURCES });"));
  assert.ok(smoke.includes("const SCRATCH_ROOTS = [os.tmpdir(), '/private/tmp'];"));
  assert.ok(smoke.includes(`const QUESTIONS_STEP = '${USER_SETTINGS_LEFT_OUT_STEP}';`));
});
