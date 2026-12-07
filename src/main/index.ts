import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, constants } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, session as electronSession } from 'electron';
import { EVENT_CHANNELS, type AppMetrics, type OpenApprovalResult } from '../shared/ipc.ts';
import { APPROVAL_DIALOG_BUTTONS, approvalDialogText } from './approvalDialog.ts';
import { binaryDirs, binaryPath, resolveBinaries } from './binaries.ts';
import { AppController, type Runtime } from './controller.ts';
import { detectGate, execKeel } from './gateCheck.ts';
import { GateProvider } from './gateProvider.ts';
import { gitRunnerFor } from './git.ts';
import { registerIpc, type IpcMainLike, type IpcSender } from './ipcHandlers.ts';
import { createFileLogger, type Logger } from './log.ts';
import { keelLogsDir, readLogTail } from './keelLogs.ts';
import { execShellRunner, readLoginShellValues } from './loginShell.ts';
import { spawnNodePty } from './nodePty.ts';
import { AppStateStore } from './appStateStore.ts';
import { processStartTime, psProcessLookup, reapOrphans } from './orphans.ts';
import { osProcessControl } from './processControl.ts';
import { killSessionTree } from './processTree.ts';
import { runPtyProbe } from './probe.ts';
import { ProjectRegistry } from './projects.ts';
import { ProjectStore } from './projectStore.ts';
import { beforeQuitHandler } from './quitGuard.ts';
import { SessionManager } from './sessionManager.ts';
import { watchSettings, type SettingsPolicy } from './settingsEnv.ts';
import { runSmoke, SMOKE_PATH_ENABLED, smokeRequest, type SmokeOutput } from './smoke.ts';
import { buildSpawnEnv, hostIdentityFrom } from './spawnEnv.ts';

const RENDERER_INDEX = path.join(import.meta.dirname, '../renderer/index.html');
const PRELOAD_SCRIPT = path.join(import.meta.dirname, '../preload/index.cjs');
const ESTIMATE_REFRESH_MS = 500;

const killTree = (pid: number) => killSessionTree(pid, osProcessControl);

const smoke = smokeRequest(process.env);
if (smoke?.userData) app.setPath('userData', smoke.userData);

if (app.requestSingleInstanceLock()) void main();
else app.quit();

async function main(): Promise<void> {
  await app.whenReady();
  const log = createFileLogger(path.join(app.getPath('logs'), 'main.log'));
  const dataDir = app.getPath('userData');
  log('app.start', { version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, pid: process.pid, dataDir });

  const appState = new AppStateStore(dataDir);
  const stateLoad = appState.load();
  if (!stateLoad.ok) log('state.load_failed', { file: appState.file, error: stateLoad.error });
  await reapEarlierSessions(appState, log);

  const runtime = await prepareRuntime(log);
  const loginShellValues = runtime.loginShell.status === 'read' ? runtime.loginShell.values : null;
  const dataDirChanges = appState.seeDataDirs(loginShellValues);
  const firstLaunch = { dataDirsConfirmed: appState.dataDirsConfirmedFor(loginShellValues ?? {}), dataDirChanges };
  log('first_launch.state', { ...firstLaunch, stateFile: appState.file });

  let window: BrowserWindow | null = null;
  let gate: GateProvider | null = null;
  const smokeOutput: SmokeOutput = new Map();
  const sessions: SessionManager = new SessionManager(
    {
      spawnPty: spawnNodePty,
      killTree,
      now: () => performance.now(),
      newSessionId: randomUUID,
      log,
      watchSettings: (files, onFinding): (() => void) => watchSettings(files, (): SettingsPolicy => controller.settingsPolicy(), onFinding),
      records: {
        spawned: (pid, sessionId) => void recordSpawn(appState, sessions, pid, sessionId, log),
        released: (pid) => appState.removeSpawn(pid),
      },
    },
    {
      data: (sessionId, data) => {
        if (SMOKE_PATH_ENABLED) smokeOutput.set(sessionId, ((smokeOutput.get(sessionId) ?? '') + data).slice(0, 64 * 1024));
        window?.webContents.send(EVENT_CHANNELS.sessionData, sessionId, data);
      },
      state: (sessionId, state) => {
        log('session.state', { sessionId, state });
        window?.webContents.send(EVENT_CHANNELS.sessionState, sessionId, state);
        const worktreeId = sessions.worktreeOf(sessionId);
        if (worktreeId !== undefined && (state.phase === 'waiting' || state.phase === 'ended')) void gate?.refresh(worktreeId, 'turn_end');
      },
    },
  );

  const notifyChanged = () => window?.webContents.send(EVENT_CHANNELS.appChanged);
  const git = gitRunnerFor(runtime.spawnEnv);
  const projects = new ProjectRegistry();
  const controller: AppController = new AppController({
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
    log,
    notifyChanged,
    now: () => new Date(),
  });
  await controller.restoreProjects();
  gate = new GateProvider({
    runKeel: execKeel,
    keelPath: binaryPath(runtime.binaries, 'keel'),
    env: runtime.spawnEnv,
    logsDir: keelLogsDir(runtime.spawnEnv, runtime.host.home),
    worktrees: () =>
      projects.views().flatMap((project) => project.worktrees.map((worktree) => ({ id: worktree.id, path: worktree.path, projectRoot: project.root }))),
    sessionIdsIn: (worktreeId) => sessions.sessionIdsEverIn(worktreeId),
    readLogTail: (file) => readLogTail(file),
    now: () => new Date(),
    log,
    notifyChanged: () => window?.webContents.send(EVENT_CHANNELS.gateChanged),
  });
  const gateProvider = gate;

  denyAllPermissionRequests();
  window = createWindow(log);
  window.on('closed', () => {
    window = null;
  });
  registerIpc(ipcMain as unknown as IpcMainLike, isAppFrame, {
    snapshot: () => controller.snapshot(),
    metrics: (): AppMetrics => ({
      totalMb: Math.round(app.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) / 1024),
    }),
    addProject: async () => {
      const folder = await pickFolder(window);
      return folder === null ? { ok: false, error: 'Cancelled' } : controller.addProjectFrom(folder);
    },
    createSession: (worktreeId, cols, rows) => controller.createSession(worktreeId, cols, rows),
    closeSession: (sessionId) => controller.closeSession(sessionId),
    removeProject: (projectId) => controller.removeProject(projectId),
    listBases: (projectId) => controller.listBases(projectId),
    createWorktree: (projectId, base, branch) => controller.createWorktree(projectId, base, branch),
    removalPlan: (worktreeId) => controller.removalPlan(worktreeId),
    removeWorktree: (worktreeId) => controller.removeWorktree(worktreeId),
    confirmDataDirs: () => controller.confirmDataDirs(),
    confirmPluginDirs: (value) => controller.confirmPluginDirs(value),
    quit: () => app.quit(),
    gateSnapshot: () => gateProvider.snapshot(),
    focusWorktree: (worktreeId) => void gateProvider.refresh(worktreeId, 'focus'),
    openApproval: (chainId) => openApprovalDialog(gateProvider, chainId, window, log),
    writeInput: (sessionId, data) => sessions.write(sessionId, data),
    resize: (sessionId, cols, rows) => sessions.resize(sessionId, cols, rows),
  }, log);
  setInterval(() => sessions.refreshEstimates(), ESTIMATE_REFRESH_MS);
  gateProvider.startPolling();
  app.on('before-quit', () => gateProvider.stop());
  quitAfterClosingSessions(sessions, log);
  app.on('window-all-closed', () => app.quit());

  await probeClaude(runtime, log);
  if (smoke && SMOKE_PATH_ENABLED) await runSmoke(smoke, { controller, sessions, gate: gateProvider, log, window, smokeOutput, quit: () => app.quit() });
  else if (smoke) log('smoke.ignored', { packaged: app.isPackaged });
}

