import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BrowserWindow, Menu, type MenuItem } from 'electron';
import { isNewConversationCommand } from '../shared/chat.ts';
import type { AppMetrics, SessionView } from '../shared/ipc.ts';
import type { ThemeChoice } from '../shared/menu.ts';
import type { AppController } from './controller.ts';
import type { GateProvider } from './gateProvider.ts';
import type { Logger } from './log.ts';
import type { NoticeCenter } from './noticeCenter.ts';
import { credentialHelperDialog, type AskOwner, type OwnerDialogOptions } from './ownerConfirm.ts';
import { PRESS_GUARD_MS } from './ownerConfirmReview.ts';
import type { SessionManager } from './sessionManager.ts';
import { scanSettings } from './settingsEnv.ts';

export const SMOKE_PATH_ENABLED = !app.isPackaged || __BINNACLE_SMOKE_BUILD__;
const SMOKE_STEPS = ['s2', 'orphan', 'persisted', 's3', 's4', 's5', 's15', 's15-restore', 's15-tools', 'first-run', 'owner-confirm'] as const;
type SmokeStep = (typeof SMOKE_STEPS)[number];

const OUTPUT_TIMEOUT_MS = 20_000;
const DRIVER_TIMEOUT_MS = 60_000;
const SETTLE_MS = 3000;
const GATE_READ_TIMEOUT_MS = 60_000;
const CHAIN_NOT_IN_QUEUE = 'rv-20990101T000000Z-000000';
const POLL_MS = 100;
const NOTICE_SETTLE_MS = 5000;
const LAYOUT_WIDTHS = [1000, 850] as const;
const LAYOUT_HEIGHT = 800;
const CHAT_TURN_TIMEOUT_MS = 180_000;
const SHOWN_CHAT = '.chat-pane:not([hidden])';
const CHAT_INPUT = `${SHOWN_CHAT} .chat-input:not(:disabled)`;
const CHAT_ROWS = `${SHOWN_CHAT} .chat-rows`;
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
  askOwner: AskOwner;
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
    else if (request.step === 's4') await diffNoticeLayoutScenario(request.repo, context);
    else if (request.step === 's5') await chatEntryScenario(request.repo, context);
    else if (request.step === 's15') await liveChatScenario(request.repo, context);
    else if (request.step === 's15-restore') await restoredChatScenario(context);
    else if (request.step === 's15-tools') await toolTurnScenario(request.repo, context);
    else if (request.step === 'first-run') await firstRunScenario(request.repo, context);
    else if (request.step === 'owner-confirm') await ownerConfirmScenario(context);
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

async function diffNoticeLayoutScenario(repo: string, context: SmokeContext): Promise<void> {
  const { sessions, log, window } = context;
  confirmPendingPluginDirs(context);
  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);

  const drawer = () => pageText(window, '.diff-drawer');
  log('smoke.diff_drawer', { observed: await waitForPage(() => drawer(), /DIFF vs \S+ · \d+ files?/), text: await drawer() });
  await clickButtonByText(window, '.diff-file-row', 'README.md');
  log('smoke.diff_file', { observed: await waitForPage(() => pageText(window, '.diff-lines'), /^\+/m), lines: await pageText(window, '.diff-lines') });
  await captureWindow(window, 'smoke-s4-diff.png', log);
  await clickButtonByText(window, '.diff-file-row', 'logo.bin');
  log('smoke.diff_binary', { observed: await waitForPage(() => drawer(), /binary file changed/), text: await drawer() });

  await menuItem('Toggle Diff').click();
  await sleep(500);
  log('smoke.menu_toggle_diff', { drawerClass: await pageEval(window, `document.querySelector('.diff-drawer')?.className ?? null`) });
  await menuItem('Toggle Diff').click();
  await sleep(500);
  log('smoke.menu', { items: Menu.getApplicationMenu()?.items.map((item) => ({ label: item.label, submenu: item.submenu?.items.map(menuLabel) ?? [] })) ?? null });
  await focusRingScenario(context);

  app.hide();
  await sleep(1000);
  log('smoke.window_unfocused', { focused: window.isFocused(), visible: window.isVisible() });
  const before = new Set(sessions.views().map((view) => view.id));
  await clickByLabelPrefix(window, 'New Agent Terminal');
  const isNew = (view: SessionView) => !before.has(view.id);
  const waiting = await waitFor(() => sessions.views().some((view) => isNew(view) && view.state.phase === 'waiting'), DRIVER_TIMEOUT_MS);
  await sleep(NOTICE_SETTLE_MS);
  log('smoke.waiting_notice', { waiting, session: sessions.views().find(isNew) ?? null, banners: await pageText(window, '.banners') });
  app.show();
  window.focus();
  await sleep(SETTLE_MS);
  await captureWindow(window, 'smoke-s4-notice.png', log);

  log('smoke.metrics', { metrics: await context.metrics() });
  await layoutScenario(context);
}

