import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, type BrowserWindow } from 'electron';
import type { AppMetrics, SessionView } from '../shared/ipc.ts';
import type { ThemeChoice } from '../shared/menu.ts';
import type { AppController } from './controller.ts';
import type { GateProvider } from './gateProvider.ts';
import type { Logger } from './log.ts';
import type { NoticeCenter } from './noticeCenter.ts';
import type { SessionManager } from './sessionManager.ts';
import { scanSettings } from './settingsEnv.ts';

export const SMOKE_PATH_ENABLED = !app.isPackaged || __BINNACLE_SMOKE_BUILD__;
const SMOKE_STEPS = ['s2', 'orphan', 'persisted', 's3'] as const;
type SmokeStep = (typeof SMOKE_STEPS)[number];

const OUTPUT_TIMEOUT_MS = 20_000;
const DRIVER_TIMEOUT_MS = 60_000;
const SETTLE_MS = 3000;
const GATE_READ_TIMEOUT_MS = 60_000;
const CHAIN_NOT_IN_QUEUE = 'rv-20990101T000000Z-000000';
const POLL_MS = 100;
const ANSI_SEQUENCE = /\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g;

export type SmokeOutput = Map<string, string>;

export interface SmokeRequest {
  repo: string;
  step: SmokeStep;
  userData: string | null;
}

export interface SmokeContext {
  controller: AppController;
  sessions: SessionManager;
  gate: GateProvider;
  log: Logger;
  window: BrowserWindow;
  smokeOutput: SmokeOutput;
  noticeCenter: NoticeCenter;
  setTheme: (choice: ThemeChoice) => void;
  metrics: () => Promise<AppMetrics>;
  quit: () => void;
}

export function smokeRequest(env: NodeJS.ProcessEnv): SmokeRequest | null {
  const repo = env.BINNACLE_SMOKE_REPO;
  if (!repo) return null;
  const step = (SMOKE_STEPS as readonly string[]).includes(env.BINNACLE_SMOKE_STEP ?? '') ? (env.BINNACLE_SMOKE_STEP as SmokeStep) : 's2';
  const userData = SMOKE_PATH_ENABLED && env.BINNACLE_SMOKE_USER_DATA && path.isAbsolute(env.BINNACLE_SMOKE_USER_DATA) ? env.BINNACLE_SMOKE_USER_DATA : null;
  return { repo, step, userData };
}

export async function runSmoke(request: SmokeRequest, context: SmokeContext): Promise<void> {
  const { log, window } = context;
  await rendererReady(window);
  log('smoke.begin', { step: request.step, repo: request.repo, userData: app.getPath('userData') });
  try {
    if (request.step === 's2') await worktreeAndSettingsScenario(request.repo, context);
    else if (request.step === 'orphan') await orphanScenario(request.repo, context);
    else if (request.step === 's3') await gateScenario(request.repo, context);
    else await persistedScenario(context);
  } catch (error) {
    log('smoke.failed', { message: error instanceof Error ? error.message : String(error) });
  }
  if (request.step === 'orphan') return;
  log('smoke.quit', { running: context.sessions.runningCount() });
  context.quit();
}

async function worktreeAndSettingsScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, sessions, log, window } = context;
  log('smoke.first_launch', { ...controller.snapshot().firstLaunch });
  if (!controller.snapshot().firstLaunch.dataDirsConfirmed) controller.confirmDataDirs();

  const project = await projectFor(repo, context);
  const bases = await controller.listBases(project.id);
  if (!bases.ok || bases.bases.length === 0) throw new Error(`no base branches: ${JSON.stringify(bases)}`);
  const branch = `s2-smoke-${Date.now().toString(36)}`;
  const created = await controller.createWorktree(project.id, bases.bases[0]!, branch);
  if (!created.ok) throw new Error(`worktree create failed: ${created.error}`);
  const worktree = controller.snapshot().projects.find((candidate) => candidate.id === project.id)?.worktrees.find((candidate) => candidate.path === created.path);
  if (!worktree) throw new Error('created worktree not listed');
  log('smoke.worktree', { worktree });

  const first = await openSession(worktree.id, context);
  const settingsLocal = path.join(worktree.path, '.claude', 'settings.local.json');
  log('smoke.session_ready', { sessionId: first.id, settingsLocal });

  const stopped = await waitFor(() => sessionView(sessions, first.id)?.state.phase === 'stopped', DRIVER_TIMEOUT_MS);
  const refused = await controller.createSession(worktree.id, 120, 32);
  log('smoke.refused_attempt', refused);
  await clickByLabelPrefix(window, `${worktree.branch},`);
  if (refused.ok) {
    await clickByLabelPrefix(window, `${refused.session.label},`);
    await captureWindow(window, 'smoke-s2-refused.png', log);
  }
  await clickByLabelPrefix(window, `${first.label},`);
  await captureWindow(window, 'smoke-s2-stopped.png', log);
  log('smoke.stopped', { observed: stopped, view: sessionView(sessions, first.id), running: sessions.isRunning(first.id) });

  const files = controller.settingsFilesFor(worktree.path);
  const clean = await waitFor(() => scanSettings(files, controller.settingsPolicy()) === null, DRIVER_TIMEOUT_MS);
  log('smoke.settings_clean', { observed: clean });

  const second = await openSession(worktree.id, context);
  log('smoke.second_session', { view: sessionView(sessions, second.id) });
  await clickByLabelPrefix(window, `${second.label},`);
  await captureWindow(window, 'smoke-s2-second.png', log);

  const plan = await controller.removalPlan(worktree.id);
  log('smoke.removal_plan', plan);
  const removed = await controller.removeWorktree(worktree.id);
  log('smoke.removed', { result: removed, views: sessions.views(), worktrees: controller.snapshot().projects.map((candidate) => candidate.worktrees) });
}

