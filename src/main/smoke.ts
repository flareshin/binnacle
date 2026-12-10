import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BrowserWindow, Menu, nativeImage, session, type MenuItem } from 'electron';
import { isNewConversationCommand, type ChatItem } from '../shared/chat.ts';
import type { AppMetrics, SessionView } from '../shared/ipc.ts';
import { seenIgnoredToken } from '../shared/worktreeFolder.ts';
import type { ThemeChoice } from '../shared/menu.ts';
import { isAwaitingOwner } from '../shared/ownerAttention.ts';
import { chatSettingSources } from './chat/sdkQuery.ts';
import type { AppController } from './controller.ts';
import { MAIN_LOG_NAME } from './finderPlaces.ts';
import type { GateProvider } from './gateProvider.ts';
import { gitRunnerFor } from './git.ts';
import type { Logger } from './log.ts';
import type { NoticeCenter } from './noticeCenter.ts';
import type { SessionManager } from './sessionManager.ts';
import { scanSettings } from './settingsEnv.ts';
import { RENDER_SETUP } from './artifactRender.ts';
import { artifactPainterWith } from './artifactRenderElectron.ts';
import { CANARY_BOX, CANARY_PIXEL, HOSTILE_DNS_NAMES, hostileArtifactHtml, hostileArtifactSvg, plainArtifactHtml, RENDERED_SMOKE_FILES } from './smokeArtifactFixtures.ts';
import { claudeTextAfterAnsweredQuestion, planPermissionAnswer, SCRATCH_ROOTS, scratchGitRepoRefusal, scratchRepoRefusal } from './smokeScratch.ts';
import type { UpdateControls } from './update/updateControls.ts';

export const SMOKE_PATH_ENABLED = !app.isPackaged || __BINNACLE_SMOKE_BUILD__;
const SMOKE_STEPS = ['s2', 'orphan', 'persisted', 's3', 's4', 's5', 's15', 's15-restore', 's15-tools', 's15-questions', 'first-run', 'artifacts-markdown', 'artifacts-rendered', 'update'] as const;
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
const UPDATE_SETTLE_TIMEOUT_MS = 120_000;
const SHOWN_CHAT = '.chat-pane:not([hidden])';
const CHAT_INPUT = `${SHOWN_CHAT} .chat-input:not(:disabled)`;
const CHAT_ROWS = `${SHOWN_CHAT} .chat-rows`;
const OPEN_QUESTION = `${SHOWN_CHAT} .question-card`;
const OPEN_PERMISSION = `${SHOWN_CHAT} .permission-card button:not(:disabled)`;
const QUESTIONS_STEP = 's15-questions';
const BOTH_PATHS_EVENTS = ['chat.permission_same_card', 'chat.permission_already_answered'];
const ANSI_SEQUENCE = /\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g;
const SMOKE_NORMAL_MARKDOWN = 'smoke-notes.md';
const SMOKE_MARKDOWN_CHARS = 96 * 1024;
const LAZY_QUOTE = '> > a\nb\n>\n';
const SMOKE_MARKDOWN_FILES: Record<string, string> = {
  [SMOKE_NORMAL_MARKDOWN]: '# Smoke notes\n\nSome *em* and **strong** text with `code`.\n\n- first item\n- second item\n\n1. one\n2. two\n',
  'smoke-hostile-nesting.md': `${'- '.repeat(5000)}x`,
  'smoke-hostile-quote.md': LAZY_QUOTE.repeat(Math.ceil(SMOKE_MARKDOWN_CHARS / LAZY_QUOTE.length)).slice(0, SMOKE_MARKDOWN_CHARS),
};
const HEARTBEAT_LIMIT_MS = 200;
const ARTIFACT_SETTLED = '.artifact-detail .artifact-md, .artifact-detail .gp-detail';
const PAGE_VISIBILITY = `({ visibilityState: document.visibilityState, hasFocus: document.hasFocus() })`;
const WATCH_CSP_VIOLATIONS =`(() => { window.__smokeCspViolations = []; document.addEventListener('securitypolicyviolation', (event) => window.__smokeCspViolations.push({ directive: event.violatedDirective, blocked: event.blockedURI, source: event.sourceFile })); return true; })()`;
const START_HEARTBEAT = `(() => { clearInterval(window.__smokeBeatTimer); const beat = { last: performance.now(), maxGapMs: 0 }; window.__smokeBeat = beat; window.__smokeBeatTimer = setInterval(() => { const now = performance.now(); beat.maxGapMs = Math.max(beat.maxGapMs, now - beat.last); beat.last = now; }, 16); return true; })()`;
const READ_ARTIFACT_SHOWN = `(() => { clearInterval(window.__smokeBeatTimer); const detail = document.querySelector('.artifact-detail'); return { maxGapMs: Math.round(window.__smokeBeat.maxGapMs), headings: detail.querySelectorAll('.artifact-md .md-h3').length, lists: detail.querySelectorAll('.artifact-md .md-ul, .artifact-md .md-ol').length, plainNote: [...detail.querySelectorAll('.gp-detail')].some((note) => note.innerText.startsWith('Shown as plain text')), plainChars: detail.querySelector('.artifact-pre')?.innerText.length ?? 0 }; })()`;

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
  updates: Pick<UpdateControls, 'view' | 'check' | 'install'>;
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
    else if (request.step === 's15-questions') await questionCardScenario(request.repo, context);
    else if (request.step === 'first-run') await firstRunScenario(request.repo, context);
    else if (request.step === 'artifacts-markdown') await artifactsMarkdownScenario(request.repo, context);
    else if (request.step === 'artifacts-rendered') await artifactsRenderedScenario(request.repo, context);
    else if (request.step === 'update') await updateScenario(context);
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
  const removed = await controller.removeWorktree(worktree.id, seenIgnoredToken(plan));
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
  await ownerConfirmsPluginDirs(context);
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

  menuItem('Find…').click();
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
  await ownerConfirmsPluginDirs(context);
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