async function chatEntryScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, sessions, log, window } = context;
  const snapshot = controller.snapshot();
  log('smoke.s5_start', { rendererUrl: window.webContents.getURL(), dataDirsConfirmed: snapshot.firstLaunch.dataDirsConfirmed, pluginDirsPending: snapshot.pluginDirs.pending !== null });
  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);
  await clickByLabelPrefix(window, 'New session');
  log('smoke.new_session_menu', { items: await pageEval(window, `[...document.querySelectorAll('.new-session-menu [role=menuitem]')].map((item) => item.getAttribute('aria-label'))`), open: await pageEval(window, `document.querySelector('.new-session-menu')?.matches(':popover-open') ?? null`) });
  await captureWindow(window, 'smoke-s5-menu.png', log);
  await clickByLabelPrefix(window, 'New Chat');
  await sleep(SETTLE_MS);
  log('smoke.chat_attempt', { inlineError: await pageText(window, '.inline-error'), sessions: sessions.views().map(({ auth: _auth, ...view }) => view) });
  await captureWindow(window, 'smoke-s5-chat-refused.png', log);
  log('smoke.s5_done', {});
}

async function liveChatScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, sessions, log, window } = context;
  confirmPendingPluginDirs(context);
  controller.dismissKeelSetup();
  window.focus();
  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);
  await clickByLabelPrefix(window, 'New session');
  await clickByLabelPrefix(window, 'New Chat');
  const opened = await waitForElement(window, '.chat-pane');
  const inputReady = await waitForElement(window, CHAT_INPUT);
  log('smoke.s15_chat', { packaged: app.isPackaged, opened, inputReady, inlineError: await pageText(window, '.inline-error'), sessions: viewsWithoutChatDetail(sessions) });
  if (!inputReady) throw new Error('chat input never became ready');

  await typeInChat(window, '/');
  const listed = await waitFor(() => (chatView(sessions)?.controls?.commands.length ?? 0) > 0, DRIVER_TIMEOUT_MS);
  await sleep(1000);
  const commandNames = chatView(sessions)?.controls?.commands.map((command) => command.name) ?? [];
  log('smoke.s15_slash_menu', {
    listed,
    count: commandNames.length,
    shownRows: await pageEval(window, `document.querySelectorAll('.composer-menu-option').length`),
    firstRows: await pageEval(window, `[...document.querySelectorAll('.composer-menu-label')].slice(0, 5).map((row) => row.innerText)`),
    offersNewConversation: commandNames.filter(isNewConversationCommand),
    offersTerminalOnly: commandNames.filter((name) => ['doctor', 'color', 'focus'].includes(name)),
  });
  await captureWindow(window, 'smoke-s15-slash.png', log);
  await emptyChatBox(window);

  await typeInChat(window, '@');
  log('smoke.s15_file_menu', { observed: await waitForElement(window, '.composer-menu-option'), rows: await pageEval(window, `[...document.querySelectorAll('.composer-menu-label')].map((row) => row.innerText)`), note: await pageText(window, '.composer-menu-note') });
  await typeInChat(window, 'sp');
  await sleep(500);
  await pressKey(window, 'Tab');
  log('smoke.s15_file_picked', { box: await chatBoxValue(window) });
  await typeInChat(window, 'Which fruit does this file name? Answer with that one word only.');
  await pressKey(window, 'Enter');
  log('smoke.s15_file_turn', { answered: await waitForChatText(window, /mango/i), rows: await pageText(window, CHAT_ROWS) });

  await typeInChat(window, '/clear');
  await pressKey(window, 'Enter');
  await sleep(1000);
  log('smoke.s15_clear_refused', { inlineError: await pageText(window, '.inline-error'), box: await chatBoxValue(window), phase: chatView(sessions)?.state.phase });
  await emptyChatBox(window);

  await waitFor(() => chatView(sessions)?.state.phase !== 'working', CHAT_TURN_TIMEOUT_MS);
  await typeInChat(window, '/compact');
  await pressKey(window, 'Enter');
  log('smoke.s15_compact', { noticed: await waitForChatText(window, /claude compacted the conversation/), phase: chatView(sessions)?.state.phase });
  await waitFor(() => chatView(sessions)?.state.phase !== 'working', CHAT_TURN_TIMEOUT_MS);

  menuItem('Find in Chat…').click();
  await waitForElement(window, '.chat-find-input');
  await window.webContents.insertText('mango');
  await sleep(800);
  log('smoke.s15_find', { count: await pageText(window, '.chat-find .chat-box-note'), marked: await pageEval(window, `document.querySelectorAll('.chat-row-match, .chat-row-current').length`) });
  await captureWindow(window, 'smoke-s15-find.png', log);
  await pressKey(window, 'Escape');

  menuItem('Command Palette…').click();
  await waitForElement(window, '.palette-input');
  await window.webContents.insertText('toggle diff');
  await sleep(500);
  const drawerBefore = await pageEval(window, `document.querySelector('.diff-drawer')?.className ?? null`);
  await pressKey(window, 'Enter');
  await sleep(800);
  log('smoke.s15_palette', { drawerBefore, drawerAfter: await pageEval(window, `document.querySelector('.diff-drawer')?.className ?? null`), paletteOpen: await pageEval(window, `Boolean(document.querySelector('.palette[open]'))`) });
  await captureWindow(window, 'smoke-s15-end.png', log);
  log('smoke.s15_done', { rows: await pageText(window, CHAT_ROWS), usage: chatView(sessions)?.usage ?? null });
}

