import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, constants } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
const DEV_SMOKE_REPO_VARIABLE = 'BINNACLE_DEV_SMOKE_REPO';
const DEV_SMOKE_RUN_MS = 8000;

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
  const sessions = new SessionManager(
    { spawnPty: spawnNodePty, killTree, now: () => performance.now(), newSessionId: randomUUID, log },
    {
      data: (sessionId, data) => window?.webContents.send(EVENT_CHANNELS.sessionData, sessionId, data),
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
  registerIpc({ runtime, projects, sessions, log, getWindow: () => window });
  setInterval(() => sessions.refreshEstimates(), ESTIMATE_REFRESH_MS);
  quitAfterClosingSessions(sessions, log);
  app.on('window-all-closed', () => app.quit());

  await probeClaude(runtime, log);
  const smokeRepo = process.env[DEV_SMOKE_REPO_VARIABLE];
  if (!app.isPackaged && smokeRepo) await runDevSmoke(smokeRepo, runtime, projects, sessions, log);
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
}

function registerIpc({ runtime, projects, sessions, log, getWindow }: IpcContext): void {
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
    return result;
  });

  handle(INVOKE_CHANNELS.createSession, (worktreeId, cols, rows): CreateSessionResult => {
    if (!isWorktreeId(worktreeId) || !isTerminalDimension(cols) || !isTerminalDimension(rows)) {
      return { ok: false, error: 'Invalid session request' };
    }
    return createSessionIn(worktreeId, cols, rows, runtime, projects, sessions);
  });

  handle(INVOKE_CHANNELS.closeSession, async (sessionId) => {
    if (isSessionId(sessionId)) await sessions.close(sessionId);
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

async function runDevSmoke(
  repo: string,
  runtime: Runtime,
  projects: ProjectRegistry,
  sessions: SessionManager,
  log: Logger,
): Promise<void> {
  const added = await projects.addFromFolder(repo, (name, cwd) => runGit(name, cwd, runtime.spawnEnv));
  const worktree = added.ok ? added.project.worktrees[0] : undefined;
  log('dev_smoke.project', added.ok ? { root: added.project.root, worktrees: added.project.worktrees } : added);
  if (!worktree) return;
  const created = createSessionIn(worktree.id, 120, 32, runtime, projects, sessions);
  log('dev_smoke.session', created);
  setTimeout(() => {
    log('dev_smoke.quit', { sessions: sessions.views() });
    app.quit();
  }, DEV_SMOKE_RUN_MS);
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
