import { randomUUID } from 'node:crypto';
import { accessSync, existsSync, readFileSync, statSync, watch as watchOnDisk } from 'node:fs';
import { access, constants, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, Notification, protocol, screen, session as electronSession, shell } from 'electron';
import { APP_INDEX_URL, APP_SCHEME, appAssetHeaders, resolveAppAsset } from './appProtocol.ts';
import { EVENT_CHANNELS, isTranscriptKind, type AppMetrics } from '../shared/ipc.ts';
import type { ShownRemovals, ThemeChoice } from '../shared/menu.ts';
import { settingsChangedNoticeText, waitingNoticeName, type Notice, type NoticeTarget } from '../shared/notice.ts';
import { appMenuTemplate, ShownFact, type FinderPlace } from './appMenu.ts';
import { aboutPanelOptions } from './aboutPanel.ts';
import { denyEveryPermission } from './permissions.ts';
import { dockBadgeRefresher } from './dockBadge.ts';
import { asksInTerminal, isAwaitingOwner } from '../shared/ownerAttention.ts';
import { devDockIconPath } from './devDockIcon.ts';
import { problemReportUrl } from './problemReport.ts';
import { resetZoomOnFirstLoad, zoomMainWindow } from './windowZoom.ts';
import { refusedSwitch } from './startupSwitches.ts';
import { finderTarget, MAIN_LOG_NAME } from './finderPlaces.ts';
import { ArtifactReader } from './artifacts.ts';
import { electronArtifactPainter } from './artifactRenderElectron.ts';
import { DiffReader, showDiffFileInFinder } from './diff.ts';
import { oneReadAtATime, readWorktreeFiles } from './worktreeFiles.ts';
import type { WorktreeFiles } from '../shared/worktreeFiles.ts';
import { AgentMemoryReader, memoryReport, type SessionRoot } from './memory.ts';
import { NoticeCenter, type NativeNotice } from './noticeCenter.ts';
import { chimesInApp, KeelUpdateNotices, sessionIsOnScreen, VerdictNotices, WaitingNotices } from './notices.ts';
import appCss from '../renderer/styles/app.css?raw';
import { openApprovalDialog } from './approvalDialog.ts';
import { execGh, findGh } from './pullRequest.ts';
import { askInOwnerWindow } from './ownerWindow.ts';
import { openOwnerWindow } from './ownerWindowElectron.ts';
import { keepWindowBackgroundInTheme, windowBackground } from './windowBackground.ts';
import { bringToFront, keepWindowBounds, MIN_WINDOW_SIZE, readStoredBounds, restoredPlacement, windowBoundsFile, writeStoredBounds, type Rect } from './windowBounds.ts';
import type { OwnerWindowOptions } from './ownerWindowPage.ts';
import { binaryDirs, binaryPath, resolveBinaries, resolveClaude } from './binaries.ts';
import { pickedClaudeFile, readClaudeFileFacts, type PickedFileFacts } from './claudeChoice.ts';
import { AppController, PROJECTS_REREAD_MIN_INTERVAL_MS, type Runtime } from './controller.ts';
import { detectGate, execKeel } from './gateCheck.ts';
import { GateProvider } from './gateProvider.ts';
import { focusedSelectionId } from './selection.ts';
import { gatedReposFile, readGatedRegistry, readOriginKey } from './gatedRegistry.ts';
import { readRegistryRows, RegistryWatch } from './registryWatch.ts';
import { detectKeel, execSetupCommand, INSTALL_SCRIPT_NAME, keelCheckoutDir, KeelSetup, UPDATE_SCRIPT_NAME } from './keelSetup.ts';
import { checkKeelUpdate, KEEL_UPDATE_RECHECK_MS } from './keelUpdate.ts';
import { KEEL_README_COMMANDS } from '../shared/keelSetup.ts';
import { folderPresence, gitRunnerFor } from './git.ts';
import { readGitStatus } from './gitStatus.ts';
import { registerIpc, type IpcMainLike } from './ipcHandlers.ts';
import { createFileLogger, type Logger } from './log.ts';
import { FIRES_LOG, keelLogsDir, readLogTail, sessionDenies, type SessionDeny } from './keelLogs.ts';
import { ChatSession } from './chat/chatSession.ts';
import { sdkSavedSessions } from './chat/sdkHistory.ts';
import { startSdkQuery } from './chat/sdkQuery.ts';
import { readGuard } from './codex/codexGuard.ts';
import { CodexSession } from './codex/codexSession.ts';
import { codexTurnStarter, findCodex } from './codex/codexTurn.ts';
import { execShellRunner, readLoginShellValues } from './loginShell.ts';
import { spawnNodePty } from './nodePty.ts';
import { isAppFrame } from './appFrame.ts';
import { AppStateStore, loggedDelayedSave, openTabsIn, STATE_FILE } from './appStateStore.ts';
import { PROCESS_ONLY_CONFIRMATION_KEY } from './confirmationKey.ts';
import { openKeychainConfirmationKey } from './confirmationKeyElectron.ts';
import { processStartTime, psProcessLookup, reapRecordedSessions } from './orphans.ts';
import { listProcessMemory, osProcessControl, readForeground } from './processControl.ts';
import { killSessionTree, type KillOptions } from './processTree.ts';
import { runPtyProbe } from './probe.ts';
import { ProgressNotes, PROGRESS_DIR_NAME, WorktreeProgress } from './progressNotes.ts';
import { ProjectRegistry } from './projects.ts';
import { folderWatchOver, WorktreeListWatch } from './worktreeListWatch.ts';
import { ProjectStore } from './projectStore.ts';
import { quitGuard, quitPrompt, QUIT_RESPONSE, sessionsToAskAbout } from './quitGuard.ts';
import { SessionManager } from './sessionManager.ts';
import { loadAppState, servicesWhileStarting, themeChoiceSaver, type StartedApp } from './startup.ts';
import { claudeUserConfigDir, hooksDisabledIn, keelPluginDisabledIn, keelPluginEnabled, projectSettingsFiles, watchSettings, type SettingsPolicy } from './settingsEnv.ts';
import { runSmoke, SMOKE_PATH_ENABLED, smokeRequest, type SmokeOutput } from './smoke.ts';
import { sdkLatestSessionTitle } from './sdkSessionTitle.ts';
import { readsSessionConfigDir, WorktreeTitleReader } from './worktreeTitles.ts';
import { buildSpawnEnv, hostIdentityFrom, KEEL_OVERLAY_DIR_DEFAULT } from './spawnEnv.ts';
import { TerminalHooks } from './terminalHooks.ts';
import { canWrite, installOnExit, spawnDetachedHelper, tidyUpdatesAtStart, updatePlace, updaterDeps, type UpdateRequestOptions } from './update/electronUpdater.ts';
import { startsFromHere } from './moveFirst.ts';
import { reloadMainWindow, rendererGoneHandler } from './windowReload.ts';
import { clearInstallFailure, INSTALL_FAILURE_FILE, readInstallFailure, writeInstallFailure } from './update/installHelper.ts';
import { updateOverrides } from './update/releaseKeys.ts';
import { startUpdateSchedule } from './update/schedule.ts';
import { updateControls, type UpdateControls } from './update/updateControls.ts';
import { Updater } from './update/updater.ts';

