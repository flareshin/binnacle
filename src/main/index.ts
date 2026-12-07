import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { access, constants } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, session as electronSession, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  SEND_CHANNELS,
  type AddProjectResult,
  type AppMetrics,
  type AppSnapshot,
  type BinaryView,
  type CreateSessionResult,
  type LoginShellView,
} from '../shared/ipc.ts';
import { binaryDirs, binaryPath, resolveBinaries } from './binaries.ts';
import { runGit } from './git.ts';
import { isSessionId, isTerminalDimension, isTerminalInput, isWorktreeId } from './ipcArgs.ts';
import { createFileLogger, type Logger } from './log.ts';
import { readLoginShellValues, type ShellRunner } from './loginShell.ts';
import { spawnNodePty } from './nodePty.ts';
import { osProcessControl } from './processControl.ts';
import { killSessionTree } from './processTree.ts';
import { runPtyProbe } from './probe.ts';
import { ProjectRegistry } from './projects.ts';
import { SESSION_CAP, SessionManager } from './sessionManager.ts';
import { buildSpawnEnv, hostIdentityFrom, type HostIdentity, type SpawnEnv } from './spawnEnv.ts';

const RENDERER_INDEX = path.join(import.meta.dirname, '../renderer/index.html');
const PRELOAD_SCRIPT = path.join(import.meta.dirname, '../preload/index.cjs');
const ESTIMATE_REFRESH_MS = 500;
const SMOKE_REPO_VARIABLE = 'BINNACLE_SMOKE_REPO';
const SMOKE_PATH_ENABLED = !app.isPackaged || __BINNACLE_SMOKE_BUILD__;
const SMOKE_OUTPUT_TIMEOUT_MS = 20_000;
const SMOKE_SETTLE_MS = 4000;
const SMOKE_OUTPUT_LIMIT = 64 * 1024;
const ANSI_SEQUENCE = /\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g;

interface Runtime {
  host: HostIdentity;
  binaries: BinaryView[];
  loginShell: LoginShellView;
  spawnEnv: SpawnEnv;
}

const killTree = (pid: number) => killSessionTree(pid, osProcessControl);

void main();

async function main(): Promise<void> {
  await app.whenReady();
  const log = createFileLogger(path.join(app.getPath('logs'), 'main.log'));
  log('app.start', { version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, pid: process.pid });

  const runtime = await prepareRuntime(log);
  const projects = new ProjectRegistry();
  let window: BrowserWindow | null = null;
  const smokeOutput = new Map<string, string>();
  const sessions = new SessionManager(
    { spawnPty: spawnNodePty, killTree, now: () => performance.now(), newSessionId: randomUUID, log },
    {
      data: (sessionId, data) => {
        if (SMOKE_PATH_ENABLED) smokeOutput.set(sessionId, ((smokeOutput.get(sessionId) ?? '') + data).slice(0, SMOKE_OUTPUT_LIMIT));
        window?.webContents.send(EVENT_CHANNELS.sessionData, sessionId, data);
      },
      state: (sessionId, state) => {
        log('session.state', { sessionId, phase: state.phase });
        window?.webContents.send(EVENT_CHANNELS.sessionState, sessionId, state);
      },
    },
  );

  denyAllPermissionRequests();
  window = createWindow(log);
  window.on('closed', () => {
    window = null;
  });
  const notifyChanged = () => window?.webContents.send(EVENT_CHANNELS.appChanged);
  registerIpc({ runtime, projects, sessions, log, getWindow: () => window, notifyChanged });
  setInterval(() => sessions.refreshEstimates(), ESTIMATE_REFRESH_MS);
  quitAfterClosingSessions(sessions, log);
  app.on('window-all-closed', () => app.quit());

  await probeClaude(runtime, log);
  const smokeRepo = process.env[SMOKE_REPO_VARIABLE];
  if (SMOKE_PATH_ENABLED && smokeRepo) {
    await runSmoke(smokeRepo, { runtime, projects, sessions, log, window, notifyChanged, smokeOutput });
  } else if (smokeRepo) {
    log('smoke.ignored', { packaged: app.isPackaged });
  }
}