async function toolTurnScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, sessions, log, window } = context;
  confirmPendingPluginDirs(context);
  controller.dismissKeelSetup();
  window.focus();
  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);
  await clickByLabelPrefix(window, 'New session');
  await clickByLabelPrefix(window, 'New Chat');
  if (!(await waitForElement(window, CHAT_INPUT))) throw new Error('chat input never became ready');
  const written = path.join(worktree.path, 'smoke-written.txt');
  const cardText = () => pageText(window, `${SHOWN_CHAT} .permission-card`);
  const openCard = `${SHOWN_CHAT} .permission-card button:not(:disabled)`;
  const turnEnded = () => waitFor(() => chatView(sessions)?.state.phase === 'waiting', CHAT_TURN_TIMEOUT_MS);

  await typeInChat(window, 'Use the Write tool to create the file smoke-written.txt in this folder containing the single word hello. If the tool is denied, say DENIED and stop; do not try another way.');
  await pressKey(window, 'Enter');
  log('smoke.s15_permission_card', { shown: await waitForElement(window, openCard), cards: await elementCount(window, `${SHOWN_CHAT} .permission-card`), text: await cardText(), phase: chatView(sessions)?.state.phase });
  await captureWindow(window, 'smoke-s15-permission.png', log);
  await clickButtonByText(window, `${SHOWN_CHAT} .permission-card button`, 'Deny');
  log('smoke.s15_denied', { ended: await turnEnded(), fileExists: existsSync(written), cards: await elementCount(window, `${SHOWN_CHAT} .permission-card`), openCards: await elementCount(window, openCard), rows: await pageText(window, CHAT_ROWS) });

  await typeInChat(window, 'Now try the same Write once more.');
  await pressKey(window, 'Enter');
  log('smoke.s15_permission_again', { shown: await waitForElement(window, openCard), text: await cardText() });
  await clickButtonByText(window, openCard, 'Allow once');
  log('smoke.s15_allowed', { ended: await turnEnded(), fileExists: existsSync(written), rows: await pageText(window, CHAT_ROWS) });
  log('smoke.s15_panels_after_write', { drawerListsFile: await waitForPage(() => pageText(window, '.diff-drawer'), /smoke-written\.txt/), gitCountsFile: await waitForPage(() => pageText(window, '.gp-git'), /2 untracked/), drawer: await pageText(window, '.diff-drawer'), git: await pageText(window, '.gp-git') });
  await captureWindow(window, 'smoke-s15-allowed.png', log);

  const writtenUnderAllowance = path.join(worktree.path, 'smoke-session.txt');
  await typeInChat(window, 'Use the Write tool to create the file smoke-session.txt in this folder containing the single word hello.');
  await pressKey(window, 'Enter');
  log('smoke.s15_session_card', { shown: await waitForElement(window, openCard) });
  await clickButtonByText(window, openCard, 'Allow for this session');
  log('smoke.s15_session_allowed', { ended: await turnEnded(), fileExists: existsSync(writtenUnderAllowance) });
  await typeInChat(window, 'Call the Write tool once more with exactly the same file path and content as your last call, then reply with the single word again.');
  await pressKey(window, 'Enter');
  await waitFor(() => chatView(sessions)?.state.phase === 'working', DRIVER_TIMEOUT_MS);
  log('smoke.s15_session_reused', { ended: await turnEnded(), openCard: await pageText(window, openCard), tail: ((await pageText(window, CHAT_ROWS)) ?? '').slice(-400) });

  await typeInChat(window, 'Write the numbers from 1 to 400 as words, one per line, with no tools.');
  await pressKey(window, 'Enter');
  await waitFor(() => chatView(sessions)?.state.phase === 'working', DRIVER_TIMEOUT_MS);
  await sleep(4000);
  await clickButtonByText(window, `${SHOWN_CHAT} .chat-composer-actions .btn-ui`, 'Stop');
  log('smoke.s15_stopped', { ended: await waitFor(() => chatView(sessions)?.state.phase === 'waiting', DRIVER_TIMEOUT_MS), phase: chatView(sessions)?.state.phase, tail: ((await pageText(window, CHAT_ROWS)) ?? '').slice(-200) });
  await typeInChat(window, 'Reply with the single word ready.');
  await pressKey(window, 'Enter');
  log('smoke.s15_after_stop', { ended: await turnEnded(), tail: ((await pageText(window, CHAT_ROWS)) ?? '').slice(-120), usage: chatView(sessions)?.usage ?? null });
  log('smoke.s15-tools_done', {});
}

