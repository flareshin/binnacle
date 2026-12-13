import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { AppSnapshot } from '../src/shared/ipc.ts';
import type { ThemeChoice } from '../src/shared/menu.ts';
import { DEFAULT_PREFERENCES } from '../src/shared/preferences.ts';
import type { UpdateView } from '../src/shared/update.ts';
import { loadAppState, servicesWhileStarting, themeChoiceSaver, type StartedApp } from '../src/main/startup.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const UPDATE_VIEW: UpdateView = { runningVersion: '0.1.0', automatic: true, state: { phase: 'idle', checkedAt: null, foundNothing: false }, installFailure: null };

const READY_SNAPSHOT = { loginShell: { status: 'read', shell: '/bin/zsh', startupFiles: 'login only', values: {} } } as unknown as AppSnapshot;

function fakeStarted(calls: string[]): StartedApp {
  return {
    controller: {
      snapshot: () => READY_SNAPSHOT,
      addProjectFrom: async () => ({ ok: false, error: 'Git failed' }),
      chooseClaudeAt: async (file: string) => {
        calls.push(`chooseClaudeAt ${file}`);
        return { status: 'chosen' as const, path: file };
      },
      createSession: async (worktreeId: string) => {
        calls.push(`createSession ${worktreeId}`);
        return { ok: false, error: 'stub' };
      },
      closeSession: async () => ({ closed: true }),
      sessionHold: async () => null,
      removeProject: async () => undefined,
      listBases: async () => ({ ok: false, error: 'stub' }),
      createWorktree: async () => ({ ok: false, error: 'stub' }),
      removalPlan: async () => ({ ok: false, error: 'stub' }),
      removeWorktree: async () => ({ ok: false, error: 'stub' }),
      confirmDataDirs: () => void calls.push('confirmDataDirs'),
      confirmPluginDirs: async () => true,
      confirmCredentialHelper: async () => true,
    },
    sessions: { write: () => undefined, resize: () => undefined, liveRoots: () => [{ sessionId: 's1', label: 'Agent terminal 1', pid: 4242 }] },
    gate: { snapshot: () => ({ gates: [], queue: [{ chainId: 'rv-1234567890', repo: 'o/r', worktreeIds: [] }] }), refresh: async () => undefined },
    titles: { read: async () => ({ w1: 'keel 업데이트 연동' }) },
    updates: {
      view: () => UPDATE_VIEW,
      check: async () => void calls.push('updateCheck'),
      dismissInstallFailure: async () => void calls.push('dismissInstallFailure'),
      install: () => calls.push('updateInstall') > 0,
    },
  } as unknown as StartedApp;
}

function shell() {
  return {
    isPackaged: true,
    metrics: async () => ({ totalMb: 1, budgetMb: 1536, level: 'normal' as const, app: [], agents: { kind: 'read' as const, mb: 0, processes: [] } }),
    pickFolder: async () => null,
    pickClaudeFile: async () => null,
    quit: () => undefined,
    reloadWindow: () => undefined,
    openApproval: async () => ({ ok: true as const }),
  };
}

test('choosing claude hands main the file macOS returned, and a cancelled dialog reaches no controller', async () => {
  const calls: string[] = [];
  const cancelled = servicesWhileStarting(Promise.resolve(fakeStarted(calls)), shell());
  assert.deepEqual(await cancelled.chooseClaude(), { status: 'cancelled' });
  assert.deepEqual(calls, []);
  const picked = servicesWhileStarting(Promise.resolve(fakeStarted(calls)), { ...shell(), pickClaudeFile: async () => '/Users/owner/.nvm/bin/claude' });
  assert.deepEqual(await picked.chooseClaude(), { status: 'chosen', path: '/Users/owner/.nvm/bin/claude' });
  assert.deepEqual(calls, ['chooseClaudeAt /Users/owner/.nvm/bin/claude']);
});