async function questionCardScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, sessions, log, window } = context;
  const refusal = scratchRepoRefusal(repo, SCRATCH_ROOTS) ?? userSettingsStillLoaded();
  if (refusal !== null) throw new Error(`${QUESTIONS_STEP} refused: ${refusal}`);
  confirmPendingPluginDirs(context);
  controller.dismissKeelSetup();
  await ownerConfirmsPluginDirs(context);
  window.focus();
  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);

  const first = await openChat(context);
  await answeredQuestion(first, context);
  log(`smoke.${QUESTIONS_STEP}_notices`, { notices: noticeTexts(sessions.chatItems(first)) });
  await cancelledQuestion(first, context);
  const second = await openChat(context);
  await oneCardForTwoAsks(second, worktree.path, context);
  await planModeRoundTrip(second, context);
  log(`smoke.${QUESTIONS_STEP}_done`, { usage: sessionView(sessions, second)?.usage ?? null });
}

function userSettingsStillLoaded(): string | null {
  if (__BINNACLE_SMOKE_BUILD__) return null;
  return `this is not a smoke build, so chat sessions still load user settings; only a smoke build started with BINNACLE_SMOKE_STEP=${QUESTIONS_STEP} leaves them out`;
}

async function openChat(context: SmokeContext): Promise<string> {
  const { sessions, log, window } = context;
  await clickByLabelPrefix(window, 'New session');
  await clickByLabelPrefix(window, 'New Chat');
  if (!(await waitForElement(window, CHAT_INPUT))) throw new Error('chat input never became ready');
  const chat = chatView(sessions);
  if (!chat) throw new Error('no chat session listed');
  const sources = await chatSettingSources(chat.id);
  log(`smoke.${QUESTIONS_STEP}_chat`, { packaged: app.isPackaged, sessionId: chat.id, label: chat.label, sources });
  if (sources.includes('user')) throw new Error(`${QUESTIONS_STEP} refused: chat ${chat.id} still loads user settings (sources ${sources.join(', ')}); the repo or its git directory is not under a scratch folder`);
  return chat.id;
}

async function answeredQuestion(sessionId: string, context: SmokeContext): Promise<void> {
  const { sessions, log, window } = context;
  const badgeBefore = dockBadge();
  const logFrom = logSize();
  await typeInChat(window, 'Use the AskUserQuestion tool once to ask me to pick a colour, with exactly two options: red and blue. After my answer, reply with the picked colour in capital letters and nothing else.');
  await pressKey(window, 'Enter');
  const shown = await waitForElement(window, `${OPEN_QUESTION} .answer-chip:not(:disabled)`);
  await sleep(1000);
  const chips = await chipLabels(window);
  const whileOpen = { badge: dockBadge(), phase: sessionView(sessions, sessionId)?.state.phase, awaiting: awaitingCount(sessions.chatItems(sessionId)), cards: await elementCount(window, OPEN_QUESTION) };
  await captureWindow(window, 'smoke-s15-questions-card.png', log);
  const picked = chips.at(-1) ?? null;
  if (picked !== null) await clickButtonByText(window, `${OPEN_QUESTION} .answer-chip`, `"${picked}"`);
  const pickedInReply = new RegExp(`\\b${escapeRegExp((picked ?? '').toUpperCase())}\\b`);
  const replied = picked !== null && (await waitFor(() => pickedInReply.test(claudeTextAfterAnsweredQuestion(sessions.chatItems(sessionId))), CHAT_TURN_TIMEOUT_MS));
  await waitFor(() => turnOver(sessions, sessionId), CHAT_TURN_TIMEOUT_MS);
  await sleep(SETTLE_MS);
  const items = sessions.chatItems(sessionId);
  const after = { badge: dockBadge(), awaiting: awaitingCount(items), openQuestions: await elementCount(window, OPEN_QUESTION), resolution: lastQuestion(items)?.resolution ?? null };
  await captureWindow(window, 'smoke-s15-questions-answered.png', log);
  logAndRequire(log, 'answered', { shown, chips, picked, badgeBefore, whileOpen, replied, after, secondAsks: secondAsksLogged(logFrom, sessionId), tail: await chatTail(window) }, {
    'question card shown with answer chips': shown && chips.length >= 2,
    'open card raised the Dock badge': whileOpen.badge !== badgeBefore,
    'card resolved as answered': after.resolution?.kind === 'answered',
    'claude replied with the picked answer': replied,
    'Dock badge back to its value before the card': after.badge === badgeBefore,
    'nothing awaits the owner': after.awaiting === 0 && after.openQuestions === 0,
  });
}