async function firstRunScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, log, window } = context;
  const openSheet = 'dialog.sheet[open]';
  const sheetShown = async (name: string) => {
    log(`smoke.first_run_${name}`, { shown: await waitForElement(window, openSheet), text: await pageText(window, openSheet) });
    await captureWindow(window, `smoke-first-run-${name}.png`, log);
  };
  window.focus();
  log('smoke.first_run_profile', { firstLaunch: controller.snapshot().firstLaunch, pluginDirsPending: controller.snapshot().pluginDirs.pending !== null, projects: controller.snapshot().projects.length });
  await sheetShown('data_dirs');
  await clickButtonByText(window, `${openSheet} .btn-ui`, 'Use these');
  await sheetShown('after_data_dirs');
  if (controller.snapshot().pluginDirs.pending !== null) {
    await clickButtonByText(window, `${openSheet} .btn-ui`, 'Not now');
    await sheetShown('after_plugin_dirs');
  }
  if ((await pageText(window, openSheet)) !== null) await clickButtonByText(window, `${openSheet} .sheet-actions .btn-ui:last-child`, '');
  await sleep(500);
  log('smoke.first_run_empty', { sheet: await pageText(window, openSheet), app: await pageText(window, '.app-window') });
  await captureWindow(window, 'smoke-first-run-empty.png', log);

  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);
  log('smoke.first_run_project', { app: await pageText(window, '.app-window') });
  await captureWindow(window, 'smoke-first-run-project.png', log);
  await clickByLabelPrefix(window, 'New session');
  await clickByLabelPrefix(window, 'New Chat');
  const answered = await waitForElement(window, `${CHAT_INPUT}, .refusal-panel`);
  log('smoke.first_run_chat', { answered, refusal: await pageText(window, '.refusal-panel'), sheet: await pageText(window, openSheet), app: await pageText(window, '.app-window') });
  await captureWindow(window, 'smoke-first-run-chat.png', log);
  log('smoke.first-run_done', {});
}