const RENDERER_ROOT = path.join(import.meta.dirname, '../renderer');
const PRELOAD_SCRIPT = path.join(import.meta.dirname, '../preload/index.cjs');
const ESTIMATE_REFRESH_MS = 500;

const killTree = (pid: number, options?: KillOptions) => killSessionTree(pid, osProcessControl, options);

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true } }]);

const smoke = smokeRequest(process.env);
if (smoke?.userData) app.setPath('userData', smoke.userData);
const UPDATE_OVERRIDES = updateOverrides(__BINNACLE_SMOKE_BUILD__, process.env);

const refusedStartSwitch = app.isPackaged ? refusedSwitch(process.argv, (name) => app.commandLine.hasSwitch(name)) : null;
if (refusedStartSwitch !== null) {
  console.error(`binnacle: refused to start with --${refusedStartSwitch}`);
  app.exit(1);
} else if (app.requestSingleInstanceLock()) void main();
else app.quit();

async function main(): Promise<void> {
  await app.whenReady();
  const devDockIcon = devDockIconPath(app.isPackaged, app.getAppPath());
  if (devDockIcon !== null) app.dock?.setIcon(devDockIcon);
  const log = createFileLogger(path.join(app.getPath('logs'), MAIN_LOG_NAME));
  const dataDir = app.getPath('userData');
  log('app.start', { version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, pid: process.pid, dataDir });
  const place = updatePlace(app.isPackaged, process.execPath, canWrite);
  if (!(await startsFromHere(place, { ask: async (prompt) => (await dialog.showMessageBox(prompt)).response, log }))) {
    app.quit();
    return;
  }

  denyEveryPermission(electronSession.defaultSession, log);
  app.setAboutPanelOptions(aboutPanelOptions(app.getName(), app.getVersion(), readPackageJson(log)));
  serveRenderer(log);
  let window: BrowserWindow | null = createWindow(log, dataDir);
  window.on('closed', () => {
    window = null;
  });
  let isQuitting = () => false;
  const rendererGone = rendererGoneHandler({ reload: () => reloadMainWindow(window, log), isQuitting: () => isQuitting(), now: () => performance.now(), log });
  window.webContents.on('render-process-gone', (_event, details) => rendererGone(details));
  const appMenu = installAppMenu(() => window, log, (choice) => saveThemeChoice(choice), () => void services.updateCheck());
  const applyTheme = appMenu.applyTheme;
  const noticeCenter = new NoticeCenter({
    supported: () => Notification.isSupported(),
    create: electronNotice,
    banner: (notice) => window?.webContents.send(EVENT_CHANNELS.noticeBanner, notice),
    focus: (target) => focusNoticeTarget(window, target),
    log,
  });
  const starting = startServices(dataDir, log, () => window, noticeCenter, applyTheme, appMenu.showTabCount, appMenu.showRemovals);
  const saveThemeChoice = themeChoiceSaver(starting, applyTheme);
  const services = servicesWhileStarting(starting, {
    isPackaged: app.isPackaged,
    metrics: (roots) => readMetrics(roots),
    pickFolder: () => pickFolder(window),
    pickClaudeFile: () => pickClaudeFile(window),
    quit: () => app.quit(),
    reloadWindow: () => reloadMainWindow(window, log),
    openApproval: (gate, chainId) => openApprovalDialog({ confirmChain: (id) => gate.confirmChain(id), showOwnerWindow: (options) => askOwner(window, options, log), log }, chainId),
  });
  registerIpc(ipcMain as unknown as IpcMainLike, isAppFrame, services, log);
  app.on('second-instance', () => {
    if (window) bringToFront(window);
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => log('app.will_quit'));
  app.on('quit', (_event, exitCode) => log('app.quit', { exitCode }));

  let started: Services;
  try {
    started = await starting;
  } catch (error) {
    log('app.start_failed', { message: error instanceof Error ? error.message : String(error) });
    return;
  }
  const { runtime, sessions, gate, controller, smokeOutput, updates, flushState } = started;
  isQuitting = () => sessions.isQuitting();
  log('app.services_ready', {});
  window?.on('focus', () => {
    void controller.rereadProjects('window_focus');
    gate.readSelectedGit();
  });
  quitAfterClosingSessions(started, () => window, path.join(dataDir, INSTALL_FAILURE_FILE), log);
  startUpdateSchedule({ check: () => updates.automaticCheck(), automatic: () => updates.view().automatic, timer: { set: (run, delayMs) => setTimeout(run, delayMs) } });
  await controller.checkKeel();
  window?.webContents.send(EVENT_CHANNELS.appChanged);
  window?.webContents.send(EVENT_CHANNELS.gateChanged);
  setInterval(() => sessions.refreshEstimates(), ESTIMATE_REFRESH_MS);
  setInterval(() => controller.startKeelUpdateCheck(), KEEL_UPDATE_RECHECK_MS);
  gate.startPolling();

  await probeClaude(runtime, log);
  if (smoke && SMOKE_PATH_ENABLED) {
    await runSmoke(smoke, { controller, sessions, gate, log, window, smokeOutput, noticeCenter, setTheme: applyTheme, metrics: () => services.metrics(), quit: () => app.quit(), updates });
  }
  else if (smoke) log('smoke.ignored', { packaged: app.isPackaged });
}

const CONFIRMATION_EXIT_GRACE_MS = 1500;

interface Services extends StartedApp {
  finishConfirmationSave(): Promise<void>;
  runtime: Runtime;
  controller: AppController;
  sessions: SessionManager;
  gate: GateProvider;
  diff: DiffReader;
  worktreeFiles: (worktreeId: string) => Promise<WorktreeFiles>;
  smokeOutput: SmokeOutput;
  updates: UpdateControls;
  flushState(): void;
  stopPainter(): void;
}

async function startServices(
  dataDir: string,
  log: Logger,
  currentWindow: () => BrowserWindow | null,
  noticeCenter: NoticeCenter,
  applyTheme: (choice: ThemeChoice) => void,
  showTabCount: (count: number | null) => void,
  showRemovals: (removals: ShownRemovals | null) => void,
): Promise<Services> {
  const appState = new AppStateStore(dataDir, loggedDelayedSave(log, path.join(dataDir, STATE_FILE)));
  loadAppState(appState, applyTheme, log);
  const confirmationKey = SMOKE_PATH_ENABLED ? Promise.resolve(PROCESS_ONLY_CONFIRMATION_KEY) : openKeychainConfirmationKey(dataDir, log);
  await reapRecordedSessions({ list: () => appState.state().spawned, clear: () => appState.clearSpawns() }, psProcessLookup, killTree, log);

  const checked = appState.useConfirmationKey(await confirmationKey);
  log('confirmations.checked', { ...checked });
  const runtime = await prepareRuntime(log, appState.state().chosenClaudePath);
  const restoresSessions = readsSessionConfigDir(runtime.host.home, process.env, runtime.spawnEnv);
  const loginShellValues = runtime.loginShell.status === 'read' ? runtime.loginShell.values : null;
  const dataDirChanges = appState.seeDataDirs(loginShellValues);
  const firstLaunch = { recheck: checked.dataDirs !== 'none', dataDirsConfirmed: appState.dataDirsConfirmedFor(loginShellValues ?? {}), dataDirChanges };
  log('first_launch.state', { ...firstLaunch, stateFile: appState.file });

  let gate: GateProvider | null = null;
  const showCurrentTabCount = () => showTabCount(controller.shownTabCount());
  const showShownWorktree = () => {
    showCurrentTabCount();
    showRemovals(controller.shownRemovals());
  };
  const refreshDockBadge = dockBadgeRefresher({
    queueLength: () => gate?.snapshot().queue.length ?? 0,
    liveChatItems: () => sessions.views().filter((view) => isTranscriptKind(view.kind) && sessions.isRunning(view.id)).map((view) => sessions.chatItems(view.id)),
    terminalsAsking: () => sessions.views().filter((view) => asksInTerminal(view.state)).length,
    setBadge: (text) => app.dock?.setBadge(text),
  });
  const worktreeListWatch = new WorktreeListWatch({
    isFolder: (folder) => statSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false,
    watchFolder: folderWatchOver(watchOnDisk, log),
    timer: { set: (run, delayMs) => setTimeout(run, delayMs), clear: (handle) => clearTimeout(handle as NodeJS.Timeout) },
    reread: () => controller.rereadProjects('worktree_folder_changed'),
    rereadRetryMs: PROJECTS_REREAD_MIN_INTERVAL_MS,
  });
  app.on('will-quit', () => worktreeListWatch.close());
  const projects = new ProjectRegistry(folderPresence, (roots) => worktreeListWatch.watchRoots(roots));
  const progress = new WorktreeProgress(
    new ProgressNotes(path.join(dataDir, PROGRESS_DIR_NAME), () => new Date()),
    (worktreeId) => projects.worktreePath(worktreeId),
    (worktreeId) => currentWindow()?.webContents.send(EVENT_CHANNELS.progressChanged, worktreeId),
  );
  const waitingNotices = new WaitingNotices();
  const verdictNotices = new VerdictNotices();
  const keelUpdateNotices = new KeelUpdateNotices();
  const smokeOutput: SmokeOutput = new Map();
  const terminalHooks = await TerminalHooks.start(log);
  app.on('will-quit', () => terminalHooks?.close());
  const sessions: SessionManager = new SessionManager(
    {
      spawnPty: spawnNodePty,
      killTree,
      readForeground,
      now: () => performance.now(),
      newSessionId: randomUUID,
      log,
      watchSettings: (files, handlers, scope): (() => void) => watchSettings(files, (): SettingsPolicy => controller.settingsPolicy(), handlers, { keelPluginFiles: scope.keelPluginFiles, keelUserSettingsFile: scope.keelUserSettingsFile }),
      records: {
        spawned: (pid, sessionId) => void recordSpawn(appState, sessions, pid, sessionId, log),
        released: (pid) => appState.removeSpawn(pid),
      },
      ...(restoresSessions ? { openTabs: openTabsIn(appState) } : {}),
      progress,
      ...(terminalHooks !== null && { terminalHooks }),
      startTabForChat: (worktreeId, kind) => controller.startTabForChat(worktreeId, kind),
      startCodex: (request, events) => new CodexSession({ startTurn: codexTurnStarter(), log }, events, request),
      startChat: (request, events) =>
        new ChatSession({ startQuery: startSdkQuery, now: () => performance.now(), log, readDenies: (sessionId) => readSessionDenies(runtime, sessionId), permissionPromptsDeniedIn: () => controller.permissionPromptsDeniedIn() }, events, request),
    },
    {
      chatItem: (sessionId, item) => {
        currentWindow()?.webContents.send(EVENT_CHANNELS.chatItem, sessionId, item);
        if (item.kind === 'permission' || item.kind === 'question') refreshDockBadge();
      },
      chatDelivery: (sessionId, delivery) => currentWindow()?.webContents.send(EVENT_CHANNELS.chatDeliveryChanged, sessionId, delivery),
      chatAuth: () => currentWindow()?.webContents.send(EVENT_CHANNELS.appChanged),
      chatControls: () => currentWindow()?.webContents.send(EVENT_CHANNELS.appChanged),
      chatUsage: () => currentWindow()?.webContents.send(EVENT_CHANNELS.appChanged),
      permissionsOrHooksChanged: (sessionId, file) => {
        const worktreeId = sessions.worktreeOf(sessionId);
        const label = sessions.views().find((view) => view.id === sessionId)?.label;
        if (worktreeId === undefined || label === undefined) return;
        const worktreeName = waitingNoticeName(projects.locate(worktreeId)?.worktree.path ?? worktreeId);
        const notice: Notice = { text: settingsChangedNoticeText(worktreeName, label, file), target: { kind: 'session', worktreeId, sessionId } };
        currentWindow()?.webContents.send(EVENT_CHANNELS.noticeBanner, notice);
      },
      data: (sessionId, data) => {
        if (SMOKE_PATH_ENABLED) smokeOutput.set(sessionId, ((smokeOutput.get(sessionId) ?? '') + data).slice(0, 64 * 1024));
        currentWindow()?.webContents.send(EVENT_CHANNELS.sessionData, sessionId, data);
      },
      state: (sessionId, state) => {
        log('session.state', { sessionId, state });
        currentWindow()?.webContents.send(EVENT_CHANNELS.sessionState, sessionId, state);
        refreshDockBadge();
        showShownWorktree();
        if (state.phase === 'ended' || state.phase === 'error') currentWindow()?.webContents.send(EVENT_CHANNELS.appChanged);
        const worktreeId = sessions.worktreeOf(sessionId);
        if (worktreeId === undefined) return;
        if (state.phase === 'waiting' || state.phase === 'ended') void gate?.refresh(worktreeId, 'turn_end');
        const worktree = projects.locate(worktreeId)?.worktree;
        const windowFocused = currentWindow()?.isFocused() ?? false;
        const onScreen = sessionIsOnScreen(sessionId, appState.state().selection?.sessionId ?? null, windowFocused);
        const awaitsDecision = asksInTerminal(state) || sessions.chatItems(sessionId).some(isAwaitingOwner);
        const notice = waitingNotices.onState({ sessionId, worktreeId, worktreeName: waitingNoticeName(worktree?.path ?? worktreeId), state, awaitsDecision, onScreen, windowFocused, ownerTyped: sessions.ownerTypedInto(sessionId), now: performance.now() });
        if (notice === null) return;
        void noticeCenter.sendWhereTheOwnerLooks(notice, windowFocused);
        if (chimesInApp({ windowFocused, state, noticeSound: appState.state().preferences.noticeSound })) shell.beep();
      },
    },
  );

  const storage = await confirmationKey;
  void storage.pendingSave?.then(() => currentWindow()?.webContents.send(EVENT_CHANNELS.appChanged));
  const git = gitRunnerFor(runtime.spawnEnv);
  const notifyChanged = () => {
    currentWindow()?.webContents.send(EVENT_CHANNELS.appChanged);
    refreshDockBadge();
    showShownWorktree();
  };
  const registryFile = gatedReposFile(runtime.spawnEnv.KEEL_OVERLAY_DIR ?? path.join(runtime.host.home, KEEL_OVERLAY_DIR_DEFAULT));
  const keelSetup = new KeelSetup({
    isPackaged: app.isPackaged,
    now: () => new Date(),
    probe: () =>
      detectKeel({
        home: runtime.host.home,
        env: runtime.spawnEnv,
        nodePath: binaryPath(runtime.binaries, 'node'),
        isExecutable,
        pathExists: existsSync,
        pluginEnabled: (file) => keelPluginEnabled(file),
        run: execSetupCommand,
      }),
    projectDisablesKeel: (cwd) => keelPluginDisabledIn(projectSettingsFiles(cwd)),
    hooksDisabled: (cwd) => hooksDisabledIn([path.join(claudeUserConfigDir(runtime.host.home, runtime.spawnEnv), 'settings.json'), ...projectSettingsFiles(cwd)]),
    readRegistry: () => readGatedRegistry(registryFile),
    installScript: () => bundledScript(INSTALL_SCRIPT_NAME),
    updateScript: () => bundledScript(UPDATE_SCRIPT_NAME),
    readUpdate: () => checkKeelUpdate(git, keelCheckoutDir(runtime.host.home)),
    onUpdateRead: (update, updateButtonUsable) => {
      const notice = keelUpdateNotices.onUpdateRead(update, updateButtonUsable);
      if (notice) void noticeCenter.sendWhereTheOwnerLooks(notice, currentWindow()?.isFocused() ?? false);
    },
    openTerminal: ([file, ...args]) => execSetupCommand(file ?? '', args, runtime.spawnEnv),
    copyCommands: () => clipboard.writeText(KEEL_README_COMMANDS),
    seen: () => appState.state().keelSetupSeen,
    markSeen: () => appState.markKeelSetupSeen(),
    log,
    notifyChanged,
  });
  const openInMacOs = ([file, ...args]: readonly string[]) => execSetupCommand(file ?? '', args, runtime.spawnEnv);
  const controller: AppController = new AppController({
    findCodex: () => findCodex(isExecutable),
    readCodexGuard: () => readGuard({ home: runtime.host.home, env: runtime.spawnEnv, isExecutable, run: execSetupCommand }),
    isPackaged: app.isPackaged,
    runtime,
    projects,
    projectStore: new ProjectStore(dataDir),
    appState,
    sessions,
    firstLaunch,
    git,
    pathExists: existsSync,
    detectGate: (cwd) => detectGate(execKeel, binaryPath(runtime.binaries, 'keel'), cwd, runtime.spawnEnv),
    keelSetup,
    log,
    notifyChanged,
    shownWorktreeChanged: showShownWorktree,
    now: () => new Date(),
    askOwner: (options) => askOwner(currentWindow(), options, log),
    runKeel: execKeel,
    ghPath: () => findGh(existsSync),
    runGh: execGh(runtime.spawnEnv),
    applyTheme,
    claudeFileFacts,
    resolveClaude: (chosenClaude) => resolveClaude(runtime.host.home, isExecutable, chosenClaude),
    savedSessions: restoresSessions ? sdkSavedSessions : null,
    openInMacOs,
  });
  await controller.restoreProjects();
  await controller.restoreSessions();
  gate = new GateProvider({
    runKeel: execKeel,
    readGit: (worktreePath) => readGitStatus(git, worktreePath),
    registry: new RegistryWatch({
      read: () => readRegistryRows(registryFile),
      lastSeen: appState.state().lastSeenRegistryRows,
      remember: (rows) => appState.rememberRegistryRows(rows),
      now: () => new Date(),
      log,
    }),
    originKey: (projectRoot) => readOriginKey(git, projectRoot),
    keelPath: binaryPath(runtime.binaries, 'keel'),
    env: runtime.spawnEnv,
    logsDir: keelLogsDir(runtime.spawnEnv),
    worktrees: () =>
      projects.views().flatMap((project) => project.worktrees.map((worktree) => ({ id: worktree.id, path: worktree.path, projectRoot: project.root }))),
    selectedWorktreeId: () =>
      focusedSelectionId(
        currentWindow()?.isFocused() ?? false,
        appState.state().selection,
        projects.views().flatMap((project) => project.worktrees),
      ),
    sessionIdsIn: (worktreeId) => sessions.sessionIdsEverIn(worktreeId),
    readLogTail: (file) => readLogTail(file),
    now: () => new Date(),
    log,
    notifyChanged: () => {
      currentWindow()?.webContents.send(EVENT_CHANNELS.gateChanged);
      refreshDockBadge();
    },
    viewRead: (view) => {
      const notice = verdictNotices.onGateView(view);
      if (notice) void noticeCenter.send(notice);
    },
  });
  const diff = new DiffReader(git, (worktreeId) => {
    const location = projects.locate(worktreeId);
    if (!location) return null;
    const mainWorktree = location.project.worktrees.find((worktree) => worktree.path === location.project.root);
    return { worktreePath: location.worktree.path, projectRoot: location.project.root, mainBranch: mainWorktree?.branch ?? null, recordedBase: appState.worktreeBase(location.worktree.path) };
  });
  const showDiffFile = (worktreeId: string, file: string) => showDiffFileInFinder(diff, { open: openInMacOs, log }, worktreeId, file);
  const titles = new WorktreeTitleReader({
    latestSessionTitle: sdkLatestSessionTitle,
    worktrees: () => projects.views().flatMap((project) => project.worktrees),
    promptedChatIdsIn: (worktreeId) => sessions.promptedChatIdsEverIn(worktreeId),
    readsSessionConfigDir: readsSessionConfigDir(runtime.host.home, process.env, runtime.spawnEnv),
    log,
  });
  const worktreeFiles = oneReadAtATime((worktreeId) => readWorktreeFiles(git, projects.worktreePath(worktreeId)));
  const painter = electronArtifactPainter({ deviceScale: () => displayScaleOf(currentWindow()), log });
  currentWindow()?.on('closed', () => painter.stop());
  const artifacts = new ArtifactReader(git, (worktreeId) => projects.worktreePath(worktreeId), undefined, { painter });
  const updates = await startUpdates(dataDir, log, currentWindow, () => appState.state().preferences.checkForUpdates);
  return { runtime, controller, sessions, gate, diff, showDiffFileInFinder: showDiffFile, worktreeFiles, artifacts, progress, titles, smokeOutput, updates, finishConfirmationSave: () => storage.finishBeforeExit(CONFIRMATION_EXIT_GRACE_MS), flushState: () => appState.flush(), stopPainter: () => painter.stop() };
}

async function startUpdates(dataDir: string, log: Logger, currentWindow: () => BrowserWindow | null, automatic: () => boolean): Promise<UpdateControls> {
  const host = {
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    userData: dataDir,
    version: app.getVersion(),
    arch: process.arch,
    request: (options: UpdateRequestOptions) => net.request(options),
    overrides: UPDATE_OVERRIDES,
  };
  const failureFile = path.join(dataDir, INSTALL_FAILURE_FILE);
  const installFailure = await readInstallFailure(failureFile, log);
  await tidyUpdatesAtStart(host, installFailure, log);
  const updates = updateControls({
    makeUpdater: (onChange) => new Updater(updaterDeps(host, { onChange, log })),
    runningVersion: host.version,
    automatic,
    installFailure,
    clearInstallFailure: () => clearInstallFailure(failureFile, log),
    publish: (view) => currentWindow()?.webContents.send(EVENT_CHANNELS.updateChanged, view),
    quit: () => app.quit(),
    log,
  });
  log('update.start', { state: updates.view().state, installFailure: updates.view().installFailure });
  return updates;
}

async function readSessionDenies(runtime: Runtime, sessionId: string): Promise<SessionDeny[]> {
  const tail = await readLogTail(path.join(keelLogsDir(runtime.spawnEnv), FIRES_LOG));
  return tail.kind === 'read' ? sessionDenies(tail.lines, sessionId) : [];
}

const agentMemoryReader = new AgentMemoryReader(listProcessMemory);

async function readMetrics(roots: SessionRoot[]): Promise<AppMetrics> {
  const metrics = app.getAppMetrics().map((metric) => ({ pid: metric.pid, type: metric.type, name: metric.name, workingSetKb: metric.memory.workingSetSize }));
  return memoryReport(metrics, await agentMemoryReader.read(roots));
}

interface InstalledAppMenu {
  applyTheme: (choice: ThemeChoice) => void;
  showTabCount: (count: number | null) => void;
  showRemovals: (removals: ShownRemovals | null) => void;
}

function installAppMenu(currentWindow: () => BrowserWindow | null, log: Logger, onThemeChosen: (choice: ThemeChoice) => void, checkForUpdates: () => void): InstalledAppMenu {
  let theme: ThemeChoice = 'system';
  const install = () => {
    const template = appMenuTemplate(
      {
        send: (command) => currentWindow()?.webContents.send(EVENT_CHANNELS.menuCommand, command),
        setTheme: onThemeChosen,
        showInFinder: (place) => {
          showPlaceInFinder(place, log);
        },
        checkForUpdates,
        reportProblem: () => openProblemReport(log),
        zoom: (step) => zoomMainWindow(currentWindow(), step, log),
      },
      theme,
      shownTabs.fact,
      shownRemovals.fact,
    );
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  };
  function applyTheme(choice: ThemeChoice): void {
    theme = choice;
    nativeTheme.themeSource = choice;
    log('theme.set', { choice, darkColors: nativeTheme.shouldUseDarkColors });
    install();
  }
  const shownTabs = new ShownFact<number>(install);
  const shownRemovals = new ShownFact<ShownRemovals>(install);
  install();
  return { applyTheme, showTabCount: (count) => shownTabs.show(count), showRemovals: (removals) => shownRemovals.show(removals) };
}

function electronNotice(text: string): NativeNotice {
  const notification = new Notification({ title: 'binnacle', body: text });
  return {
    onShow: (listener) => notification.on('show', () => listener()),
    onFailed: (listener) => notification.on('failed', (_event, error) => listener(error)),
    onClick: (listener) => notification.on('click', () => listener()),
    onClose: (listener) => notification.on('close', () => listener()),
    show: () => notification.show(),
  };
}

function displayScaleOf(window: BrowserWindow | null): number {
  const display = window === null ? screen.getPrimaryDisplay() : screen.getDisplayMatching(window.getBounds());
  return display.scaleFactor;
}

function focusNoticeTarget(window: BrowserWindow | null, target: NoticeTarget): void {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  window.webContents.send(EVENT_CHANNELS.noticeFocus, target);
}

function askOwner(parent: BrowserWindow | null, options: OwnerWindowOptions, log: Logger): Promise<number> {
  return askInOwnerWindow({ appCss, open: (page) => openOwnerWindow(parent, page), now: () => performance.now(), log }, options);
}

async function recordSpawn(appState: AppStateStore, sessions: SessionManager, pid: number, sessionId: string, log: Logger): Promise<void> {
  try {
    const startedAt = await processStartTime(pid);
    if (startedAt === null || !sessions.isRunning(sessionId)) return;
    appState.addSpawn({ pid, startedAt, sessionId });
  } catch (error) {
    log('state.record_failed', { pid, message: error instanceof Error ? error.message : String(error) });
  }
}

async function prepareRuntime(log: Logger, chosenClaude: string | null): Promise<Runtime> {
  const host = hostIdentityFrom(process.env, { home: os.homedir(), user: os.userInfo().username, tmpdir: os.tmpdir() });
  const binaries = await resolveBinaries(host.home, isExecutable, chosenClaude);
  const dirs = binaryDirs(binaries);
  const loginShell = await readLoginShellValues(host.shell, execShellRunner(buildSpawnEnv(host, {}, dirs)));
  const spawnEnv = buildSpawnEnv(host, loginShell.status === 'read' ? loginShell.values : {}, dirs);
  log('runtime.ready', {
    binaries: binaries.map(({ name, path: found }) => ({ name, path: found })),
    loginShell: loginShell.status === 'read'
      ? { status: 'read', shell: loginShell.shell, startupFiles: loginShell.startupFiles, setNames: Object.keys(loginShell.values) }
      : loginShell,
    spawnEnvNames: Object.keys(spawnEnv),
    spawnPath: spawnEnv.PATH,
  });
  return { host, binaries, chosenClaudeAtStart: chosenClaude, loginShell, spawnEnv };
}

async function probeClaude(runtime: Runtime, log: Logger): Promise<void> {
  const claude = binaryPath(runtime.binaries, 'claude');
  if (claude === null) {
    log('probe.claude_version', { status: 'not_found' });
    return;
  }
  const result = await runPtyProbe(spawnNodePty, killTree, {
    file: claude,
    args: ['--version'],
    cwd: runtime.host.tmpdir,
    env: runtime.spawnEnv,
  });
  log('probe.claude_version', { via: 'node-pty', file: claude, ...result });
}

async function pickFolder(window: BrowserWindow | null): Promise<string | null> {
  const picked = window
    ? await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
    : await dialog.showOpenDialog({ properties: ['openDirectory'] });
  const folder = picked.filePaths[0];
  return picked.canceled || folder === undefined ? null : folder;
}

function createWindow(log: Logger, dataDir: string): BrowserWindow {
  const boundsFile = windowBoundsFile(dataDir);
  const window = new BrowserWindow({
    ...restoredPlacement(
      readStoredBounds(boundsFile),
      screen.getAllDisplays().map((display) => display.workArea),
    ),
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    title: 'binnacle',
    titleBarStyle: 'hiddenInset',
    backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: PRELOAD_SCRIPT,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  keepWindowBackgroundInTheme(window, nativeTheme);
  const contents = window.webContents;
  resetZoomOnFirstLoad(contents);
  keepWindowBounds(window, (bounds) => saveWindowBounds(boundsFile, bounds, log), { set: (run, delayMs) => setTimeout(run, delayMs), clear: (handle) => clearTimeout(handle as NodeJS.Timeout) });
  contents.setWindowOpenHandler(({ url }) => {
    log('window.open_denied', { url });
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event) => {
    log('window.navigation_denied', { url: event.url });
    event.preventDefault();
  });
  contents.on('console-message', (event) => {
    log('renderer.console', { level: event.level, message: event.message, source: event.sourceId, line: event.lineNumber });
  });
  contents.on('preload-error', (_event, preloadPath, error) => log('renderer.preload_error', { preloadPath, message: error.message }));
  contents.on('did-fail-load', (_event, code, description) => log('renderer.load_failed', { code, description }));
  contents.on('did-finish-load', () => log('renderer.loaded', { url: contents.getURL() }));
  void window.loadURL(APP_INDEX_URL);
  return window;
}

function saveWindowBounds(file: string, bounds: Rect, log: Logger): void {
  try {
    writeStoredBounds(file, bounds);
  } catch (error) {
    log('window.bounds_not_saved', { message: error instanceof Error ? error.message : String(error) });
  }
}

function serveRenderer(log: Logger): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const asset = resolveAppAsset(RENDERER_ROOT, request.url);
    if (asset === null) {
      log('protocol.refused', { url: request.url });
      return new Response(null, { status: 404 });
    }
    try {
      return new Response(await readFile(asset.file), { headers: appAssetHeaders(RENDERER_ROOT, asset) });
    } catch (error) {
      log('protocol.read_failed', { url: request.url, message: error instanceof Error ? error.message : String(error) });
      return new Response(null, { status: 404 });
    }
  });
}