async function cancelledQuestion(sessionId: string, context: SmokeContext): Promise<void> {
  const { sessions, log, window } = context;
  const chat = sessions.chat(sessionId);
  const label = sessionView(sessions, sessionId)?.label;
  if (!chat || !label) throw new Error('first chat no longer listed');
  const badgeBefore = dockBadge();
  await typeInChat(window, 'Use the AskUserQuestion tool once to ask me yes or no, with exactly two options: yes and no.');
  await pressKey(window, 'Enter');
  const shown = await waitForElement(window, `${OPEN_QUESTION} .answer-chip:not(:disabled)`);
  await sleep(1000);
  const stopOffered = await buttonShown(window, `${SHOWN_CHAT} .chat-composer-actions .btn-ui`, 'Stop');
  let closeSheet: string | null = null;
  if (stopOffered) await clickButtonByText(window, `${SHOWN_CHAT} .chat-composer-actions .btn-ui`, 'Stop');
  else if (shown) {
    await clickByLabelPrefix(window, `Close ${label}`);
    closeSheet = await pageText(window, 'dialog.sheet[open]');
    await clickButtonByText(window, 'dialog.sheet[open] .btn-ui', 'Close Tab');
  }
  await waitFor(() => lastQuestion(chat.items())?.resolution != null, DRIVER_TIMEOUT_MS);
  await sleep(SETTLE_MS);
  const after = { badge: dockBadge(), awaiting: awaitingCount(chat.items()), resolution: lastQuestion(chat.items())?.resolution ?? null, running: sessions.isRunning(sessionId) };
  logAndRequire(log, 'cancelled', { shown, stopOffered, closedBy: stopOffered ? 'stop' : 'close_tab', closeSheet, badgeBefore, after }, {
    'question card shown': shown,
    'card resolved as cancelled': after.resolution?.kind === 'cancelled',
    'nothing awaits the owner': after.awaiting === 0,
    'Dock badge back to its value before the card': after.badge === badgeBefore,
  });
}

async function oneCardForTwoAsks(sessionId: string, worktreePath: string, context: SmokeContext): Promise<void> {
  const { log } = context;
  const fileName = `smoke-questions-${Date.now().toString(36)}.txt`;
  const file = path.join(worktreePath, fileName);
  const denied = await permissionRound(sessionId, `Use the Write tool to create the file ${fileName} in this folder containing the single word hello. If the tool is denied, say DENIED and stop; do not try another way.`, 'Deny', context);
  logAndRequire(log, 'deny', { ...denied, fileName, fileExists: existsSync(file) }, {
    'one card shown': denied.shown && denied.cardsWhileOpen === 1,
    'one permission item for the call': denied.newPermissionItems === 1,
    'Deny left no file': !existsSync(file),
    'no live button remains': denied.liveButtons === 0 && denied.awaiting === 0,
  });
  const allowed = await permissionRound(sessionId, 'Now try the same Write once more.', 'Allow once', context);
  logAndRequire(log, 'allow_once', { ...allowed, fileName, fileExists: existsSync(file) }, {
    'one card shown': allowed.shown && allowed.cardsWhileOpen === 1,
    'one permission item for the call': allowed.newPermissionItems === 1,
    'Allow once wrote the file': existsSync(file),
    'no second card or live button remains': allowed.liveButtons === 0 && allowed.awaiting === 0,
  });
  logAndRequire(log, 'two_paths', { deny: denied.secondAsks, allowOnce: allowed.secondAsks }, {
    'claude asked a second time about the denied call and it joined the same card': denied.secondAsks > 0,
    'claude asked a second time about the allowed call and it joined the same card': allowed.secondAsks > 0,
  });
}