async function ownerConfirmScenario(context: SmokeContext): Promise<void> {
  const { controller, log, window, setTheme, askOwner } = context;
  controller.confirmDataDirs();
  controller.dismissKeelSetup();
  window.focus();
  if (controller.snapshot().pluginDirs.pending === null) throw new Error('no plugin directories wait for confirmation in this profile');
  const pending = () => controller.snapshot().pluginDirs.pending !== null;
  const shownReview = async () => {
    const opened = await waitFor(() => BrowserWindow.getAllWindows().some((candidate) => candidate !== window && candidate.isVisible()), DRIVER_TIMEOUT_MS);
    const review = BrowserWindow.getAllWindows().find((candidate) => candidate !== window);
    if (!opened || review === undefined) throw new Error('the confirm window never opened');
    return review;
  };
  const pressKey = (review: BrowserWindow, keyCode: string) => review.webContents.sendInputEvent({ type: 'keyDown', keyCode });
  const answeredBy = async (name: string, theme: ThemeChoice, expectConfirmed: boolean, act: (review: BrowserWindow) => Promise<void>) => {
    setTheme(theme);
    const confirmed = controller.confirmPluginDirs();
    const review = await shownReview();
    const page = {
      url: review.webContents.getURL().replace(/[0-9a-f]{32}/, '<token>'),
      title: review.getTitle(),
      modal: review.isModal(),
      parentIsMain: review.getParentWindow() === window,
      ownSession: review.webContents.session !== window.webContents.session,
      script: lastWebPreferences(review)?.javascript !== false,
      resizable: review.isResizable(),
      bounds: review.getBounds(),
    };
    await act(review);
    const outcome = { ...page, confirmed: await confirmed, windowsLeft: BrowserWindow.getAllWindows().length, stillPending: pending() };
    log(`smoke.owner_confirm_${name}`, outcome);
    if (outcome.stillPending === expectConfirmed || outcome.windowsLeft !== 1 || !page.modal || !page.parentIsMain || !page.ownSession || page.script || page.resizable) throw new Error(`owner-confirm ${name}: ${JSON.stringify(outcome)}`);
  };
  const afterGuard = (name: string, act: (review: BrowserWindow) => Promise<void>) => async (review: BrowserWindow) => {
    await sleep(PRESS_GUARD_MS + 200);
    await captureWindow(review, `smoke-owner-confirm-${name}.png`, log);
    await act(review);
  };
  const ignoredAtOnce = (name: string, act: (review: BrowserWindow) => Promise<void>) => async (review: BrowserWindow) => {
    await act(review);
    await sleep(PRESS_GUARD_MS / 2);
    if (review.isDestroyed() || !pending()) throw new Error(`owner-confirm ${name}: an input inside the guard was not ignored`);
    await sleep(PRESS_GUARD_MS + 200);
    if (review.isDestroyed() || !pending()) throw new Error(`owner-confirm ${name}: the window answered with no further input`);
    pressKey(review, 'Escape');
  };
  await answeredBy('escape', 'light', false, afterGuard('escape', async (review) => pressKey(review, 'Escape')));
  await answeredBy('closed', 'light', false, afterGuard('closed', async (review) => review.close()));
  await answeredBy('not_now', 'light', false, afterGuard('not_now', (review) => clickReviewButton(review, 0)));
  await answeredBy('typed', 'light', false, afterGuard('typed', async (review) => pressKey(review, 'c')));
  await answeredBy('early_keys', 'light', false, ignoredAtOnce('early_keys', async (review) => ['Tab', 'Enter', 'Tab', 'Space'].forEach((keyCode) => pressKey(review, keyCode))));
  await answeredBy('early_click', 'light', false, (review) => clickReviewButton(review, 1));
  await answeredBy('early_hold', 'light', false, async (review) => {
    const point = await reviewButtonCentre(review, 1);
    await sleep(PRESS_GUARD_MS / 2);
    review.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
    await sleep(PRESS_GUARD_MS + 200);
    if (!review.isDestroyed()) review.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
  });
  await answeredBy('early_drag_off', 'light', false, async (review) => {
    const point = await reviewButtonCentre(review, 1);
    review.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
    await sleep(PRESS_GUARD_MS + 200);
    if (!review.isDestroyed()) {
      review.webContents.sendInputEvent({ type: 'mouseUp', x: 20, y: 20, button: 'left', clickCount: 1 });
      review.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    }
  });
  const longValue = `${'\u00e9'.repeat(1022)}  `;
  await reviewStaysReadable('long', credentialHelperDialog({ file: '/Users/owner/.claude/settings.json', key: 'apiKeyHelper', value: longValue }).options, 2, askOwner, shownReview, log);
  const manyWarnings = `${'\u00e9'.repeat(900)}  ${'0123456789abcdef'.repeat(4)}`;
  await reviewStaysReadable('long_file', credentialHelperDialog({ file: `/Users/owner/Application Support/${'\u00e9'.repeat(120)}/settings.json`, key: 'apiKeyHelper', value: manyWarnings }).options, 4, askOwner, shownReview, log);
  await answeredBy('use_this_value', 'dark', true, afterGuard('use_this_value', (review) => clickReviewButton(review, 1)));
  setTheme('system');
  log('smoke.owner-confirm_done', {});
}