async function openApprovalDialog(gate: GateProvider, chainId: string, window: BrowserWindow | null, log: Logger): Promise<OpenApprovalResult> {
  const confirmed = await gate.confirmChain(chainId);
  if (!confirmed.ok) return confirmed;
  const { message, detail } = approvalDialogText(confirmed);
  const options = { type: 'none' as const, message, detail, buttons: [...APPROVAL_DIALOG_BUTTONS], defaultId: 0, cancelId: 0, noLink: true };
  log('approval.dialog_shown', { chainId, message, detail });
  if (window) await dialog.showMessageBox(window, options);
  else await dialog.showMessageBox(options);
  return { ok: true };
}

async function reapEarlierSessions(appState: AppStateStore, log: Logger): Promise<void> {
  const records = appState.state().spawned;
  try {
    const entries = await reapOrphans(records, psProcessLookup, killTree);
    for (const entry of entries) log(entry.outcome === 'reaped' ? 'orphan.reaped' : 'orphan.left_alone', { ...entry });
  } catch (error) {
    log('orphan.scan_failed', { records: records.length, message: error instanceof Error ? error.message : String(error) });
  }
  if (records.length > 0) appState.clearSpawns();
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

async function prepareRuntime(log: Logger): Promise<Runtime> {
  const host = hostIdentityFrom(process.env, { home: os.homedir(), user: os.userInfo().username, tmpdir: os.tmpdir() });
  const binaries = await resolveBinaries(host.home, isExecutable);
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
  return { host, binaries, loginShell, spawnEnv };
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

function createWindow(log: Logger): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 560,
    title: 'binnacle',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: PRELOAD_SCRIPT,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  const contents = window.webContents;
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
  contents.on('render-process-gone', (_event, details) => log('renderer.gone', { ...details }));
  contents.on('did-finish-load', () => log('renderer.loaded', { url: contents.getURL() }));
  void window.loadFile(RENDERER_INDEX);
  return window;
}

function denyAllPermissionRequests(): void {
  electronSession.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
}

function isAppFrame(event: IpcSender): boolean {
  const url = event.senderFrame?.url;
  if (!url?.startsWith('file:')) return false;
  return fileURLToPath(url) === RENDERER_INDEX;
}

function quitAfterClosingSessions(sessions: SessionManager, log: Logger): void {
  const handler = beforeQuitHandler({
    closeAll: () => {
      log('app.quit_running', { running: sessions.runningCount() });
      return sessions.closeAll();
    },
    quit: () => app.quit(),
    log,
  });
  app.on('before-quit', handler);
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