async function permissionRound(sessionId: string, prompt: string, choice: string, context: SmokeContext) {
  const { sessions, log, window } = context;
  const logFrom = logSize();
  const permissionsBefore = permissionCount(sessions.chatItems(sessionId));
  await typeInChat(window, prompt);
  await pressKey(window, 'Enter');
  const shown = await waitForElement(window, OPEN_PERMISSION);
  await sleep(1000);
  const cardsWhileOpen = await elementCount(window, `${SHOWN_CHAT} .permission-card`);
  const text = await pageText(window, `${SHOWN_CHAT} .permission-card`);
  await captureWindow(window, `smoke-s15-questions-${choice === 'Deny' ? 'deny' : 'allow'}.png`, log);
  if (shown) await clickButtonByText(window, OPEN_PERMISSION, choice);
  const ended = await waitFor(() => turnOver(sessions, sessionId), CHAT_TURN_TIMEOUT_MS);
  await sleep(1000);
  const items = sessions.chatItems(sessionId);
  return {
    shown,
    cardsWhileOpen,
    text,
    ended,
    newPermissionItems: permissionCount(items) - permissionsBefore,
    liveButtons: await elementCount(window, OPEN_PERMISSION),
    awaiting: awaitingCount(items),
    secondAsks: secondAsksLogged(logFrom, sessionId),
    tail: await chatTail(window),
  };
}

async function planModeRoundTrip(sessionId: string, context: SmokeContext): Promise<void> {
  const { log } = context;
  try {
    const entered = await planTurn(sessionId, 'If you have a tool named EnterPlanMode, call it now and do nothing else. If you do not have it, reply with the single word NOPLAN.', 'EnterPlanMode', context);
    log(`smoke.${QUESTIONS_STEP}_plan_enter`, entered);
    if (!entered.called) return;
    const exited = await planTurn(sessionId, 'Call the ExitPlanMode tool now with the plan: make no changes. Use no other tool.', 'ExitPlanMode', context);
    log(`smoke.${QUESTIONS_STEP}_plan_exit`, exited);
  } catch (error) {
    log(`smoke.${QUESTIONS_STEP}_plan_unfinished`, { message: error instanceof Error ? error.message : String(error) });
  }
}

async function planTurn(sessionId: string, prompt: string, tool: string, context: SmokeContext) {
  const { sessions, log, window } = context;
  const itemsBefore = sessions.chatItems(sessionId).length;
  await typeInChat(window, prompt);
  await pressKey(window, 'Enter');
  await waitFor(() => sessionView(sessions, sessionId)?.state.phase === 'working', DRIVER_TIMEOUT_MS);
  const notWorking = () => sessionView(sessions, sessionId)?.state.phase !== 'working';
  await waitFor(notWorking, CHAT_TURN_TIMEOUT_MS);
  const permission = planPermissionAnswer(sessions.chatItems(sessionId), tool);
  const question = await pageText(window, OPEN_QUESTION);
  if (permission !== null) await clickButtonByText(window, OPEN_PERMISSION, permission.choice);
  if (permission?.choice === 'Deny') log(`smoke.${QUESTIONS_STEP}_plan_denied`, { asked: tool, denied: permission.tool, target: permission.target });
  await waitFor(notWorking, CHAT_TURN_TIMEOUT_MS);
  await sleep(1000);
  const added = sessions.chatItems(sessionId).slice(itemsBefore);
  const called = added.some((item) => (item.kind === 'permission' || item.kind === 'tool_call') && item.tool === tool);
  return { tool, called, permission, question, phase: sessionView(sessions, sessionId)?.state ?? null, notices: noticeTexts(added), tail: await chatTail(window) };
}

function logAndRequire(log: Logger, name: string, facts: Record<string, unknown>, required: Record<string, boolean>): void {
  log(`smoke.${QUESTIONS_STEP}_${name}`, { ...facts, required });
  const missed = Object.entries(required).flatMap(([what, held]) => (held ? [] : [what]));
  if (missed.length > 0) throw new Error(`${QUESTIONS_STEP} ${name}: not seen: ${missed.join('; ')}`);
}

function turnOver(sessions: SessionManager, sessionId: string): boolean {
  return sessionView(sessions, sessionId)?.state.phase === 'waiting' && awaitingCount(sessions.chatItems(sessionId)) === 0;
}

function awaitingCount(items: readonly ChatItem[]): number {
  return items.filter(isAwaitingOwner).length;
}

function permissionCount(items: readonly ChatItem[]): number {
  return items.filter((item) => item.kind === 'permission').length;
}

function lastQuestion(items: readonly ChatItem[]) {
  return items.findLast((item): item is Extract<ChatItem, { kind: 'question' }> => item.kind === 'question');
}

function noticeTexts(items: readonly ChatItem[]): string[] {
  return items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []));
}

function dockBadge(): string | null {
  return app.dock?.getBadge() ?? null;
}

async function chipLabels(window: BrowserWindow): Promise<string[]> {
  const texts: unknown = await pageEval(window, `[...document.querySelectorAll(${JSON.stringify(`${OPEN_QUESTION} .answer-chip`)})].map((chip) => chip.innerText)`);
  if (!Array.isArray(texts)) return [];
  return texts.flatMap((text) => (typeof text === 'string' ? [/^Answer: "(.*)"$/.exec(text)?.[1] ?? text] : []));
}