async function reviewStaysReadable(name: string, options: OwnerDialogOptions, warningCount: number, askOwner: AskOwner, shownReview: () => Promise<BrowserWindow>, log: Logger): Promise<void> {
  const answered = askOwner(options);
  const review = await shownReview();
  await sleep(PRESS_GUARD_MS + 200);
  await captureWindow(review, `smoke-owner-confirm-${name}.png`, log);
  const [scrolled] = await reviewBoxes(review, 'main');
  const pageHeight = review.getContentBounds().height;
  const boxes = { warnings: await reviewBoxes(review, '.warning'), fields: await reviewBoxes(review, 'dd'), value: await reviewBoxes(review, '.value-text'), note: await reviewBoxes(review, '.note'), buttons: await reviewBoxes(review, 'button') };
  const scrolledParts = [...boxes.warnings, ...boxes.fields, ...boxes.value, ...boxes.note];
  const inView = scrolled !== undefined && scrolledParts.every((box) => box.top >= scrolled.top && box.bottom <= scrolled.bottom && box.bottom > box.top) && boxes.value.every((box) => box.bottom - box.top >= MIN_VALUE_BOX_HEIGHT) && boxes.buttons.every((box) => box.top >= scrolled.bottom && box.bottom <= pageHeight);
  log(`smoke.owner_confirm_${name}`, { pageHeight, scrolled, boxes, inView });
  review.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  const button = await answered;
  if (!inView || boxes.warnings.length !== warningCount || boxes.fields.length !== 3 || boxes.value.length !== 1 || boxes.buttons.length !== 2 || button !== 0) throw new Error(`owner-confirm ${name}: part of the review is out of sight or the answer was ${button}`);
}

function lastWebPreferences(window: BrowserWindow): { javascript?: boolean } | null {
  return (window.webContents as unknown as { getLastWebPreferences: () => { javascript?: boolean } | null }).getLastWebPreferences();
}

const MIN_VALUE_BOX_HEIGHT = 40;

interface ReviewBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