async function prepareRuntime(log: Logger): Promise<Runtime> {
  const host = hostIdentityFrom(process.env, { home: os.homedir(), user: os.userInfo().username, tmpdir: os.tmpdir() });
  const binaries = await resolveBinaries(host.home, isExecutable);
  const dirs = binaryDirs(binaries);
  const loginShell = await readLoginShellValues(host.shell, shellRunner(buildSpawnEnv(host, {}, dirs)));
  const spawnEnv = buildSpawnEnv(host, loginShell.status === 'read' ? loginShell.values : {}, dirs);
  log('runtime.ready', {
    binaries: binaries.map(({ name, path: found }) => ({ name, path: found })),
    loginShell: loginShell.status === 'read'
      ? { status: 'read', shell: loginShell.shell, setNames: Object.keys(loginShell.values) }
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

interface IpcContext {
  runtime: Runtime;
  projects: ProjectRegistry;
  sessions: SessionManager;
  log: Logger;
  getWindow: () => BrowserWindow | null;
  notifyChanged: () => void;
}

function registerIpc({ runtime, projects, sessions, log, getWindow, notifyChanged }: IpcContext): void {
  const handle = <Result>(channel: string, handler: (...args: unknown[]) => Promise<Result> | Result) => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!isAppFrame(event)) throw new Error(`refused ${channel} from ${event.senderFrame?.url ?? 'unknown frame'}`);
      return handler(...args);
    });
  };
  const listen = (channel: string, handler: (...args: unknown[]) => void) => {
    ipcMain.on(channel, (event: IpcMainEvent, ...args: unknown[]) => {
      if (isAppFrame(event)) handler(...args);
      else log('ipc.refused', { channel });
    });
  };

  handle(INVOKE_CHANNELS.snapshot, (): AppSnapshot => ({
    isPackaged: app.isPackaged,
    loginShell: runtime.loginShell,
    binaries: runtime.binaries,
    projects: projects.views(),
    sessions: sessions.views(),
    sessionCap: SESSION_CAP,
  }));

  handle(INVOKE_CHANNELS.metrics, (): AppMetrics => {
    const workingSetKb = app.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0);
    return { totalMb: Math.round(workingSetKb / 1024) };
  });

  handle(INVOKE_CHANNELS.addProject, async (): Promise<AddProjectResult> => {
    const window = getWindow();
    const picked = window
      ? await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    const folder = picked.filePaths[0];
    if (picked.canceled || folder === undefined) return { ok: false, error: 'Cancelled' };
    const result = await projects.addFromFolder(folder, (name, cwd) => runGit(name, cwd, runtime.spawnEnv));
    log('project.add', result.ok ? { ok: true, root: result.project.root, worktrees: result.project.worktrees.length } : result);
    if (result.ok) notifyChanged();
    return result;
  });

  handle(INVOKE_CHANNELS.createSession, (worktreeId, cols, rows): CreateSessionResult => {
    if (!isWorktreeId(worktreeId) || !isTerminalDimension(cols) || !isTerminalDimension(rows)) {
      return { ok: false, error: 'Invalid session request' };
    }
    const result = createSessionIn(worktreeId, cols, rows, runtime, projects, sessions);
    if (result.ok) notifyChanged();
    return result;
  });

  handle(INVOKE_CHANNELS.closeSession, async (sessionId) => {
    if (!isSessionId(sessionId)) return;
    await sessions.close(sessionId);
    notifyChanged();
  });

  listen(SEND_CHANNELS.sessionInput, (sessionId, data) => {
    if (isSessionId(sessionId) && isTerminalInput(data)) sessions.write(sessionId, data);
  });

  listen(SEND_CHANNELS.sessionResize, (sessionId, cols, rows) => {
    if (isSessionId(sessionId) && isTerminalDimension(cols) && isTerminalDimension(rows)) sessions.resize(sessionId, cols, rows);
  });
}