async function buttonShown(window: BrowserWindow, selector: string, text: string): Promise<boolean> {
  return (await pageEval(window, `[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.innerText.includes(${JSON.stringify(text)}))`)) === true;
}

async function chatTail(window: BrowserWindow): Promise<string> {
  return ((await pageText(window, CHAT_ROWS)) ?? '').slice(-300);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mainLogFile(): string {
  return path.join(app.getPath('logs'), MAIN_LOG_NAME);
}

function logSize(): number {
  return existsSync(mainLogFile()) ? statSync(mainLogFile()).size : 0;
}

function secondAsksLogged(fromByte: number, sessionId: string): number {
  const added = readFileSync(mainLogFile()).subarray(fromByte).toString('utf8');
  return added.split('\n').filter((line) => BOTH_PATHS_EVENTS.includes(line.split(' ')[1] ?? '') && line.includes(`"sessionId":${JSON.stringify(sessionId)}`)).length;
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

async function artifactsMarkdownScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, log, window } = context;
  const refusal = __BINNACLE_SMOKE_BUILD__ ? await scratchGitRepoRefusal(repo, SCRATCH_ROOTS, gitRunnerFor({ PATH: '/usr/bin:/bin', HOME: os.homedir(), LANG: 'C' })) : scratchRepoRefusal(repo, SCRATCH_ROOTS);
  if (refusal !== null) throw new Error(`artifacts-markdown refused: ${refusal}`);
  const logFrom = logSize();
  for (const [name, text] of Object.entries(SMOKE_MARKDOWN_FILES)) writeFileSync(path.join(repo, name), text);
  confirmPendingPluginDirs(context);
  controller.dismissKeelSetup();
  window.show();
  window.focus();
  window.webContents.setBackgroundThrottling(false);
  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);
  log('smoke.artifacts_markdown_window', { visible: window.isVisible(), focused: window.isFocused(), page: await pageEval(window, PAGE_VISIBILITY) });
  await pageEval(window, WATCH_CSP_VIOLATIONS);
  await menuItem('Show Artifacts').click();
  log('smoke.artifacts_markdown_list', { listed: await waitForElement(window, '.artifact-row'), rows: await pageText(window, '.artifact-list') });

  const shown: Record<string, ArtifactMarkdownShown> = {};
  for (const name of Object.keys(SMOKE_MARKDOWN_FILES)) {
    shown[name] = await openArtifactMarkdown(window, name);
    log('smoke.artifacts_markdown_shown', { name, ...shown[name] });
  }
  const violations = await pageEval(window, 'window.__smokeCspViolations ?? null');
  const consoleLines = readFileSync(mainLogFile()).subarray(logFrom).toString('utf8').split('\n').filter((line) => line.includes('renderer.console'));
  log('smoke.artifacts_markdown_console', { violations, consoleLines });

  const normal = shown[SMOKE_NORMAL_MARKDOWN]!;
  const hostile = Object.entries(shown).filter(([name]) => name !== SMOKE_NORMAL_MARKDOWN);
  const required = {
    'normal file drawn with a heading and a list': normal.headings > 0 && normal.lists > 0 && !normal.plainNote,
    'hostile files shown as plain text with the note': hostile.every(([, facts]) => facts.plainNote && facts.headings === 0),
    [`heartbeat gaps under ${HEARTBEAT_LIMIT_MS} ms while each file opened`]: Object.values(shown).every((facts) => facts.maxGapMs < HEARTBEAT_LIMIT_MS),
    'no CSP violation': Array.isArray(violations) && violations.length === 0,
    'no worker failure logged': !consoleLines.some((line) => /markdown\.worker_|Content Security Policy/.test(line)),
  };
  const missed = Object.entries(required).flatMap(([what, held]) => (held ? [] : [what]));
  if (missed.length > 0) throw new Error(`artifacts-markdown not seen: ${missed.join('; ')}`);
  log('smoke.artifacts-markdown_done', { required });
}

const RENDERED_OUTCOME = `(() => { const detail = document.querySelector('.artifact-detail'); if (detail?.querySelector('.artifact-picture')) return 'picture'; return [...(detail?.querySelectorAll('.gp-detail') ?? [])].some((note) => note.innerText.startsWith('Not rendered')) ? 'refused' : ''; })()`;
const READ_RENDERED_SHOWN = `(() => { const detail = document.querySelector('.artifact-detail'); const picture = detail.querySelector('.artifact-picture'); return { picture: picture ? { naturalWidth: picture.naturalWidth, naturalHeight: picture.naturalHeight, cssWidth: picture.width, cssHeight: picture.height, alt: picture.alt, src: picture.src } : null, pressed: [...detail.querySelectorAll('.view-toggle-btn')].map((button) => button.innerText + '=' + button.getAttribute('aria-pressed')), notes: [...detail.querySelectorAll('.gp-detail')].map((note) => note.innerText), sourceShown: Boolean(detail.querySelector('.artifact-pre')) }; })()`;