test('before the runtime is ready the window gets a reading-login-shell snapshot, and session start waits for it', async () => {
  const starting = deferred<StartedApp>();
  const calls: string[] = [];
  const services = servicesWhileStarting(starting.promise, shell());

  const early = services.snapshot();
  assert.deepEqual(early.loginShell, { status: 'reading' });
  assert.equal(early.firstLaunch.dataDirsConfirmed, false);
  assert.deepEqual(early.projects, []);
  assert.deepEqual(early.binaries, []);
  assert.deepEqual(services.gateSnapshot(), { gates: [], queue: [], showUnread: [] });
  assert.deepEqual(await services.worktreeTitles(), {});
  assert.equal(await services.confirmPluginDirs(), false);
  assert.equal(await services.confirmCredentialHelper('apiKeyHelper'), false);
  services.confirmDataDirs();

  let settled = false;
  const created = services.createSession('w1', 80, 24, 'terminal').then((result) => {
    settled = true;
    return result;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  assert.deepEqual(calls, []);

  starting.resolve(fakeStarted(calls));
  assert.deepEqual(await created, { ok: false, error: 'stub' });
  assert.deepEqual(calls, ['createSession w1']);
  assert.equal(services.snapshot(), READY_SNAPSHOT);
  assert.equal(services.gateSnapshot().queue.length, 1);
  assert.deepEqual(await services.worktreeTitles(), { w1: 'keel 업데이트 연동' });
});

test('memory is read with no session roots while starting and with the live session roots once ready', async () => {
  const starting = deferred<StartedApp>();
  const seen: unknown[] = [];
  const services = servicesWhileStarting(starting.promise, { ...shell(), metrics: async (roots) => {
    seen.push(roots);
    return shell().metrics();
  } });
  await services.metrics();
  starting.resolve(fakeStarted([]));
  await starting.promise;
  await services.metrics();
  assert.deepEqual(seen, [[], [{ sessionId: 's1', label: 'Agent terminal 1', pid: 4242 }]]);
});

test('a preferences change is dropped while starting and reaches the controller once ready', async () => {
  const starting = deferred<StartedApp>();
  const saved: unknown[] = [];
  const services = servicesWhileStarting(starting.promise, shell());
  assert.equal(services.setPreferences({ terminalFontSize: 16 }), false);
  assert.deepEqual(services.snapshot().preferences, { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 5000, terminalScreenReader: false, checkForUpdates: true, noticeSound: true, editor: 'none' });

  const started = fakeStarted([]);
  starting.resolve({ ...started, controller: { ...started.controller, setPreferences: (patch: unknown) => saved.push(patch) > 0 } } as StartedApp);
  await starting.promise;
  assert.equal(services.setPreferences({ terminalFontSize: 16 }), true);
  assert.deepEqual(saved, [{ terminalFontSize: 16 }]);
});

test('the update view, a check, an install and a dismissed install failure wait until the services are ready, and none runs before', async () => {
  const starting = deferred<StartedApp>();
  const calls: string[] = [];
  const services = servicesWhileStarting(starting.promise, shell());
  const view = services.updateView();
  const checked = services.updateCheck();
  const installed = services.updateInstall();
  const dismissed = services.dismissInstallFailure();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);

  starting.resolve(fakeStarted(calls));
  assert.equal(await view, UPDATE_VIEW);
  await checked;
  assert.equal(await installed, true);
  await dismissed;
  assert.deepEqual(calls, ['updateCheck', 'updateInstall', 'dismissInstallFailure']);
});

function fakeAppState(loaded: { ok: true } | { ok: false; error: string }, theme: ThemeChoice) {
  const order: string[] = [];
  return {
    order,
    file: '/data/state.json',
    load: () => {
      order.push('load');
      return loaded;
    },
    state: () => {
      order.push('state');
      return { preferences: { ...DEFAULT_PREFERENCES, theme } } as ReturnType<Parameters<typeof loadAppState>[0]['state']>;
    },
  };
}

test('at startup the state is loaded first and then its stored theme is applied', () => {
  const applied: ThemeChoice[] = [];
  const logged: string[] = [];
  const appState = fakeAppState({ ok: true }, 'dark');
  loadAppState(appState, (choice) => void applied.push(choice), (event) => void logged.push(event));
  assert.deepEqual(appState.order, ['load', 'state']);
  assert.deepEqual(applied, ['dark']);
  assert.deepEqual(logged, []);
});

test('a state file that fails to load is logged and the theme it falls back to is still applied', () => {
  const applied: ThemeChoice[] = [];
  const logged: Array<[string, unknown]> = [];
  loadAppState(fakeAppState({ ok: false, error: 'state.json has version 9' }, 'system'), (choice) => void applied.push(choice), (event, fields) => void logged.push([event, fields]));
  assert.deepEqual(applied, ['system']);
  assert.deepEqual(logged, [['state.load_failed', { file: '/data/state.json', error: 'state.json has version 9' }]]);
});

test('a theme picked in the menu is saved through the controller once the app has started', async () => {
  const starting = deferred<{ controller: { setTheme(choice: ThemeChoice): void } }>();
  const saved: ThemeChoice[] = [];
  const appliedDirectly: ThemeChoice[] = [];
  const saveThemeChoice = themeChoiceSaver(starting.promise, (choice) => void appliedDirectly.push(choice));
  saveThemeChoice('dark');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(saved.length, 0);

  starting.resolve({ controller: { setTheme: (choice) => void saved.push(choice) } });
  await new Promise((resolve) => setImmediate(resolve));
  saveThemeChoice('light');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saved, ['dark', 'light']);
  assert.deepEqual(appliedDirectly, []);
});

test('when the app failed to start, a theme picked in the menu is applied without being saved', async () => {
  const appliedDirectly: ThemeChoice[] = [];
  const saveThemeChoice = themeChoiceSaver(Promise.reject<{ controller: { setTheme(choice: ThemeChoice): void } }>(new Error('no login shell')), (choice) => void appliedDirectly.push(choice));
  saveThemeChoice('dark');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(appliedDirectly, ['dark']);
});