async function orphanScenario(repo: string, context: SmokeContext): Promise<void> {
  const project = await projectFor(repo, context);
  const main = project.worktrees.find((worktree) => worktree.path === project.root);
  if (!main) throw new Error('main worktree not listed');
  confirmPendingPluginDirs(context);
  const session = await openSession(main.id, context);
  context.log('smoke.orphan_ready', { sessionId: session.id, mainPid: process.pid });
}

async function gateScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, gate, log, window } = context;
  if (!controller.snapshot().firstLaunch.dataDirsConfirmed) controller.confirmDataDirs();
  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);
  const read = () => gate.snapshot().gates.find((view) => view.worktreeId === worktree.id);
  const observed = await waitFor(() => read()?.checkedAt != null && read()?.checking === false, GATE_READ_TIMEOUT_MS);
  log('smoke.gate_view', { observed, view: read(), queue: gate.snapshot().queue });
  await sleep(SETTLE_MS);
  const panel: unknown = await window.webContents.executeJavaScript(`document.querySelector('.gate-panel')?.innerText ?? null`);
  const queue: unknown = await window.webContents.executeJavaScript(`document.querySelector('.approval-queue')?.innerText ?? null`);
  log('smoke.gate_panel_text', { panel, queue });
  await captureWindow(window, 'smoke-s3-gate.png', log);
  log('smoke.approval_outside_queue', await gate.confirmChain(CHAIN_NOT_IN_QUEUE));
  await rendererSessionScenario(context);
}

async function rendererSessionScenario(context: SmokeContext): Promise<void> {
  const { sessions, log, window } = context;
  confirmPendingPluginDirs(context);
  const before = new Set(sessions.views().map((view) => view.id));
  await clickByLabelPrefix(window, 'New Agent Terminal');
  const started = await waitFor(() => sessions.views().some((view) => !before.has(view.id)), DRIVER_TIMEOUT_MS);
  await sleep(SETTLE_MS);
  log('smoke.renderer_session', { started, session: sessions.views().find((view) => !before.has(view.id)) ?? null });
  await captureWindow(window, 'smoke-s3-terminal.png', log);
}

function confirmPendingPluginDirs({ controller, log }: SmokeContext): void {
  if (!controller.snapshot().firstLaunch.dataDirsConfirmed) controller.confirmDataDirs();
  const pending = controller.snapshot().pluginDirs.pending;
  if (pending) log('smoke.plugin_dirs_confirmed', { confirmed: controller.confirmPluginDirs(pending.value) });
}

async function persistedScenario(context: SmokeContext): Promise<void> {
  const snapshot = context.controller.snapshot();
  context.log('smoke.persisted', { firstLaunch: snapshot.firstLaunch, projects: snapshot.projects });
  await sleep(SETTLE_MS);
  await captureWindow(context.window, 'smoke-s2-persisted.png', context.log);
}

async function projectFor(repo: string, context: SmokeContext) {
  const added = await context.controller.addProjectFrom(repo);
  context.log('smoke.project', added.ok ? { added: true, root: added.project.root } : { added: false, error: added.error });
  const project = context.controller.snapshot().projects.find((candidate) => candidate.root === repo || repo.startsWith(`${candidate.root}/`));
  if (!project) throw new Error(`project not present: ${added.ok ? '' : added.error}`);
  return project;
}

async function openSession(worktreeId: string, context: SmokeContext): Promise<SessionView> {
  const { controller, log, smokeOutput } = context;
  const created = await controller.createSession(worktreeId, 120, 32);
  log('smoke.session', created);
  if (!created.ok) throw new Error(created.error);
  if (created.session.state.phase === 'refused') return created.session;
  const sessionId = created.session.id;
  await waitFor(() => (smokeOutput.get(sessionId)?.length ?? 0) > 0, OUTPUT_TIMEOUT_MS);
  await sleep(SETTLE_MS);
  const text = (smokeOutput.get(sessionId) ?? '').replace(ANSI_SEQUENCE, '').replace(/\s+/g, ' ').trim();
  log('smoke.output', { sessionId, totalChars: smokeOutput.get(sessionId)?.length ?? 0, excerpt: text.slice(0, 200) });
  return created.session;
}

function sessionView(sessions: SessionManager, sessionId: string): SessionView | undefined {
  return sessions.views().find((view) => view.id === sessionId);
}

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<boolean> {
  for (let waited = 0; waited < timeoutMs; waited += POLL_MS) {
    if (condition()) return true;
    await sleep(POLL_MS);
  }
  return condition();
}

async function clickByLabelPrefix(window: BrowserWindow, prefix: string): Promise<void> {
  await sleep(300);
  const script = `(() => { const target = [...document.querySelectorAll('[aria-label]')].find((el) => el.getAttribute('aria-label').startsWith(${JSON.stringify(prefix)})); target?.click(); return Boolean(target); })()`;
  const clicked: unknown = await window.webContents.executeJavaScript(script);
  if (clicked !== true) throw new Error(`no element labelled ${prefix}`);
  await sleep(500);
}

function rendererReady(window: BrowserWindow): Promise<void> {
  if (!window.webContents.isLoading()) return Promise.resolve();
  return new Promise((resolve) => window.webContents.once('did-finish-load', () => resolve()));
}

async function captureWindow(window: BrowserWindow, fileName: string, log: Logger): Promise<void> {
  const file = path.join(app.getPath('logs'), fileName);
  writeFileSync(file, (await window.webContents.capturePage()).toPNG());
  log('smoke.capture', { file });
}