interface RenderedShown {
  picture: { naturalWidth: number; naturalHeight: number; cssWidth: number; cssHeight: number; alt: string; src: string } | null;
  pressed: string[];
  notes: string[];
  sourceShown: boolean;
}

async function artifactsRenderedScenario(repo: string, context: SmokeContext): Promise<void> {
  const { controller, log, window } = context;
  const refusal = __BINNACLE_SMOKE_BUILD__ ? await scratchGitRepoRefusal(repo, SCRATCH_ROOTS, gitRunnerFor({ PATH: '/usr/bin:/bin', HOME: os.homedir(), LANG: 'C' })) : scratchRepoRefusal(repo, SCRATCH_ROOTS);
  if (refusal !== null) throw new Error(`artifacts-rendered refused: ${refusal}`);
  const canary = await startCanary();
  const dnsLog = await canaryNameLog(RENDER_SETUP.partition, 'shipped');
  const logFrom = logSize();
  writeFileSync(path.join(repo, RENDERED_SMOKE_FILES.normal), plainArtifactHtml());
  writeFileSync(path.join(repo, RENDERED_SMOKE_FILES.hostile), hostileArtifactHtml(canary.origin));
  writeFileSync(path.join(repo, RENDERED_SMOKE_FILES.svg), hostileArtifactSvg(canary.origin));
  confirmPendingPluginDirs(context);
  controller.dismissKeelSetup();
  window.show();
  window.focus();
  const project = await projectFor(repo, context);
  const worktree = project.worktrees.find((candidate) => candidate.path === project.root);
  if (!worktree?.branch) throw new Error('main worktree with a branch not listed');
  await clickByLabelPrefix(window, `${worktree.branch},`);
  const pageUrl = window.webContents.getURL();
  const createdWindows: string[] = [];
  let liveRenders = 0;
  const noteCreated = (_event: unknown, created: BrowserWindow) => {
    createdWindows.push(created.webContents.getType());
    liveRenders += 1;
    created.once('closed', () => {
      liveRenders -= 1;
    });
  };
  app.on('browser-window-created', noteCreated);
  const focusChanges: Array<{ change: string; rendersStarted: number; renderWindowsOpen: number }> = [];
  const noteBlur = () => focusChanges.push({ change: 'window blur', rendersStarted: createdWindows.length, renderWindowsOpen: liveRenders });
  const noteResign = () => focusChanges.push({ change: 'app resigned active', rendersStarted: createdWindows.length, renderWindowsOpen: liveRenders });
  window.on('blur', noteBlur);
  app.on('did-resign-active', noteResign);
  const before = { windows: BrowserWindow.getAllWindows().length, focused: window.isFocused(), focusedId: BrowserWindow.getFocusedWindow()?.id ?? null };
  await pageEval(window, WATCH_CSP_VIOLATIONS);
  await menuItem('Show Artifacts').click();
  log('smoke.artifacts_rendered_list', { listed: await waitForElement(window, '.artifact-row'), rows: await pageText(window, '.artifact-list'), before });

  let larger: LargerShown | null = null;
  const shown: Record<string, RenderedShown & { toggled: { source: RenderedShown; rendered: RenderedShown } | null; canaryPixel: string | null }> = {};
  for (const name of Object.values(RENDERED_SMOKE_FILES)) {
    await clickArtifactRow(window, name);
    const settled = await waitForPage(async () => String(await pageEval(window, RENDERED_OUTCOME)), /^(picture|refused)$/);
    const first = (await pageEval(window, READ_RENDERED_SHOWN)) as RenderedShown;
    let toggled = null;
    if (first.picture !== null) {
      await clickButtonByText(window, '.view-toggle-btn', 'Source');
      const source = (await pageEval(window, READ_RENDERED_SHOWN)) as RenderedShown;
      await clickButtonByText(window, '.view-toggle-btn', 'Rendered');
      const rendered = (await pageEval(window, READ_RENDERED_SHOWN)) as RenderedShown;
      toggled = { source, rendered };
    }
    shown[name] = { ...first, toggled, canaryPixel: first.picture === null ? null : canaryPixelOf(first.picture.src, first.picture.cssWidth) };
    if (name === RENDERED_SMOKE_FILES.normal && first.picture !== null) larger = await largerView(window);
    log('smoke.artifacts_rendered_shown', { name, settled, ...first, picture: first.picture && { ...first.picture, src: `${first.picture.src.slice(0, 40)}… (${first.picture.src.length} chars)` }, toggled: toggled && { source: { sourceShown: toggled.source.sourceShown, picture: toggled.source.picture !== null, pressed: toggled.source.pressed }, rendered: { sourceShown: toggled.rendered.sourceShown, picture: toggled.rendered.picture !== null, pressed: toggled.rendered.pressed } }, canaryPixel: shown[name].canaryPixel });
    await clickButtonByText(window, '.artifact-back', 'Back');
    await waitForElement(window, '.artifact-row');
  }
  await sleep(SETTLE_MS);
  app.removeListener('browser-window-created', noteCreated);
  window.removeListener('blur', noteBlur);
  app.removeListener('did-resign-active', noteResign);
  canary.close();
  const after = { windows: BrowserWindow.getAllWindows().length, focused: window.isFocused(), focusedId: BrowserWindow.getFocusedWindow()?.id ?? null, pageUrl: window.webContents.getURL() };
  const violations = await pageEval(window, 'window.__smokeCspViolations ?? null');
  const added = readFileSync(mainLogFile()).subarray(logFrom).toString('utf8').split('\n');
  const renders = added.filter((line) => line.includes('artifact_render.done'));
  const deniedNavigation = added.filter((line) => /artifact_render\.(navigation_denied|open_denied|download_cancelled)|window\.(open_denied|navigation_denied)/.test(line));
  const lookedUp = await dnsLog.stop();
  const control = await dnsControl(canary.origin, log);
  log('smoke.artifacts_rendered_dns', { fixtureNames: HOSTILE_DNS_NAMES, lookedUpByTheApp: lookedUp, lookedUpWithPrefetchingOn: control });
  log('smoke.artifacts_rendered_larger', { larger });
  log('smoke.artifacts_rendered_egress', { canaryRequests: canary.requests, canaryConnections: canary.connections(), createdWindows, after, focusChanges, violations, renders: renders.length, deniedNavigation });

  const pictures = Object.values(shown);
  const required = {
    'each file shown as a picture by default': pictures.every((facts) => facts.picture !== null && facts.picture.naturalWidth > 0 && facts.pressed[0] === 'Rendered=true'),
    'the toggle switches to the source and back to the same picture': pictures.every((facts) => facts.toggled !== null && facts.toggled.source.sourceShown && facts.toggled.source.picture === null && facts.toggled.rendered.picture?.src === facts.picture?.src),
    'the larger view opened a wider picture and Escape closed only the dialog': larger !== null && larger.width > (shown[RENDERED_SMOKE_FILES.normal]?.picture?.cssWidth ?? Infinity) && !larger.openAfterEscape && larger.detailAfterEscape,
    'toggling drew nothing again: one render per file and one for the larger view': renders.length === pictures.length + 1,
    'scripts did not change the canary in any picture': pictures.every((facts) => facts.canaryPixel === CANARY_PIXEL),
    'no request and no connection reached the canary': canary.requests.length === 0 && canary.connections() === 0,
    "no name in the files reached Chromium's resolver, while the same file with DNS prefetching on did": lookedUp.length === 0 && control.length > 0,
    'one hidden window per render, all gone afterwards, no other window opened': createdWindows.length === pictures.length + 1 && createdWindows.every((type) => type === 'offscreen') && after.windows === before.windows,
    'the app window kept its page': after.pageUrl === pageUrl,
    'no focus change while a render window was open': focusChanges.every((change) => change.renderWindowsOpen === 0),
    'no CSP violation in the app page': Array.isArray(violations) && violations.length === 0,
  };
  const missed = Object.entries(required).flatMap(([what, held]) => (held ? [] : [what]));
  if (missed.length > 0) throw new Error(`artifacts-rendered not seen: ${missed.join('; ')}`);
  log('smoke.artifacts-rendered_done', { required });
}