function createSessionIn(
  worktreeId: string,
  cols: number,
  rows: number,
  runtime: Runtime,
  projects: ProjectRegistry,
  sessions: SessionManager,
): CreateSessionResult {
  const cwd = projects.worktreePath(worktreeId);
  if (cwd === null) return { ok: false, error: 'Unknown worktree' };
  const claude = binaryPath(runtime.binaries, 'claude');
  if (claude === null) return { ok: false, error: 'claude not found' };
  return sessions.create({ worktreeId, cwd, claudePath: claude, env: runtime.spawnEnv, cols, rows });
}

function isAppFrame(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  if (!url?.startsWith('file:')) return false;
  return fileURLToPath(url) === RENDERER_INDEX;
}

function quitAfterClosingSessions(sessions: SessionManager, log: Logger): void {
  let sessionsClosed = false;
  app.on('before-quit', (event) => {
    if (sessionsClosed) return;
    event.preventDefault();
    log('app.quit_requested', { running: sessions.runningCount() });
    void sessions.closeAll().then(() => {
      sessionsClosed = true;
      log('app.sessions_closed', {});
      app.quit();
    });
  });
}

interface SmokeContext {
  runtime: Runtime;
  projects: ProjectRegistry;
  sessions: SessionManager;
  log: Logger;
  window: BrowserWindow;
  notifyChanged: () => void;
  smokeOutput: Map<string, string>;
}

async function runSmoke(repo: string, context: SmokeContext): Promise<void> {
  const { runtime, projects, sessions, log, window, notifyChanged, smokeOutput } = context;
  await rendererReady(window);
  const added = await projects.addFromFolder(repo, (name, cwd) => runGit(name, cwd, runtime.spawnEnv));
  log('smoke.project', added.ok ? { root: added.project.root, worktrees: added.project.worktrees } : added);
  notifyChanged();
  const worktree = added.ok ? added.project.worktrees[0] : undefined;
  const created = worktree ? createSessionIn(worktree.id, 120, 32, runtime, projects, sessions) : null;
  log('smoke.session', created ?? { ok: false, error: 'no worktree' });
  notifyChanged();
  if (created?.ok) {
    const sessionId = created.session.id;
    const bytes = await waitForOutput(smokeOutput, sessionId);
    await sleep(SMOKE_SETTLE_MS);
    const text = (smokeOutput.get(sessionId) ?? '').replace(ANSI_SEQUENCE, '').replace(/\s+/g, ' ').trim();
    log('smoke.output', { sessionId, firstOutputBytes: bytes, totalChars: smokeOutput.get(sessionId)?.length ?? 0, excerpt: text.slice(0, 400) });
    log('smoke.views', { sessions: sessions.views() });
    await captureWindow(window, 'smoke-session.png', log);
    await sessions.close(sessionId);
    notifyChanged();
    await sleep(1000);
    await captureWindow(window, 'smoke-closed.png', log);
  }
  log('smoke.quit', { running: sessions.runningCount() });
  app.quit();
}

function rendererReady(window: BrowserWindow): Promise<void> {
  if (!window.webContents.isLoading()) return Promise.resolve();
  return new Promise((resolve) => window.webContents.once('did-finish-load', () => resolve()));
}

async function waitForOutput(output: Map<string, string>, sessionId: string): Promise<number> {
  for (let waited = 0; waited < SMOKE_OUTPUT_TIMEOUT_MS; waited += 100) {
    const received = output.get(sessionId)?.length ?? 0;
    if (received > 0) return received;
    await sleep(100);
  }
  return 0;
}

async function captureWindow(window: BrowserWindow, fileName: string, log: Logger): Promise<void> {
  const file = path.join(app.getPath('logs'), fileName);
  writeFileSync(file, (await window.webContents.capturePage()).toPNG());
  log('smoke.capture', { file });
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function shellRunner(env: SpawnEnv): ShellRunner {
  return (shell, args, timeoutMs) =>
    new Promise((resolve, reject) => {
      execFile(shell, [...args], { env, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout));
      });
    });
}
