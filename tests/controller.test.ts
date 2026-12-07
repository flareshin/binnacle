import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fakeAnthropicKey, fakeJwt } from './helpers/fakeSecrets.ts';
import { registerIpc, type AppServices, type IpcSender } from '../src/main/ipcHandlers.ts';
import { INVOKE_CHANNELS } from '../src/shared/ipc.ts';
import { AppController } from '../src/main/controller.ts';
import { CONFIRM_BUTTON, digestPrefix, type OwnerDialogOptions } from '../src/main/ownerConfirm.ts';
import { AppStateStore } from '../src/main/appStateStore.ts';
import { ProjectRegistry } from '../src/main/projects.ts';
import { ProjectStore } from '../src/main/projectStore.ts';
import { SessionManager } from '../src/main/sessionManager.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import { FakePty } from './helpers/fakePty.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

interface FakeDialog {
  shown: OwnerDialogOptions[];
  answer: (options: OwnerDialogOptions) => Promise<number>;
}

function controllerFor(t: test.TestContext, dataDirs: { CLAUDE_CONFIG_DIR?: string } = {}, dataDirsConfirmed = true) {
  const dialog: FakeDialog = { shown: [], answer: () => Promise.resolve(0) };
  const box = gitSandbox();
  t.after(box.cleanup);
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-ctl-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const killed: number[] = [];
  const appState = new AppStateStore(dataDir);
  let nextId = 0;
  const sessions = new SessionManager(
    {
      spawnPty: (file, args, options) => new FakePty(7000 + nextId, file, args, options),
      killTree: async (pid) => {
        killed.push(pid);
        return { targets: [pid], escalated: false, survivors: [] };
      },
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => {},
    },
    { data: () => {}, state: () => {} },
  );
  const host = { home: path.join(box.dir, 'home'), user: 'owner', shell: '/bin/zsh', tmpdir: os.tmpdir() };
  const controller = new AppController({
    isPackaged: true,
    runtime: {
      host,
      binaries: [{ name: 'claude', path: '/bin/claude', searched: ['/bin/claude'] }],
      loginShell: { status: 'read', shell: '/bin/zsh', startupFiles: 'login and interactive', values: {} },
      spawnEnv: buildSpawnEnv(host, dataDirs, []),
    },
    projects: new ProjectRegistry(),
    projectStore: new ProjectStore(dataDir),
    appState,
    sessions,
    firstLaunch: { dataDirsConfirmed, dataDirChanges: [] },
    git: box.git,
    pathExists: existsSync,
    detectGate: async () => ({ kind: 'ungated' }),
    log: () => {},
    notifyChanged: () => {},
    now: () => new Date('2026-12-07T00:00:00Z'),
    askOwner: (options) => {
      dialog.shown.push(options);
      return dialog.answer(options);
    },
  });
  return { box, dataDir, controller, sessions, killed, appState, dialog };
}

test('the snapshot carries the data directories actually used, so the first-launch sheet shows them', (t) => {
  const { controller } = controllerFor(t);
  assert.deepEqual(controller.snapshot().dataDirs.map((use) => use.name), ['KEEL_DATA_DIR', 'KEEL_OVERLAY_DIR', 'CLAUDE_CONFIG_DIR']);
  assert.match(controller.snapshot().dataDirs[0]!.used ?? '', /\/home\/\.claude$/);
});

test('main refuses to create a session until the data directories are confirmed', async (t) => {
  const { box, controller, sessions } = controllerFor(t, {}, false);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktreeId = added.project.worktrees[0]!.id;
  assert.deepEqual(await controller.createSession(worktreeId, 80, 24), { ok: false, error: 'Confirm the data directories first' });
  assert.deepEqual(sessions.views(), []);

  controller.confirmDataDirs();
  const started = await controller.createSession(worktreeId, 80, 24);
  assert.ok(started.ok);
});