interface LargerShown {
  width: number;
  naturalWidth: number;
  openAfterEscape: boolean;
  detailAfterEscape: boolean;
}

async function largerView(window: BrowserWindow): Promise<LargerShown | null> {
  await clickButtonByText(window, '.artifact-view-row .link-btn', 'Larger view');
  if (!(await waitForElement(window, 'dialog.artifact-larger[open] .artifact-picture'))) return null;
  const picture = (await pageEval(window, `(() => { const picture = document.querySelector('dialog.artifact-larger .artifact-picture'); return { width: picture.width, naturalWidth: picture.naturalWidth }; })()`)) as { width: number; naturalWidth: number };
  await pressKey(window, 'Escape');
  const openAfterEscape = (await pageEval(window, `Boolean(document.querySelector('dialog.artifact-larger[open]'))`)) === true;
  const detailAfterEscape = (await pageEval(window, `Boolean(document.querySelector('.artifact-detail .artifact-picture'))`)) === true;
  return { ...picture, openAfterEscape, detailAfterEscape };
}

const DNS_CONTROL_PARTITION = 'binnacle-smoke-dns-control';

async function dnsControl(origin: string, log: Logger): Promise<string[]> {
  const prefetching = { ...RENDER_SETUP, partition: DNS_CONTROL_PARTITION, preferences: { ...RENDER_SETUP.preferences, additionalArguments: [] } };
  const controlLog = await canaryNameLog(DNS_CONTROL_PARTITION, 'control');
  await artifactPainterWith(prefetching, { deviceScale: () => 1, log }).paint(async () => ({ kind: 'source', text: hostileArtifactHtml(origin), stamp: 'smoke-control' }), 'html', 480);
  await sleep(SETTLE_MS);
  return controlLog.stop();
}

