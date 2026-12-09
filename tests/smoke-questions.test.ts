import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ChatItem, PermissionResolution, QuestionResolution } from '../src/shared/chat.ts';
import { CHAT_SETTING_SOURCES, chatQueryOptions, deferredChatQuery, SETTING_SOURCES_WITHOUT_USER, smokeSettingSources, smokeStepAsks, USER_SETTINGS_LEFT_OUT_STEP, type ChatQuery, type ChatQueryRequest } from '../src/main/chat/chatQuery.ts';
import { chatSettingSources, sdkQueryStarter, type SdkQuery } from '../src/main/chat/sdkQuery.ts';
import { claudeTextAfterAnsweredQuestion, planPermissionAnswer, SCRATCH_ROOTS, scratchGitRepoRefusal, scratchRepoRefusal } from '../src/main/smokeScratch.ts';
import type { SpawnEnv } from '../src/main/spawnEnv.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

const STEP_ENV = { BINNACLE_SMOKE_REPO: '/private/tmp/scratch-repo', BINNACLE_SMOKE_STEP: USER_SETTINGS_LEFT_OUT_STEP };
const FULL = ['user', 'project', 'local'];
const WITHOUT_USER = ['project', 'local'];
let sessions = 0;

async function inRun<T>(smokeBuild: boolean, env: Record<string, string>, run: () => T | Promise<T>): Promise<T> {
  const flags = globalThis as { __BINNACLE_SMOKE_BUILD__?: boolean };
  const saved = { REPO: process.env.BINNACLE_SMOKE_REPO, STEP: process.env.BINNACLE_SMOKE_STEP };
  delete process.env.BINNACLE_SMOKE_REPO;
  delete process.env.BINNACLE_SMOKE_STEP;
  Object.assign(process.env, env);
  flags.__BINNACLE_SMOKE_BUILD__ = smokeBuild;
  try {
    return await run();
  } finally {
    delete flags.__BINNACLE_SMOKE_BUILD__;
    for (const [name, value] of [['BINNACLE_SMOKE_REPO', saved.REPO], ['BINNACLE_SMOKE_STEP', saved.STEP]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function request(cwd: string, env: SpawnEnv): ChatQueryRequest {
  sessions += 1;
  return {
    sessionId: `11111111-2222-4333-8444-${String(sessions).padStart(12, '0')}`,
    resume: false,
    cwd,
    claudePath: '/Users/owner/.local/bin/claude',
    env,
    askOwner: async () => ({ behavior: 'deny', message: 'test' }),
    spawn: () => {
      throw new Error('not spawned in this test');
    },
    readShellTabs: () => [],
  };
}

function withoutCallbacks(options: Options): Record<string, unknown> {
  const { canUseTool: _canUseTool, mcpServers: _mcpServers, hooks, ...rest } = options;
  return { ...rest, hookEvents: Object.keys(hooks ?? {}) };
}

function emptyPrompt(): AsyncIterable<SDKUserMessage> {
  return (async function* () {})();
}

interface FakeQuery {
  query: ChatQuery;
  calls: string[];
}

function fakeQuery(messages: readonly SDKMessage[] = []): FakeQuery {
  const calls: string[] = [];
  const query = {
    async *[Symbol.asyncIterator]() {
      yield* messages;
    },
    interrupt: async () => {
      calls.push('interrupt');
      return undefined;
    },
    close: () => {
      calls.push('close');
    },
    accountInfo: async () => {
      calls.push('accountInfo');
      return { email: 'owner@example.invalid' };
    },
    supportedModels: async () => {
      calls.push('supportedModels');
      return [];
    },
    supportedCommands: async () => {
      calls.push('supportedCommands');
      return [];
    },
    getContextUsage: async (opts: unknown) => {
      calls.push(`getContextUsage ${JSON.stringify(opts)}`);
      return { totalTokens: 84_000, maxTokens: 200_000 };
    },
    setModel: async (model?: string) => {
      calls.push(`setModel ${model}`);
    },
    applyFlagSettings: async (settings: unknown) => {
      calls.push(`applyFlagSettings ${JSON.stringify(settings)}`);
    },
  } as unknown as ChatQuery;
  return { query, calls };
}

function recordingSdk(): { sdk: SdkQuery; started: Options[] } {
  const started: Options[] = [];
  return {
    started,
    sdk: ({ options }) => {
      started.push(options);
      return fakeQuery().query;
    },
  };
}

function scratchFixture(t: { after: (done: () => void) => void }) {
  const sandbox = gitSandbox();
  t.after(() => sandbox.cleanup());
  const scratch = path.join(sandbox.dir, 'scratch');
  mkdirSync(scratch);
  const inside = sandbox.initRepo('scratch/inside');
  const outsideMain = sandbox.initRepo('outside-main');
  const linkedOut = path.join(scratch, 'linked-out');
  sandbox.fixtureGit(outsideMain, 'worktree', 'add', '-q', '-b', 'linked-out', linkedOut);
  const linkedIn = path.join(scratch, 'linked-in');
  sandbox.fixtureGit(inside, 'worktree', 'add', '-q', '-b', 'linked-in', linkedIn);
  const plainFolder = path.join(scratch, 'plain');
  mkdirSync(plainFolder);
  return { sandbox, scratch, inside, outsideMain, linkedOut, linkedIn, plainFolder };
}

test('a release build starts every chat with user, project and local settings while the environment names the questions step', async (t) => {
  const { sandbox, inside } = scratchFixture(t);
  await inRun(false, STEP_ENV, async () => {
    const { sdk, started } = recordingSdk();
    const chat = request(inside, sandbox.env);
    assert.deepEqual(chatQueryOptions(chat).settingSources, FULL);
    sdkQueryStarter(sdk)(emptyPrompt(), chat);
    assert.equal(started.length, 1);
    assert.deepEqual(started[0]?.settingSources, FULL);
    assert.deepEqual(withoutCallbacks(started[0]!), withoutCallbacks(chatQueryOptions(chat)));
    assert.deepEqual(await chatSettingSources(chat.sessionId), FULL);
  });
});

test('a smoke build started for the questions step leaves user settings out of a chat whose folder and git directory are in a scratch folder, and changes no other option', async (t) => {
  const { sandbox, inside, linkedIn } = scratchFixture(t);
  await inRun(true, STEP_ENV, async () => {
    assert.deepEqual(chatQueryOptions(request(inside, sandbox.env)).settingSources, FULL);
    for (const cwd of [inside, linkedIn]) {
      const { sdk, started } = recordingSdk();
      const chat = request(cwd, sandbox.env);
      const query = sdkQueryStarter(sdk)(emptyPrompt(), chat);
      assert.equal(started.length, 0);
      assert.deepEqual(await chatSettingSources(chat.sessionId), WITHOUT_USER, cwd);
      await query.supportedModels();
      assert.equal(started.length, 1);
      assert.deepEqual(started[0]?.settingSources, WITHOUT_USER);
      assert.deepEqual({ ...withoutCallbacks(started[0]!), settingSources: null }, { ...withoutCallbacks(chatQueryOptions(chat)), settingSources: null });
      assert.equal(typeof started[0]?.canUseTool, 'function');
      assert.equal(started[0]?.hooks?.PermissionRequest?.length, 1);
    }
  });
});

test('in that smoke run any other chat keeps user, project and local settings: outside a scratch folder, not a git repo, or git data outside', async (t) => {
  const { sandbox, plainFolder, linkedOut, scratch } = scratchFixture(t);
  await inRun(true, STEP_ENV, async () => {
    for (const cwd of ['/', plainFolder]) {
      const { sdk, started } = recordingSdk();
      const chat = request(cwd, sandbox.env);
      await sdkQueryStarter(sdk)(emptyPrompt(), chat).supportedModels();
      assert.deepEqual(started[0]?.settingSources, FULL, cwd);
      assert.deepEqual(await chatSettingSources(chat.sessionId), FULL, cwd);
    }
    assert.deepEqual(await smokeSettingSources(process.env, linkedOut, sandbox.git, [scratch]), FULL);
  });
});

test('a smoke build started for any other step, or without a smoke repo, starts chats directly with user, project and local settings', async (t) => {
  const { sandbox, inside } = scratchFixture(t);
  const envs: Record<string, string>[] = [{ ...STEP_ENV, BINNACLE_SMOKE_STEP: 's15-tools' }, { BINNACLE_SMOKE_STEP: USER_SETTINGS_LEFT_OUT_STEP }, {}];
  for (const env of envs) {
    await inRun(true, env, async () => {
      const { sdk, started } = recordingSdk();
      const chat = request(inside, sandbox.env);
      sdkQueryStarter(sdk)(emptyPrompt(), chat);
      assert.equal(started.length, 1);
      assert.deepEqual(started[0]?.settingSources, FULL);
      assert.deepEqual(await chatSettingSources(chat.sessionId), FULL);
    });
  }
});

test('the step decision reads only the smoke repo and step names', () => {
  assert.equal(smokeStepAsks(STEP_ENV), true);
  assert.equal(smokeStepAsks({ ...STEP_ENV, BINNACLE_SMOKE_STEP: 's15' }), false);
  assert.equal(smokeStepAsks({ BINNACLE_SMOKE_STEP: USER_SETTINGS_LEFT_OUT_STEP, BINNACLE_SMOKE_REPO: '' }), false);
  assert.deepEqual(SETTING_SOURCES_WITHOUT_USER, WITHOUT_USER);
  assert.deepEqual(CHAT_SETTING_SOURCES, FULL);
});

test('a deferred chat query passes iteration and every call through once its start resolves, and closes a query closed before it started', async () => {
  const inner = fakeQuery([{ type: 'one' }, { type: 'two' }] as unknown as SDKMessage[]);
  let resolve!: (query: ChatQuery) => void;
  const deferred = deferredChatQuery(new Promise((done) => (resolve = done)));
  deferred.close();
  const models = deferred.supportedModels();
  resolve(inner.query);
  assert.deepEqual(await models, []);
  const seen: unknown[] = [];
  for await (const message of deferred) seen.push((message as { type: string }).type);
  assert.deepEqual(seen, ['one', 'two']);
  await deferred.interrupt();
  await deferred.accountInfo();
  await deferred.supportedCommands();
  assert.deepEqual(await deferred.getContextUsage({ detail: 'summary' }), { totalTokens: 84_000, maxTokens: 200_000 });
  await deferred.setModel('opus');
  await deferred.applyFlagSettings({ effortLevel: 'high' });
  assert.deepEqual(inner.calls, ['close', 'supportedModels', 'interrupt', 'accountInfo', 'supportedCommands', 'getContextUsage {"detail":"summary"}', 'setModel opus', 'applyFlagSettings {"effortLevel":"high"}']);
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

test('the git check also needs the common git directory inside a scratch folder: a linked worktree of a checkout outside is refused', async (t) => {
  const { sandbox, scratch, inside, linkedIn, linkedOut, outsideMain, plainFolder } = scratchFixture(t);
  assert.equal(scratchRepoRefusal(linkedOut, [scratch]), null);
  assert.match((await scratchGitRepoRefusal(linkedOut, [scratch], sandbox.git)) ?? '', new RegExp(`the common git directory ${outsideMain}/\\.git of .* is not under a scratch folder`));
  assert.match((await scratchGitRepoRefusal(outsideMain, [scratch], sandbox.git)) ?? '', /repo .* is not under a scratch folder/);
  assert.match((await scratchGitRepoRefusal(plainFolder, [scratch], sandbox.git)) ?? '', /git could not name the common git directory/);
  assert.equal(await scratchGitRepoRefusal(inside, [scratch], sandbox.git), null);
  assert.equal(await scratchGitRepoRefusal(linkedIn, [scratch], sandbox.git), null);
});

const checkout = path.resolve(import.meta.dirname, '..');
const checkoutUnderScratch = scratchRepoRefusal(checkout, SCRATCH_ROOTS) === null;

test('the owner checkout of binnacle is refused as a smoke repo', { skip: checkoutUnderScratch ? `this checkout ${checkout} itself lives under a scratch root, so it cannot stand for the owner checkout` : false }, async () => {
  assert.match(scratchRepoRefusal(checkout, SCRATCH_ROOTS) ?? '', /is not under a scratch folder/);
});

test('a plan turn allows only the plan tool it asked for and denies any other open permission', () => {
  const permission = (tool: string, resolution: PermissionResolution | null): ChatItem => ({ kind: 'permission', id: `p-${tool}`, tool, target: `${tool} target`, detail: null, input: '{}', allowSession: false, resolution });
  assert.equal(planPermissionAnswer([], 'ExitPlanMode'), null);
  assert.equal(planPermissionAnswer([permission('ExitPlanMode', 'allow_once')], 'ExitPlanMode'), null);
  assert.deepEqual(planPermissionAnswer([permission('ExitPlanMode', null)], 'ExitPlanMode'), { choice: 'Allow once', tool: 'ExitPlanMode', target: 'ExitPlanMode target' });
  assert.deepEqual(planPermissionAnswer([permission('Write', 'allow_once'), permission('Bash', null)], 'ExitPlanMode'), { choice: 'Deny', tool: 'Bash', target: 'Bash target' });
});

test('the reply check reads only Claude text after the answered question, not the card line that shows the answer', () => {
  const question = (resolution: QuestionResolution | null): ChatItem => ({ kind: 'question', id: 'q', questions: [], resolution });
  const message = (author: 'Claude' | 'You', text: string): ChatItem => ({ kind: 'message', id: `m-${text}`, author, text });
  const before = message('Claude', 'I will ask about BLUE first');
  assert.equal(claudeTextAfterAnsweredQuestion([before, question({ kind: 'answered', answer: 'blue' })]), '');
  assert.equal(claudeTextAfterAnsweredQuestion([question(null), message('Claude', 'BLUE')]), '');
  assert.equal(claudeTextAfterAnsweredQuestion([before, question({ kind: 'answered', answer: 'blue' }), message('You', 'BLUE'), message('Claude', 'BLUE')]), 'BLUE');
});

test('the questions step checks the repo and the build before it adds the project, refuses a chat that still loads user settings before it types, and logs each chat\'s sources', () => {
  const smoke = readFileSync(new URL('../src/main/smoke.ts', import.meta.url), 'utf8');
  const scenario = smoke.slice(smoke.indexOf('async function questionCardScenario('), smoke.indexOf('function userSettingsStillLoaded('));
  const refusedAt = scenario.indexOf("const refusal = scratchRepoRefusal(repo, SCRATCH_ROOTS) ?? userSettingsStillLoaded();\n  if (refusal !== null) throw new Error(");
  assert.ok(refusedAt > 0);
  assert.ok(refusedAt < scenario.indexOf('projectFor('));
  assert.ok(refusedAt < scenario.indexOf('openChat('));
  const openChat = smoke.slice(smoke.indexOf('async function openChat('), smoke.indexOf('async function answeredQuestion('));
  const sourcesAt = openChat.indexOf('const sources = await chatSettingSources(chat.id);');
  assert.ok(sourcesAt > 0);
  assert.ok(sourcesAt < openChat.indexOf("if (sources.includes('user')) throw new Error("));
  assert.ok(openChat.includes('label: chat.label, sources });'));
  assert.ok(!/settingSources:/.test(smoke));
  assert.ok(smoke.includes("    else if (request.step === 's15-questions') await questionCardScenario(request.repo, context);"));
  assert.ok(smoke.includes(`const QUESTIONS_STEP = '${USER_SETTINGS_LEFT_OUT_STEP}';`));
  assert.ok(smoke.includes('if (__BINNACLE_SMOKE_BUILD__) return null;'));
  assert.deepEqual(SCRATCH_ROOTS, [os.tmpdir(), '/private/tmp']);
});