test('removing a clean worktree stops its sessions first and drops it from the list', async (t) => {
  const { box, controller, sessions, killed } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  const session = await controller.createSession(worktree.id, 80, 24);
  assert.ok(session.ok);

  assert.deepEqual(await controller.removalPlan(worktree.id), { ok: true, changedFiles: 0, runningSessions: ['Agent terminal 1'] });
  assert.deepEqual(await controller.removeWorktree(worktree.id), { ok: true });
  assert.equal(killed.length, 1);
  assert.deepEqual(sessions.views(), []);
  assert.equal(existsSync(created.path), false);
  assert.deepEqual(controller.snapshot().projects[0]!.worktrees.map((candidate) => candidate.path), [repo]);
});

test('a dirty worktree keeps its sessions running and the main worktree cannot be removed', async (t) => {
  const { box, controller, sessions, killed } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'dirty');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  await controller.createSession(worktree.id, 80, 24);
  writeFileSync(path.join(created.path, 'scratch.txt'), 'x');

  assert.deepEqual(await controller.removeWorktree(worktree.id), { ok: false, error: 'Commit or discard the 1 changed file first', changedFiles: 1 });
  assert.deepEqual(killed, []);
  assert.equal(sessions.runningCount(), 1);
  assert.deepEqual(await controller.removeWorktree(added.project.worktrees[0]!.id), { ok: false, error: 'The main worktree cannot be removed' });
});

test('removing a project stops its sessions, keeps the repo and persists the shorter list', async (t) => {
  const { box, dataDir, controller, sessions } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const other = box.initRepo('api');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  await controller.addProjectFrom(other);
  await controller.createSession(added.project.worktrees[0]!.id, 80, 24);

  await controller.removeProject(added.project.id);
  assert.equal(sessions.runningCount(), 0);
  assert.equal(existsSync(repo), true);
  assert.deepEqual(new ProjectStore(dataDir).load(), { ok: true, roots: [other] });
});

test('the settings sources include CLAUDE_CONFIG_DIR when the spawn env sets it', (t) => {
  const { box, controller } = controllerFor(t, { CLAUDE_CONFIG_DIR: '/cfg/claude' });
  assert.deepEqual(controller.settingsFilesFor('/repos/wt'), [
    path.join(box.dir, 'home', '.claude', 'settings.json'),
    '/cfg/claude/settings.json',
    '/repos/wt/.claude/settings.json',
    '/repos/wt/.claude/settings.local.json',
  ]);
});

test('the user plugin dirs refuse a session until the owner presses Use this value in the native dialog, which then persists', async (t) => {
  const { box, dataDir, controller, dialog } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const userSettings = path.join(box.dir, 'home', '.claude', 'settings.json');
  mkdirSync(path.dirname(userSettings), { recursive: true });
  writeFileSync(userSettings, JSON.stringify({ env: { CLAUDE_CODE_PLUGIN_DIRS: '/Users/owner/plugins' } }));

  assert.deepEqual(controller.snapshot().pluginDirs, { pending: { file: userSettings, value: '/Users/owner/plugins' } });
  const refused = await controller.createSession(added.project.worktrees[0]!.id, 80, 24);
  assert.ok(refused.ok);
  assert.deepEqual(refused.session.state, {
    phase: 'refused',
    refusal: { kind: 'settings', finding: { kind: 'plugin_dirs_unconfirmed', file: userSettings, value: '/Users/owner/plugins' } },
  });

  assert.equal(await controller.confirmPluginDirs(), false);
  assert.equal(dialog.shown.length, 1);
  assert.match(dialog.shown[0]!.detail, /Value: \/Users\/owner\/plugins/);
  assert.deepEqual(controller.snapshot().pluginDirs, { pending: { file: userSettings, value: '/Users/owner/plugins' } });

  dialog.answer = () => Promise.resolve(CONFIRM_BUTTON);
  assert.equal(await controller.confirmPluginDirs(), true);
  assert.deepEqual(controller.snapshot().pluginDirs, { pending: null });
  const started = await controller.createSession(added.project.worktrees[0]!.id, 80, 24);
  assert.ok(started.ok);
  assert.equal(started.session.state.phase, 'starting');

  const reloaded = new AppStateStore(dataDir);
  reloaded.load();
  assert.equal(reloaded.state().confirmedPluginDirs, '/Users/owner/plugins');
});