test('main applies the stored theme while the state loads and saves a theme picked from the menu', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.ok(main.includes('const appMenu = installAppMenu(() => window, log, (choice) => saveThemeChoice(choice), () => void services.updateCheck());\n  const applyTheme = appMenu.applyTheme;'));
  assert.ok(main.includes('const starting = startServices(dataDir, log, () => window, noticeCenter, applyTheme, appMenu.showTabCount, appMenu.showRemovals);'));
  assert.ok(main.includes('const saveThemeChoice = themeChoiceSaver(starting, applyTheme);'));
  assert.ok(main.includes('  const appState = new AppStateStore(dataDir, loggedDelayedSave(log, path.join(dataDir, STATE_FILE)));\n  loadAppState(appState, applyTheme, log);\n'));
  assert.ok(main.includes('        setTheme: onThemeChosen,'));
});

test('main removes update leftovers and reads the last install failure before the updater exists, checks on the schedule only after the services are ready, and starts the install helper only as the last step before exit', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  const leftovers = main.indexOf('await tidyUpdatesAtStart(host, installFailure, log);');
  const updater = main.indexOf('makeUpdater: (onChange) => new Updater(updaterDeps(host, { onChange, log })),');
  assert.ok(leftovers > 0 && updater > leftovers);
  assert.ok(main.indexOf("log('app.services_ready', {});") < main.indexOf('startUpdateSchedule({'));
  assert.ok(main.includes('publish: (view) => currentWindow()?.webContents.send(EVENT_CHANNELS.updateChanged, view),'));
  assert.ok(main.includes('      const outcome = await installOnExit(sessionsClosed, {'));
  assert.ok(main.includes('        spawnHelper: (args) => spawnDetachedHelper(args, log),'));
  assert.ok(main.includes('        appPid: process.pid,'));
  assert.ok(main.includes('        opener: UPDATE_OVERRIDES.opener,'));
  assert.ok(main.includes('const UPDATE_OVERRIDES = updateOverrides(__BINNACLE_SMOKE_BUILD__, process.env);'));
  assert.ok(main.includes('  const installFailure = await readInstallFailure(failureFile, log);'));
  assert.ok(main.includes('    clearInstallFailure: () => clearInstallFailure(failureFile, log),'));
  assert.ok(main.includes('  quitAfterClosingSessions(started, () => window, path.join(dataDir, INSTALL_FAILURE_FILE), log);'));
  assert.ok(main.includes('    exit: (code) => app.exit(code),'));
});

test('while starting the snapshot says the last selection is not read yet and a selection is dropped; once ready it reaches the controller', async () => {
  const starting = deferred<StartedApp>();
  const saved: unknown[] = [];
  const services = servicesWhileStarting(starting.promise, shell());
  assert.deepEqual(services.snapshot().lastSelection, { kind: 'starting' });
  assert.equal(services.setSelection('w1', null), false);
  const started = fakeStarted([]);
  starting.resolve({ ...started, controller: { ...started.controller, setSelection: (worktreeId: string, sessionId: string | null) => saved.push([worktreeId, sessionId]) > 0 } } as StartedApp);
  await starting.promise;
  assert.equal(services.setSelection('w1', null), true);
  assert.deepEqual(saved, [['w1', null]]);
});

test('a push waits for the services, hands back what the controller answered, and has the gate read again for that worktree once the push has settled', async () => {
  const starting = deferred<StartedApp>();
  const services = servicesWhileStarting(starting.promise, shell());
  const order: string[] = [];
  const started = fakeStarted([]);
  const pushed = { ok: true as const, branch: 'feat/login', commit: 'a'.repeat(40) };
  starting.resolve({
    ...started,
    controller: {
      ...started.controller,
      pushWorktree: async (worktreeId: string) => {
        order.push(`push ${worktreeId}`);
        return pushed;
      },
      openPullRequest: async (worktreeId: string) => {
        order.push(`pull request ${worktreeId}`);
        return { ok: false as const, error: 'No pull request opened: cancelled' };
      },
    },
    gate: { ...started.gate, refresh: async (worktreeId: string, reason: string) => void order.push(`refresh ${worktreeId} ${reason}`) },
  } as unknown as StartedApp);
  assert.equal(await services.pushWorktree('w1'), pushed);
  assert.deepEqual(order, ['push w1', 'refresh w1 after-push']);
  assert.deepEqual(await services.openPullRequest('w1'), { ok: false, error: 'No pull request opened: cancelled' });
  assert.deepEqual(order, ['push w1', 'refresh w1 after-push', 'pull request w1']);
});

test('a progress note added from the window is signed You by main, and the list is read by worktree id once the services are ready', async () => {
  const added: string[][] = [];
  const started = {
    ...fakeStarted([]),
    progress: {
      view: (worktreeId: string) => ({ kind: 'read' as const, notes: [], file: `/data/progress/${worktreeId}.md` }),
      add: (worktreeId: string, who: string, text: string) => {
        added.push([worktreeId, who, text]);
        return { ok: true as const };
      },
    },
  } as unknown as StartedApp;
  const services = servicesWhileStarting(Promise.resolve(started), shell());
  assert.deepEqual(await services.progressList('w1'), { kind: 'read', notes: [], file: '/data/progress/w1.md' });
  assert.deepEqual(await services.progressAdd('w1', 'tests pass'), { ok: true });
  assert.deepEqual(added, [['w1', 'You', 'tests pass']]);
});