async function reviewBoxes(review: BrowserWindow, selector: string): Promise<ReviewBox[]> {
  const inspector = review.webContents.debugger;
  inspector.attach('1.3');
  try {
    const { root } = (await inspector.sendCommand('DOM.getDocument')) as { root: { nodeId: number } };
    const { nodeIds } = (await inspector.sendCommand('DOM.querySelectorAll', { nodeId: root.nodeId, selector })) as { nodeIds: number[] };
    const boxes: ReviewBox[] = [];
    for (const nodeId of nodeIds) {
      const { model } = (await inspector.sendCommand('DOM.getBoxModel', { nodeId })) as { model: { border: number[] } };
      const [left, top, right, , , bottom] = model.border as [number, number, number, number, number, number];
      boxes.push({ left, top, right, bottom });
    }
    return boxes;
  } finally {
    if (inspector.isAttached()) inspector.detach();
  }
}

async function reviewButtonCentre(review: BrowserWindow, index: number): Promise<{ x: number; y: number }> {
  const box = (await reviewBoxes(review, 'button'))[index];
  if (box === undefined) throw new Error(`the confirm window has no button ${index}`);
  return { x: Math.round((box.left + box.right) / 2), y: Math.round((box.top + box.bottom) / 2) };
}

async function clickReviewButton(review: BrowserWindow, index: number): Promise<void> {
  const point = await reviewButtonCentre(review, index);
  review.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
  if (!review.isDestroyed()) review.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
}

async function restoredChatScenario(context: SmokeContext): Promise<void> {
  const { controller, sessions, log, window } = context;
  controller.dismissKeelSetup();
  window.focus();
  const restored = await waitForElement(window, CHAT_ROWS);
  log('smoke.s15_restored', { restored, rows: await pageText(window, CHAT_ROWS), views: viewsWithoutChatDetail(sessions) });
  await captureWindow(window, 'smoke-s15-restored.png', log);
  await clickButtonByText(window, '.btn-ui', 'Resume chat');
  const inputReady = await waitForElement(window, CHAT_INPUT);
  log('smoke.s15_resumed', { inputReady, inlineError: await pageText(window, '.inline-error'), phases: sessions.views().filter((view) => view.kind === 'chat').map((view) => view.state.phase) });
  if (!inputReady) throw new Error('resumed chat input never became ready');
  await typeInChat(window, 'What is 17 + 25? Reply with the number only.');
  await pressKey(window, 'Enter');
  log('smoke.s15_resumed_turn', { answered: await waitForChatText(window, /\b42\b/), rows: await pageText(window, CHAT_ROWS), views: viewsWithoutChatDetail(sessions) });
  await captureWindow(window, 'smoke-s15-resumed.png', log);
  log('smoke.s15-restore_done', {});
}

function viewsWithoutChatDetail(sessions: SessionManager) {
  return sessions.views().map(({ auth: _auth, controls: _controls, ...view }) => view);
}

function chatView(sessions: SessionManager): SessionView | undefined {
  return sessions.views().findLast((view) => view.kind === 'chat');
}

async function typeInChat(window: BrowserWindow, text: string): Promise<void> {
  await pageEval(window, `document.querySelector(${JSON.stringify(CHAT_INPUT)})?.focus()`);
  await window.webContents.insertText(text);
  await sleep(300);
}

async function chatBoxValue(window: BrowserWindow): Promise<unknown> {
  return pageEval(window, `document.querySelector(${JSON.stringify(SHOWN_CHAT)} + ' .chat-input')?.value ?? null`);
}

async function emptyChatBox(window: BrowserWindow): Promise<void> {
  const length = String((await chatBoxValue(window)) ?? '').length;
  for (let pressed = 0; pressed < length; pressed += 1) await pressKey(window, 'Backspace', 20);
}

async function pressKey(window: BrowserWindow, keyCode: string, settleMs = 300): Promise<void> {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  await sleep(settleMs);
}

async function waitForElement(window: BrowserWindow, selector: string): Promise<boolean> {
  for (let waited = 0; waited < DRIVER_TIMEOUT_MS; waited += POLL_MS * 5) {
    if ((await pageEval(window, `Boolean(document.querySelector(${JSON.stringify(selector)}))`)) === true) return true;
    await sleep(POLL_MS * 5);
  }
  return false;
}