function openProblemReport(log: Logger): void {
  const url = problemReportUrl({ appVersion: app.getVersion(), macosVersion: process.getSystemVersion(), arch: process.arch });
  log('help.report_problem', { url });
  shell.openExternal(url).catch((error: unknown) => log('help.report_problem_failed', { message: error instanceof Error ? error.message : String(error) }));
}

function readPackageJson(log: Logger): string | null {
  const file = path.join(app.getAppPath(), 'package.json');
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    log('app.package_json_unread', { file, message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}


function quitAfterClosingSessions(started: Services, currentWindow: () => BrowserWindow | null, failureFile: string, log: Logger): void {
  const { sessions, updates, gate, flushState, stopPainter } = started;
  const unattended = smoke !== null && SMOKE_PATH_ENABLED;
  const guard = quitGuard({
    sessionsToEnd: () => sessionsToAskAbout({ liveSessions: sessions.liveCount(), installRequested: updates.installRequested(), unattended }),
    askToQuit: (count) => askToQuit(currentWindow(), count, sessions.liveCount('shell')),
    requestQuit: () => app.quit(),
    whenQuitting: () => {
      gate.stop();
      stopPainter();
    },
    closeAll: () => {
      log('app.quit_running', { running: sessions.runningCount() });
      return sessions.closeAll();
    },
    beforeExit: async (sessionsClosed) => {
      flushState();
      await started.finishConfirmationSave();
      const outcome = await installOnExit(sessionsClosed, {
        installRequested: () => updates.installRequested(),
        writeFailure: (reason) => writeInstallFailure(failureFile, reason, log),
        installPaths: () => updates.installPaths(),
        spawnHelper: (args) => spawnDetachedHelper(args, log),
        appPid: process.pid,
        failureFile,
        opener: UPDATE_OVERRIDES.opener,
        log,
      });
      log('update.quit_outcome', { outcome });
    },
    exit: (code) => app.exit(code),
    log,
    now: () => performance.now(),
  });
  app.on('before-quit', guard.beforeQuit);
  currentWindow()?.on('close', guard.windowClose);
}

async function askToQuit(window: BrowserWindow | null, sessions: number, shells: number): Promise<boolean> {
  const prompt = quitPrompt(sessions, shells);
  if (window === null) return (await dialog.showMessageBox(prompt)).response === QUIT_RESPONSE;
  bringToFront(window);
  return (await dialog.showMessageBox(window, prompt)).response === QUIT_RESPONSE;
}

function showPlaceInFinder(place: FinderPlace, log: Logger): void {
  const dirs = { logs: app.getPath('logs'), data: app.getPath('userData'), resources: app.isPackaged ? process.resourcesPath : app.getAppPath(), stateFile: STATE_FILE };
  const target = finderTarget(place, dirs, existsSync);
  log('help.show_in_finder', { place, kind: target.kind });
  if (target.kind === 'item') shell.showItemInFolder(target.path);
  else void shell.openPath(target.path);
}

function bundledScript(name: string): string | null {
  if (!app.isPackaged) return null;
  const script = path.join(process.resourcesPath, name);
  try {
    accessSync(script, constants.X_OK);
    return script;
  } catch {
    return null;
  }
}

async function pickClaudeFile(window: BrowserWindow | null): Promise<string | null> {
  const options: Electron.OpenDialogOptions = { title: 'Choose claude', message: 'Choose the claude file binnacle should run.', buttonLabel: 'Choose', properties: ['openFile', 'showHiddenFiles', 'noResolveAliases'] };
  const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  return pickedClaudeFile(picked);
}

function claudeFileFacts(file: string): Promise<PickedFileFacts> {
  return readClaudeFileFacts(file, { isFile: async (picked) => (await stat(picked)).isFile(), isExecutable });
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