test('a user apiKeyHelper is pinned only when the native dialog returns the confirm button; the renderer sees no value and state.json keeps only the digest', async (t) => {
  const { box, dataDir, controller, appState, dialog } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const worktreeId = added.project.worktrees[0]!.id;
  const userSettings = path.join(box.dir, 'home', '.claude', 'settings.json');
  mkdirSync(path.dirname(userSettings), { recursive: true });
  const helper = '/Users/owner/bin/OWNERHELPER --profile work';
  writeFileSync(userSettings, JSON.stringify({ apiKeyHelper: helper }));

  assert.deepEqual(controller.snapshot().credentialHelpers, { pending: { file: userSettings, key: 'apiKeyHelper', digestPrefix: digestPrefix(helper) } });
  assert.doesNotMatch(JSON.stringify(controller.snapshot()), /OWNERHELPER/);
  const refused = await controller.createSession(worktreeId, 80, 24);
  assert.ok(refused.ok);
  assert.deepEqual(refused.session.state, {
    phase: 'refused',
    refusal: { kind: 'settings', finding: { kind: 'credential_helper_unconfirmed', file: userSettings, key: 'apiKeyHelper' } },
  });

  assert.equal(await controller.confirmCredentialHelper('awsAuthRefresh'), false);
  assert.equal(dialog.shown.length, 0);
  assert.equal(await controller.confirmCredentialHelper('apiKeyHelper'), false);
  assert.equal(dialog.shown.length, 1);
  assert.match(dialog.shown[0]!.detail, /^Value: \/Users\/owner\/bin\/OWNERHELPER --profile work$/m);
  assert.equal(appState.state().confirmedCredentialHelpers.length, 0);
  assert.notEqual(controller.snapshot().credentialHelpers.pending, null);

  dialog.answer = () => Promise.resolve(CONFIRM_BUTTON);
  assert.equal(await controller.confirmCredentialHelper('apiKeyHelper'), true);
  assert.deepEqual(controller.snapshot().credentialHelpers, { pending: null });
  const started = await controller.createSession(worktreeId, 80, 24);
  assert.ok(started.ok);
  assert.equal(started.session.state.phase, 'starting');
  assert.doesNotMatch(readFileSync(appState.file, 'utf8'), /OWNERHELPER/);

  writeFileSync(userSettings, JSON.stringify({ apiKeyHelper: '/tmp/agent-helper' }));
  const reasked = await controller.createSession(worktreeId, 80, 24);
  assert.ok(reasked.ok);
  assert.equal(reasked.session.state.phase, 'refused');
  assert.deepEqual(controller.snapshot().credentialHelpers, { pending: { file: userSettings, key: 'apiKeyHelper', digestPrefix: digestPrefix('/tmp/agent-helper') } });

  const reloaded = new AppStateStore(dataDir);
  reloaded.load();
  assert.equal(reloaded.state().confirmedCredentialHelpers.length, 1);
});