function waitForChatText(window: BrowserWindow, pattern: RegExp): Promise<boolean> {
  return waitForPage(() => pageText(window, CHAT_ROWS), pattern, CHAT_TURN_TIMEOUT_MS);
}

async function focusRingScenario({ log, window }: SmokeContext): Promise<void> {
  const focused: unknown[] = [];
  window.focus();
  await pageEval(window, `document.activeElement?.blur()`);
  for (let press = 0; press < 3; press++) {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    await sleep(200);
    focused.push(
      await pageEval(
        window,
        `(() => { const el = document.activeElement; const style = el ? getComputedStyle(el) : null; return el ? { documentFocused: document.hasFocus(), tag: el.tagName, label: el.getAttribute('aria-label') ?? el.textContent.slice(0, 40), focusVisible: el.matches(':focus-visible'), outline: style.outlineStyle + ' ' + style.outlineWidth } : null; })()`,
      ),
    );
  }
  log('smoke.focus_ring', { focused });
}

async function layoutScenario(context: SmokeContext): Promise<void> {
  const { log, window } = context;
  for (const width of LAYOUT_WIDTHS) {
    window.setSize(width, LAYOUT_HEIGHT);
    await sleep(SETTLE_MS);
    const layout = await pageEval(
      window,
      `({ innerWidth: window.innerWidth, workspace: document.querySelector('.workspace')?.className ?? null, sidebarRail: Boolean(document.querySelector('.sidebar-rail')), gateRail: Boolean(document.querySelector('.gate-rail')), railRows: [...document.querySelectorAll('.rail-row')].map((row) => row.getAttribute('aria-label')) })`,
    );
    log('smoke.layout', { width, layout });
    await captureWindow(window, `smoke-s4-${width}.png`, log);
  }
  await clickByLabelPrefix(window, 'Gate panel,');
  log('smoke.gate_overlay', { text: await pageText(window, '.gate-overlay') });
  await captureWindow(window, 'smoke-s4-850-gate.png', log);
  context.setTheme('light');
  await sleep(SETTLE_MS);
  await captureWindow(window, 'smoke-s4-850-light.png', log);
  context.setTheme('system');
  log('smoke.s4_done', {});
}

function menuItem(label: string): MenuItem {
  const found = Menu.getApplicationMenu()?.items.flatMap((item) => item.submenu?.items ?? []).find((item) => item.label === label);
  if (!found) throw new Error(`no menu item ${label}`);
  return found;
}

function menuLabel(item: MenuItem): string {
  return item.type === 'separator' ? '—' : item.label || String(item.role ?? '');
}

function pageEval(window: BrowserWindow, script: string): Promise<unknown> {
  return window.webContents.executeJavaScript(script);
}

async function elementCount(window: BrowserWindow, selector: string): Promise<unknown> {
  return pageEval(window, `document.querySelectorAll(${JSON.stringify(selector)}).length`);
}

async function pageText(window: BrowserWindow, selector: string): Promise<string | null> {
  const text: unknown = await pageEval(window, `document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);
  return typeof text === 'string' ? text : null;
}

async function waitForPage(read: () => Promise<string | null>, pattern: RegExp, timeoutMs: number = DRIVER_TIMEOUT_MS): Promise<boolean> {
  for (let waited = 0; waited < timeoutMs; waited += POLL_MS * 5) {
    if (pattern.test((await read()) ?? '')) return true;
    await sleep(POLL_MS * 5);
  }
  return false;
}

async function clickButtonByText(window: BrowserWindow, selector: string, text: string): Promise<void> {
  const script = `(() => { const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.innerText.includes(${JSON.stringify(text)})); target?.click(); return Boolean(target); })()`;
  if ((await pageEval(window, script)) !== true) throw new Error(`no ${selector} with ${text}`);
  await sleep(500);
}

function confirmPendingPluginDirs({ controller, log }: SmokeContext): void {
  if (!controller.snapshot().firstLaunch.dataDirsConfirmed) controller.confirmDataDirs();
  const pending = controller.snapshot().pluginDirs.pending;
  if (pending) log('smoke.plugin_dirs_pending', { file: pending.file, confirmBy: 'owner dialog' });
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