async function canaryNameLog(partition: string, label: string): Promise<{ stop: () => Promise<string[]> }> {
  const file = path.join(app.getPath('temp'), `binnacle-smoke-netlog-${process.pid}-${label}.json`);
  const watched = session.fromPartition(partition, { cache: false });
  await watched.netLog.startLogging(file, { captureMode: 'everything' });
  return {
    stop: async () => {
      await watched.netLog.stopLogging();
      const text = readFileSync(file, 'utf8');
      rmSync(file, { force: true });
      return [...new Set(HOSTILE_DNS_NAMES.filter((name) => text.includes(name)))];
    },
  };
}

async function clickArtifactRow(window: BrowserWindow, name: string): Promise<void> {
  const script = `(() => { const target = [...document.querySelectorAll('.artifact-row')].find((row) => row.getAttribute('data-tip')?.startsWith(${JSON.stringify(`${name}\n`)})); target?.click(); return Boolean(target); })()`;
  if ((await pageEval(window, script)) !== true) throw new Error(`no artifact row for ${name}`);
  await sleep(500);
}

function canaryPixelOf(dataUrl: string, cssWidth: number): string | null {
  const image = nativeImage.createFromDataURL(dataUrl);
  const size = image.getSize();
  if (size.width === 0 || cssWidth === 0) return null;
  const scale = size.width / cssWidth;
  const x = Math.round((CANARY_BOX.x + CANARY_BOX.size / 2) * scale);
  const y = Math.round((CANARY_BOX.y + CANARY_BOX.size / 2) * scale);
  const bitmap = image.toBitmap();
  const at = (y * size.width + x) * 4;
  return `#${[bitmap[at + 2], bitmap[at + 1], bitmap[at]].map((channel) => (channel ?? 0).toString(16).padStart(2, '0')).join('')}`;
}

async function startCanary(): Promise<{ origin: string; requests: string[]; connections: () => number; close: () => void }> {
  const requests: string[] = [];
  let connections = 0;
  const server = createServer((request, response) => {
    requests.push(request.url ?? '');
    response.end('x');
  });
  server.on('connection', () => {
    connections += 1;
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the canary has no port');
  return { origin: `http://127.0.0.1:${address.port}`, requests, connections: () => connections, close: () => server.close() };
}

interface ArtifactMarkdownShown {
  settled: boolean;
  maxGapMs: number;
  headings: number;
  lists: number;
  plainNote: boolean;
  plainChars: number;
}

async function openArtifactMarkdown(window: BrowserWindow, name: string): Promise<ArtifactMarkdownShown> {
  await pageEval(window, START_HEARTBEAT);
  await clickButtonByText(window, '.artifact-row', name);
  const settled = await waitForElement(window, ARTIFACT_SETTLED);
  await sleep(SETTLE_MS);
  const facts = (await pageEval(window, READ_ARTIFACT_SHOWN)) as Omit<ArtifactMarkdownShown, 'settled'>;
  await clickButtonByText(window, '.artifact-back', 'Back');
  await waitForElement(window, '.artifact-row');
  return { settled, ...facts };
}

async function restoredChatScenario(context: SmokeContext): Promise<void> {
  await ownerConfirmsPluginDirs(context);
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

async function ownerConfirmsPluginDirs({ controller, log }: SmokeContext): Promise<void> {
  if (!controller.snapshot().pluginDirs.pending) return;
  log('smoke.waiting_for_owner', { window: 'plugin directories confirmation' });
  const confirmed = await controller.confirmPluginDirs();
  log('smoke.owner_answered', { confirmed });
  if (!confirmed) throw new Error('the owner did not confirm the plugin directories, so no chat can start');
}

function confirmPendingPluginDirs({ controller, log }: SmokeContext): void {
  if (!controller.snapshot().firstLaunch.dataDirsConfirmed) controller.confirmDataDirs();
  const pending = controller.snapshot().pluginDirs.pending;
  if (pending) log('smoke.plugin_dirs_pending', { file: pending.file, confirmBy: 'owner dialog' });
}

async function updateScenario({ updates, log }: SmokeContext): Promise<void> {
  log('smoke.update_view', { view: updates.view() });
  void updates.check();
  const settled = await waitFor(() => ['ready', 'failed'].includes(updates.view().state.phase), UPDATE_SETTLE_TIMEOUT_MS);
  const { state } = updates.view();
  log('smoke.update_state', { settled, state });
  if (state.phase !== 'ready') {
    log('smoke.update_not_ready', { phase: state.phase });
    return;
  }
  log('smoke.update_install', { requested: updates.install() });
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