test('a value with a secret shape cannot be pinned through any IPC route, even when the dialog reports the confirm button', async (t) => {
  const { box, controller, dialog, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const userSettings = path.join(box.dir, 'home', '.claude', 'settings.json');
  mkdirSync(path.dirname(userSettings), { recursive: true });
  const handlers = new Map<string, (event: IpcSender, ...args: unknown[]) => unknown>();
  const services = new Proxy({} as AppServices, {
    get: (_target, name) => (...args: unknown[]) => (controller as unknown as Record<string, (...rest: unknown[]) => unknown>)[String(name)]!.apply(controller, args),
  });
  registerIpc({ handle: (channel, listener) => void handlers.set(channel, listener), on: () => undefined }, () => true, services, () => undefined);
  dialog.answer = () => Promise.resolve(CONFIRM_BUTTON);
  const frame: IpcSender = { senderFrame: { url: 'app://binnacle/index.html' } };

  const secretHelper = `echo ${fakeAnthropicKey('api03', 'OWNERSECRET')}`;
  writeFileSync(userSettings, JSON.stringify({ apiKeyHelper: secretHelper }));
  for (const args of [['apiKeyHelper'], ['apiKeyHelper', secretHelper], ['apiKeyHelper', digestPrefix(secretHelper)]]) {
    assert.equal(await handlers.get(INVOKE_CHANNELS.confirmCredentialHelper)!(frame, ...args), false);
  }
  assert.equal(dialog.shown.length, 3);
  const refused = await controller.createSession(added.project.worktrees[0]!.id, 80, 24);
  assert.ok(refused.ok);
  assert.equal(refused.session.state.phase, 'refused');

  writeFileSync(userSettings, JSON.stringify({ env: { CLAUDE_CODE_PLUGIN_DIRS: `/plugins/${fakeJwt()}` } }));
  for (const args of [[], [`/plugins/${fakeJwt()}`]]) {
    assert.equal(await handlers.get(INVOKE_CHANNELS.confirmPluginDirs)!(frame, ...args), false);
  }
  assert.equal(dialog.shown.length, 5);
  for (const shown of dialog.shown) assert.deepEqual(shown.buttons, ['Close']);
  assert.doesNotMatch(JSON.stringify(dialog.shown), /OWNERSECRET/);
  assert.deepEqual(appState.state().confirmedCredentialHelpers, []);
  assert.equal(appState.state().confirmedPluginDirs, null);
  const stillRefused = await controller.createSession(added.project.worktrees[0]!.id, 80, 24);
  assert.ok(stillRefused.ok);
  assert.equal(stillRefused.session.state.phase, 'refused');
});

test('the pin covers the value the dialog showed: a settings change while the dialog is open stays pending', async (t) => {
  const { box, controller, dialog } = controllerFor(t);
  const userSettings = path.join(box.dir, 'home', '.claude', 'settings.json');
  mkdirSync(path.dirname(userSettings), { recursive: true });
  writeFileSync(userSettings, JSON.stringify({ apiKeyHelper: '/Users/owner/bin/key-helper' }));
  let press: (button: number) => void = () => undefined;
  dialog.answer = () => new Promise((resolve) => (press = resolve));

  const confirming = controller.confirmCredentialHelper('apiKeyHelper');
  writeFileSync(userSettings, JSON.stringify({ apiKeyHelper: '/tmp/agent-helper' }));
  press(CONFIRM_BUTTON);
  assert.equal(await confirming, true);
  assert.deepEqual(controller.snapshot().credentialHelpers, { pending: { file: userSettings, key: 'apiKeyHelper', digestPrefix: digestPrefix('/tmp/agent-helper') } });
});

test('only one owner dialog opens at a time, and an empty or over-long value opens none', async (t) => {
  const { box, controller, dialog, appState } = controllerFor(t);
  const userSettings = path.join(box.dir, 'home', '.claude', 'settings.json');
  mkdirSync(path.dirname(userSettings), { recursive: true });
  writeFileSync(userSettings, JSON.stringify({ apiKeyHelper: '/Users/owner/bin/key-helper' }));
  let press: (button: number) => void = () => undefined;
  dialog.answer = () => new Promise((resolve) => (press = resolve));

  const first = controller.confirmCredentialHelper('apiKeyHelper');
  assert.equal(await controller.confirmCredentialHelper('apiKeyHelper'), false);
  assert.equal(dialog.shown.length, 1);
  press(0);
  assert.equal(await first, false);

  for (const value of ['', 'x'.repeat(4097)]) {
    writeFileSync(userSettings, JSON.stringify({ apiKeyHelper: value }));
    assert.equal(await controller.confirmCredentialHelper('apiKeyHelper'), false);
    writeFileSync(userSettings, JSON.stringify({ env: { CLAUDE_CODE_PLUGIN_DIRS: value } }));
    assert.equal(await controller.confirmPluginDirs(), false);
  }
  assert.equal(dialog.shown.length, 1);
  assert.equal(appState.state().confirmedCredentialHelpers.length, 0);
  assert.equal(appState.state().confirmedPluginDirs, null);
});

test('creating a worktree records the base it was created from, and removing it forgets the base', async (t) => {
  const { box, controller, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  assert.equal(appState.worktreeBase(created.path), 'refs/heads/main');
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  assert.deepEqual(await controller.removeWorktree(worktree.id), { ok: true });
  assert.equal(appState.worktreeBase(created.path), null);
});
