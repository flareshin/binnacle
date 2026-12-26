import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLAUDE_CHOICE_UNSIGNED } from '../src/main/claudeChoice.ts';
import { ConfirmationKey } from '../src/main/confirmationKey.ts';
import test from 'node:test';
import { setImmediate as setImmediatePromise } from 'node:timers/promises';
import type { KeelCheckView, KeelSetupView, KeelUpdateResult } from '../src/shared/keelSetup.ts';
import { fakeAnthropicKey, fakeJwt } from './helpers/fakeSecrets.ts';
import { registerIpc, type AppServices, type IpcSender } from '../src/main/ipcHandlers.ts';
import { INVOKE_CHANNELS } from '../src/shared/ipc.ts';
import type { ChatItem } from '../src/shared/chat.ts';
import type { ThemeChoice } from '../src/shared/menu.ts';
import type { Preferences } from '../src/shared/preferences.ts';
import { AppController, CODEX_NOT_FOUND_ERROR, MAIN_WORKTREE_ARCHIVE_ERROR, NOTHING_SAVED_ERROR, UNKNOWN_WORKTREE_ERROR, OPEN_FAILED_ERROR, PAST_CHAT_NOT_LISTED_ERROR, PAST_CHATS_LIMIT, PUBLISH_BUSY_ERROR, PROJECTS_REREAD_MIN_INTERVAL_MS } from '../src/main/controller.ts';
import { OPEN_TABS_ARCHIVE_ERROR } from '../src/shared/worktreeFolder.ts';
import type { SavedSessionInfo } from '../src/main/chat/sdkHistory.ts';
import { PAST_CHAT_UNTITLED } from '../src/shared/ipc.ts';
import { gatedReposFile, readGatedRegistry } from '../src/main/gatedRegistry.ts';
import { KeelSetup, type CommandRun, type KeelDetection } from '../src/main/keelSetup.ts';
import { KEEL_UPDATE_RECHECK_MS } from '../src/main/keelUpdate.ts';
import { installKeelFixture, type KeelInstall } from './helpers/keelFixture.ts';
import { CONFIRM_BUTTON, digestPrefix, type OwnerDialogOptions } from '../src/main/ownerConfirm.ts';
import { ownerWindowText } from '../src/main/ownerWindowPage.ts';
import { AppStateStore, openTabsIn } from '../src/main/appStateStore.ts';
import { folderPresence, type GitCommandName } from '../src/main/git.ts';
import { ProjectRegistry } from '../src/main/projects.ts';
import { ProjectStore } from '../src/main/projectStore.ts';
import { CodexSession } from '../src/main/codex/codexSession.ts';
import { gatedWithoutHookText, gateUnreadText, noHookText, noWrites, STARTED_BY_CHAT_TEXT } from '../src/main/codex/codexWrites.ts';
import type { CodexWrites } from '../src/main/codex/codexWrites.ts';
import type { CodexGuard, GuardReading } from '../src/main/codex/codexGuard.ts';
import type { GateDetection } from '../src/main/gateCheck.ts';
import type { KeelRun } from '../src/main/gateCheck.ts';
import type { CodexTurnHandlers, CodexTurnRequest } from '../src/main/codex/codexTurn.ts';
import type { ChatStarter } from '../src/main/agents/agentAdapter.ts';
import { SessionManager } from '../src/main/sessionManager.ts';
import type { StartableKind } from '../src/main/chat/sessionSend.ts';
import { claudeUserConfigDir, hooksDisabledIn, keelPluginDisabledIn, projectSettingsFiles } from '../src/main/settingsEnv.ts';
import { sessionIsOnScreen } from '../src/main/notices.ts';
import { buildSpawnEnv } from '../src/main/spawnEnv.ts';
import type { ForegroundRead } from '../src/main/processControl.ts';
import { FakePty } from './helpers/fakePty.ts';
import { fakeChatStarter } from './helpers/fakeChat.ts';
import { gitSandbox } from './helpers/gitFixture.ts';

interface FakeDialog {
  shown: OwnerDialogOptions[];
  answer: (options: OwnerDialogOptions) => Promise<number>;
}

interface SavedWorld {
  ids: Set<string>;
  history: ChatItem[];
  unreadable: boolean;
  unreadableTranscripts: string[];
  listed: SavedSessionInfo[];
  listedFor: Array<[string, number]>;
}

interface KeelWorld {
  missing: boolean;
  failedChecks?: KeelCheckView[];
  clock: Date;
  isPackaged: boolean;
  script: string | null;
  updateScript: string | null;
  update: KeelUpdateResult;
  slowUpdates: Array<Promise<KeelUpdateResult>>;
  updatesRead: KeelUpdateResult[];
  updateButtonUsableAtRead: boolean[];
  updateReads: number;
  opened: Array<readonly string[]>;
  copied: number;
  logged: string[];
}

const KEEL_FIRST_CHECK = '2026-12-07T10:43:00.000Z';
const KEEL_SECOND_CHECK = '2026-12-07T11:05:00.000Z';
const KEEL_CHECKOUT_FOUND: KeelCheckView = { id: 'checkout', label: 'keel checkout at ~/git/keel', ok: true, detail: '/Users/owner/git/keel' };
const KEEL_PRESENT: KeelDetection = { checks: [KEEL_CHECKOUT_FOUND], missing: false, status: 'installed', cliPath: '/Users/owner/.claude/bin/keel' };
const KEEL_UPDATE_AVAILABLE: KeelUpdateResult = { kind: 'available', head: 'a'.repeat(40), latest: 'b'.repeat(40) };

function approvingKeel(args: readonly string[]): KeelRun {
  const chain = 'rv-20261209T000000Z-abc123';
  const answer =
    args[1] === 'check'
      ? { gated: true, ok: true, risk: 'standard', root_run_id: chain, reasons: [] }
      : { repo: 'owner/web-app', tests: [], chains: [{ root_run_id: chain, head_evidence_id: 'review-1', verdict: 'PASS', approved: true }] };
  return { exitCode: 0, stdout: JSON.stringify(answer), stderr: '' };
}

function controllerFor(
  t: test.TestContext,
  dataDirs: { CLAUDE_CONFIG_DIR?: string; KEEL_OVERLAY_DIR?: string } = {},
  dataDirsConfirmed = true,
  isPackaged = true,
  options: { realKeel?: boolean; savedSessionsOff?: boolean; loginShell?: string; claudeFiles?: Record<string, { isFile: boolean; isExecutable: boolean }>; chosenClaudeAtStart?: string; loginShellValues?: Record<string, string>; claudeLookup?: (chosenClaude: string | null) => string | null; startChat?: ChatStarter; tabsStartedByChats?: boolean; keelApproves?: boolean } = {},
) {
  const codex: { path: string | null; turns: CodexTurnRequest[]; handlers: CodexTurnHandlers[]; writes: CodexWrites[]; gate: GateDetection; guard: GuardReading } = { path: '/opt/homebrew/bin/codex', turns: [], handlers: [], writes: [], gate: { kind: 'ungated' }, guard: { ok: false, detail: 'not installed' } };
  const dialog: FakeDialog = { shown: [], answer: () => Promise.resolve(0) };
  const saved: SavedWorld = { ids: new Set(), history: [], unreadable: false, unreadableTranscripts: [], listed: [], listedFor: [] };
  const openedInMacOs: Array<readonly string[]> = [];
  const macOsOpen = { exitCode: 0 as number | null };
  const appliedThemes: ThemeChoice[] = [];
  const changeNotices = { count: 0 };
  const shownWorktreeChanges = { count: 0 };
  const clock = { now: new Date('2026-12-07T00:00:00Z') };
  const events: Array<{ name: string; fields: unknown }> = [];
  const box = gitSandbox();
  const gitFault: { command: GitCommandName | null } = { command: null };
  t.after(box.cleanup);
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-ctl-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const killed: number[] = [];
  const foreground: { read: ForegroundRead; asked: number[] } = { read: { kind: 'idle' }, asked: [] };
  const ptys: FakePty[] = [];
  const appState = new AppStateStore(dataDir);
  let nextId = 0;
  const sessions = new SessionManager(
    {
      spawnPty: (file, args, options) => {
        const pty = new FakePty(7000 + nextId, file, args, options);
        ptys.push(pty);
        return pty;
      },
      killTree: async (pid) => {
        killed.push(pid);
        return { targets: [pid], escalated: false, survivors: [] };
      },
      now: () => 0,
      newSessionId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
      log: () => {},
      openTabs: openTabsIn(appState),
      ...(options.startChat ? { startChat: options.startChat } : {}),
      ...(options.tabsStartedByChats ? { startTabForChat: (worktreeId: string, kind: StartableKind) => controller.startTabForChat(worktreeId, kind) } : {}),
      startCodex: (request, events) =>
        new CodexSession(
          {
            startTurn: (turn, handlers) => {
              codex.turns.push(turn);
              codex.writes.push(request.writes);
              codex.handlers.push(handlers);
              return { pid: null, allow: () => false, deny: () => false, interrupt: () => {}, kill: () => {} };
            },
            log: () => {},
          },
          events,
          request,
        ),
      readForeground: async (pid) => {
        foreground.asked.push(pid);
        return foreground.read;
      },
    },
    { data: () => {}, state: () => {} },
  );
  const host = { home: path.join(box.dir, 'home'), user: 'owner', shell: options.loginShell ?? '/bin/zsh', tmpdir: os.tmpdir() };
  const spawnEnv = buildSpawnEnv(host, dataDirs, []);
  const keel: KeelWorld = {
    missing: false,
    clock: new Date(KEEL_FIRST_CHECK),
    isPackaged,
    script: '/Applications/binnacle.app/Contents/Resources/keel-install.command',
    updateScript: '/Applications/binnacle.app/Contents/Resources/keel-update.command',
    update: { kind: 'current', head: 'a'.repeat(40) },
    slowUpdates: [],
    updatesRead: [],
    updateButtonUsableAtRead: [],
    updateReads: 0,
    opened: [],
    copied: 0,
    logged: [],
  };
  const install: KeelInstall | null = options.realKeel ? installKeelFixture(host.home) : null;
  const keelSetup = new KeelSetup({
    isPackaged,
    now: () => keel.clock,
    probe: install?.probe(spawnEnv) ?? (async () => ({ ...KEEL_PRESENT, checks: keel.failedChecks ?? KEEL_PRESENT.checks, missing: keel.missing, status: keel.missing ? 'not_installed' : 'installed' })),
    projectDisablesKeel: (cwd) => keelPluginDisabledIn(projectSettingsFiles(cwd)),
    hooksDisabled: (cwd) => hooksDisabledIn([path.join(claudeUserConfigDir(host.home, spawnEnv), 'settings.json'), ...projectSettingsFiles(cwd)]),
    readRegistry: () => readGatedRegistry(gatedReposFile(spawnEnv.KEEL_OVERLAY_DIR!)),
    installScript: () => keel.script,
    updateScript: () => keel.updateScript,
    readUpdate: () => {
      keel.updateReads++;
      return keel.slowUpdates.shift() ?? Promise.resolve(keel.update);
    },
    onUpdateRead: (update, updateButtonUsable) => {
      keel.updatesRead.push(update);
      keel.updateButtonUsableAtRead.push(updateButtonUsable);
    },
    openTerminal: async (argv): Promise<CommandRun> => {
      keel.opened.push(argv);
      return { exitCode: 0, stdout: '' };
    },
    copyCommands: () => void keel.copied++,
    seen: () => appState.state().keelSetupSeen,
    markSeen: () => appState.markKeelSetupSeen(),
    log: (event) => keel.logged.push(event),
    notifyChanged: () => {},
  });
  const controller = new AppController({
    isPackaged,
    findCodex: async () => codex.path,
    runtime: {
      host,
      binaries: [{ name: 'claude', path: options.claudeLookup ? null : '/bin/claude', searched: ['/bin/claude'] }, ...(options.keelApproves ? [{ name: 'keel' as const, path: '/opt/keel/bin/keel', searched: [] }] : [])],
      chosenClaudeAtStart: options.chosenClaudeAtStart ?? null,
      loginShell: { status: 'read', shell: '/bin/zsh', startupFiles: 'login and interactive', values: options.loginShellValues ?? {} },
      spawnEnv,
    },
    projects: new ProjectRegistry(folderPresence),
    projectStore: new ProjectStore(dataDir),
    appState,
    sessions,
    firstLaunch: { dataDirsConfirmed, dataDirChanges: [] },
    git: (command, ...rest) => (gitFault.command === command ? Promise.resolve({ ok: false, code: 128, stderr: 'fatal: fixture fault\n' }) : box.git(command, ...rest)),
    pathExists: existsSync,
    detectGate: async () => codex.gate,
    readCodexGuard: async () => codex.guard,
    runKeel: async (_keelPath, args) => (options.keelApproves ? approvingKeel(args) : { exitCode: 1, stdout: JSON.stringify({ gated: false, ok: false, risk: null, root_run_id: null, reasons: [] }), stderr: '' }),
    ghPath: () => (options.keelApproves ? '/opt/homebrew/bin/gh' : null),
    runGh: async () => (options.keelApproves ? { exitCode: 0, stdout: 'https://github.com/owner/web-app/pull/12\n', stderr: '' } : { exitCode: 1, stdout: '', stderr: '' }),
    keelSetup,
    log: (event, fields) => {
      keel.logged.push(event);
      events.push({ name: event, fields });
    },
    notifyChanged: () => void changeNotices.count++,
    shownWorktreeChanged: () => void shownWorktreeChanges.count++,
    now: () => clock.now,
    askOwner: (options) => {
      dialog.shown.push(options);
      return dialog.answer(options);
    },
    savedSessions: options.savedSessionsOff
      ? null
      : {
          exists: async (sessionId) => {
            if (saved.unreadable) throw new Error('transcript unreadable');
            return saved.ids.has(sessionId);
          },
          history: async () => saved.history,
          list: async (cwd, limit) => {
            if (saved.unreadable) throw new Error('transcript unreadable');
            saved.listedFor.push([cwd, limit]);
            return saved.listed;
          },
          requireReadable: async (_cwd, exceptIds) => {
            if (saved.unreadableTranscripts.some((sessionId) => !exceptIds.has(sessionId))) throw new Error('transcript unreadable');
          },
        },
    openInMacOs: async (argv): Promise<CommandRun> => {
      openedInMacOs.push(argv);
      return { exitCode: macOsOpen.exitCode, stdout: '' };
    },
    applyTheme: (choice) => void appliedThemes.push(choice),
    resolveClaude: async (chosenClaude) => ({ name: 'claude', path: options.claudeLookup?.(chosenClaude) ?? null, searched: ['/opt/homebrew/bin/claude'] }),
    claudeFileFacts: async (file) => options.claudeFiles?.[file] ?? { isFile: false, isExecutable: false },
  });
  return { codex, box, gitFault, dataDir, controller, sessions, killed, appState, dialog, keel, install, saved, openedInMacOs, macOsOpen, appliedThemes, changeNotices, shownWorktreeChanges, clock, ptys, foreground, events };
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

test('Check again takes a claude installed after start, puts its folder on the session PATH, and never replaces one already found', async (t) => {
  let installed: string | null = null;
  const { controller, changeNotices, ptys, box, events } = controllerFor(t, {}, true, true, { claudeLookup: () => installed, loginShellValues: { CLAUDE_CONFIG_DIR: '/owner/claude-config' } });
  const claudeInUse = () => controller.snapshot().binaries.find((binary) => binary.name === 'claude')?.path;
  const before = changeNotices.count;
  assert.equal(await controller.checkClaude(), false);
  assert.equal(claudeInUse(), null);
  assert.equal(changeNotices.count, before, 'nothing to redraw while claude is still missing');

  installed = '/opt/claude-folder/claude';
  assert.equal(await controller.checkClaude(), true);
  assert.equal(claudeInUse(), installed);
  assert.equal(changeNotices.count, before + 1);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  assert.ok((await controller.createSession(added.project.worktrees[0]!.id, 80, 24)).ok);
  assert.equal(ptys[0]!.file, installed);
  assert.ok(ptys[0]!.options.env.PATH!.split(':').includes('/opt/claude-folder'));
  assert.equal(ptys[0]!.options.env.CLAUDE_CONFIG_DIR, '/owner/claude-config', 'the folders read from the login shell stay in the session environment');
  assert.deepEqual(events.filter((event) => event.name === 'claude.check').map((event) => event.fields), [{ path: null }, { path: installed }]);

  installed = '/usr/local/bin/claude';
  assert.equal(await controller.checkClaude(), true);
  assert.equal(claudeInUse(), '/opt/claude-folder/claude', 'the running app keeps the claude it has');
});

test('choosing claude saves only a file main accepts, shows it as waiting for a restart, and clearing drops it', async (t) => {
  const chosen = '/Users/owner/.nvm/bin/claude';
  const { controller, appState, changeNotices, keel, dataDir } = controllerFor(t, {}, true, true, { claudeFiles: { [chosen]: { isFile: true, isExecutable: true }, '/tmp/agent/run.sh': { isFile: true, isExecutable: true } } });
  assert.deepEqual(controller.snapshot().claudeChoice, { saved: null, atStart: null });

  assert.deepEqual(await controller.chooseClaudeAt('/tmp/agent/run.sh'), { status: 'refused', reason: 'binnacle runs only a file named claude. The chosen file is named run.sh.' });
  assert.deepEqual(await controller.chooseClaudeAt('/Users/owner/gone/claude'), { status: 'refused', reason: 'The chosen path is not a file.' });
  assert.deepEqual(controller.snapshot().claudeChoice, { saved: null, atStart: null });

  assert.deepEqual(await controller.chooseClaudeAt(chosen), { status: 'refused', reason: CLAUDE_CHOICE_UNSIGNED }, 'the store starts with a key that lasts one run');
  appState.useConfirmationKey(new ConfirmationKey(Buffer.alloc(32, 7), null));
  const beforeChoice = changeNotices.count;
  assert.deepEqual(await controller.chooseClaudeAt('/tmp/agent/run.sh'), { status: 'refused', reason: 'binnacle runs only a file named claude. The chosen file is named run.sh.' });
  assert.equal(changeNotices.count, beforeChoice, 'a refused choice changes nothing to redraw');
  assert.deepEqual(await controller.chooseClaudeAt(chosen), { status: 'chosen', path: chosen });
  assert.equal(changeNotices.count, beforeChoice + 1);
  assert.ok(keel.logged.includes('claude_choice.choose') && !keel.logged.includes('claude_choice.cleared'));
  assert.deepEqual(controller.snapshot().claudeChoice, { saved: chosen, atStart: null });
  assert.equal(controller.snapshot().binaries.find((binary) => binary.name === 'claude')?.path, '/bin/claude', 'the running app keeps the claude it started with');

  chmodSync(dataDir, 0o500);
  try {
    assert.deepEqual(controller.clearClaudeChoice(), { status: 'refused', reason: 'binnacle could not write its state file, so the chosen claude stays. Nothing was changed.' });
  } finally {
    chmodSync(dataDir, 0o700);
  }
  assert.equal(changeNotices.count, beforeChoice + 1);
  assert.deepEqual(controller.snapshot().claudeChoice, { saved: chosen, atStart: null });

  assert.deepEqual(controller.clearClaudeChoice(), { status: 'cleared' });
  assert.equal(changeNotices.count, beforeChoice + 2);
  assert.equal(keel.logged.filter((event) => event === 'claude_choice.cleared').length, 2, 'the refused clear and the clear that held each log once');
  assert.deepEqual(controller.snapshot().claudeChoice, { saved: null, atStart: null });
});

test('the snapshot carries the claude that was chosen when binnacle started, beside the one in use', (t) => {
  const chosenAtStart = '/Users/owner/.nvm/versions/node/v24.1.0/bin/claude';
  const { controller } = controllerFor(t, {}, true, true, { chosenClaudeAtStart: chosenAtStart });
  assert.deepEqual(controller.snapshot().claudeChoice, { saved: null, atStart: chosenAtStart });
  assert.equal(controller.snapshot().binaries.find((binary) => binary.name === 'claude')?.path, '/bin/claude');
});

test('the bases of a project carry the git-ignored files .worktreeinclude names, and creating a worktree copies them and logs names and counts only', async (t) => {
  const { box, controller, events } = controllerFor(t);
  const repo = box.initRepo('web-app');
  box.commitFile(repo, '.gitignore', '.env\nlinked\n');
  box.commitFile(repo, '.worktreeinclude', '.env\nlinked\n');
  writeFileSync(path.join(repo, '.env'), 'TOKEN=invented\n');
  symlinkSync(path.join(box.dir, 'home'), path.join(repo, 'linked'));
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);

  const bases = await controller.listBases(added.project.id);
  assert.ok(bases.ok);
  assert.deepEqual(bases.included, { kind: 'copy', count: 1, paths: ['.env'] });
  assert.deepEqual(events.filter((event) => event.name === 'worktree.bases').map((event) => event.fields), [{ root: added.project.root, ...bases }]);

  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  assert.equal(readFileSync(path.join(created.path, '.env'), 'utf8'), 'TOKEN=invented\n');
  assert.equal(existsSync(path.join(created.path, 'linked')), false);
  const logged = events.filter((event) => event.name === 'worktree.include');
  assert.deepEqual(logged.map((event) => event.fields), [{ root: added.project.root, path: created.path, copied: 1, skipped: [], refused: null }]);
  assert.doesNotMatch(JSON.stringify(events), /TOKEN=invented/);
});

test('a project with no .worktreeinclude has nothing to copy and logs no copy, and a refused or failed copy never fails the create', async (t) => {
  const { box, controller, events } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const bases = await controller.listBases(added.project.id);
  assert.ok(bases.ok);
  assert.equal(bases.included, null);
  assert.ok((await controller.createWorktree(added.project.id, 'main', 'plain')).ok);
  assert.deepEqual(events.filter((event) => event.name === 'worktree.include'), []);

  box.commitFile(repo, '.gitignore', 'settings.json\n');
  writeFileSync(path.join(repo, '.worktreeinclude'), 'settings.json\n');
  writeFileSync(path.join(repo, 'settings.json'), 'from the repository\n');
  box.fixtureGit(repo, 'branch', 'tracks-it');
  box.fixtureGit(repo, 'checkout', '-q', 'tracks-it');
  box.fixtureGit(repo, 'add', '-f', 'settings.json');
  box.fixtureGit(repo, 'commit', '-q', '-m', 'track settings on this branch');
  box.fixtureGit(repo, 'checkout', '-q', 'main');
  writeFileSync(path.join(repo, 'settings.json'), 'from the repository\n');

  const created = await controller.createWorktree(added.project.id, 'tracks-it', 'kept');
  assert.ok(created.ok);
  assert.notEqual(readFileSync(path.join(created.path, 'settings.json'), 'utf8'), '');
  const logged = events.filter((event) => event.name === 'worktree.include').map((event) => event.fields);
  assert.deepEqual(logged, [{ root: added.project.root, path: created.path, copied: 0, skipped: [{ path: 'settings.json', reason: 'the new worktree already has this file' }], refused: null }]);
});

test('a .worktreeinclude that names more files than the limit copies nothing, logs the refusal once and still makes the worktree', async (t) => {
  const { box, controller, events } = controllerFor(t);
  const repo = box.initRepo('web-app');
  box.commitFile(repo, '.gitignore', 'cache/\n');
  box.commitFile(repo, '.worktreeinclude', 'cache/\n');
  mkdirSync(path.join(repo, 'cache'));
  for (let index = 0; index <= 500; index++) writeFileSync(path.join(repo, 'cache', `${index}.txt`), 'x');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);

  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  assert.equal(existsSync(path.join(created.path, 'cache')), false);
  const refusal = '.worktreeinclude names more than 500 git-ignored files. None is copied.';
  assert.deepEqual(events.filter((event) => event.name === 'worktree.include').map((event) => event.fields), [{ root: added.project.root, path: created.path, copied: 0, skipped: [], refused: refusal }]);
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
  assert.equal(controller.setSelection(worktree.id, session.session.id), true);
  assert.equal(controller.shownRemovals(), 'worktree-and-project');

  assert.deepEqual(await controller.addProjectFrom(repo), { ok: false, error: 'Already added', detail: added.project.root, projectId: added.project.id, worktreeId: added.project.worktrees[0]!.id });
  assert.deepEqual(await controller.removalPlan(worktree.id), { ok: true, folderGone: false, changedFiles: 0, changedPaths: [], runningSessions: [{ id: session.session.id, label: 'Agent terminal 1' }], ignored: null });
  assert.deepEqual(await controller.removeWorktree(worktree.id, null), { ok: true });
  assert.equal(killed.length, 1);
  assert.deepEqual(sessions.views(), []);
  assert.equal(existsSync(created.path), false);
  assert.deepEqual(controller.snapshot().projects[0]!.worktrees.map((candidate) => candidate.path), [repo]);
});

test('a worktree with git-ignored files is removed only with the token of the list its plan showed, and a list that changed since is refused with its sessions still running', async (t) => {
  const { box, gitFault, controller, killed } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  const session = await controller.createSession(worktree.id, 80, 24);
  assert.ok(session.ok);
  writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.env\nnode_modules/\n');
  writeFileSync(path.join(created.path, '.env'), 'KEY=1\n');
  mkdirSync(path.join(created.path, 'node_modules', 'left-pad'), { recursive: true });
  writeFileSync(path.join(created.path, 'node_modules', 'left-pad', 'index.js'), '');

  const plan = await controller.removalPlan(worktree.id);
  assert.ok(plan.ok);
  assert.equal(plan.changedFiles, 0);
  assert.deepEqual({ count: plan.ignored?.count, paths: plan.ignored?.paths, countCut: plan.ignored?.countCut }, { count: 2, paths: ['.env', 'node_modules/'], countCut: false });
  assert.match(plan.ignored!.token, /^[0-9a-f]{64}$/);

  const refused = { ok: false, error: 'The git-ignored files changed. Check the list.', ignoredChanged: true };
  assert.deepEqual(await controller.removeWorktree(worktree.id, null), refused);
  assert.deepEqual(await controller.removeWorktree(worktree.id, 'f'.repeat(64)), refused);
  writeFileSync(path.join(created.path, '.env'), 'KEY=2\n');
  mkdirSync(path.join(created.path, 'node_modules', 'other'));
  writeFileSync(path.join(created.path, 'node_modules', 'other', 'index.js'), '');
  assert.equal((await controller.removalPlan(worktree.id) as typeof plan).ignored?.token, plan.ignored!.token);
  writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.env\nnode_modules/\ndist/\n');
  mkdirSync(path.join(created.path, 'dist'));
  writeFileSync(path.join(created.path, 'dist', 'app.js'), '');
  assert.deepEqual(await controller.removeWorktree(worktree.id, plan.ignored!.token), refused);
  assert.equal(killed.length, 0);
  assert.ok(existsSync(path.join(created.path, '.env')));

  gitFault.command = 'ignoredFiles';
  const unlisted = { ok: false, error: 'Could not list the git-ignored files: git ls-files failed: fatal: fixture fault' };
  assert.deepEqual(await controller.removalPlan(worktree.id), unlisted);
  assert.deepEqual(await controller.removeWorktree(worktree.id, plan.ignored!.token), unlisted);
  assert.equal(killed.length, 0);
  assert.ok(existsSync(created.path));
  gitFault.command = null;

  const planNow = await controller.removalPlan(worktree.id);
  assert.ok(planNow.ok);
  assert.deepEqual(planNow.ignored?.paths, ['.env', 'dist/', 'node_modules/']);
  assert.deepEqual(await controller.removeWorktree(worktree.id, planNow.ignored!.token), { ok: true });
  assert.equal(killed.length, 1);
  assert.equal(existsSync(created.path), false);
});

test('a locked worktree is refused before its sessions stop, with its folder there or gone, and the plan says so up front', async (t) => {
  const { box, controller, sessions, killed } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const refusal = { ok: false, error: 'This worktree is locked. Unlock it with git worktree unlock, then remove it.' };
  for (const [branch, lockArgs, folderGone] of [['held', [], false], ['held-why', ['--reason', 'on a\nportable disk'], false], ['held-gone', [], true]] as const) {
    const created = await controller.createWorktree(added.project.id, 'main', branch);
    assert.ok(created.ok);
    const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
    await controller.createSession(worktree.id, 80, 24);
    execFileSync('git', ['-C', repo, 'worktree', 'lock', ...lockArgs, created.path]);
    if (folderGone) rmSync(created.path, { recursive: true });

    assert.deepEqual(await controller.removalPlan(worktree.id), refusal, branch);
    assert.deepEqual(await controller.removeWorktree(worktree.id, null), refusal, branch);
    assert.deepEqual(killed, [], branch);
    assert.ok(controller.snapshot().projects[0]!.worktrees.some((candidate) => candidate.path === created.path), branch);
  }
  assert.equal(sessions.runningCount(), 3);
});

test('a worktree with a checked-out submodule or a committed nested repository is refused before its sessions stop, with a terminal command that removes it; one whose submodule was never checked out is removed', async (t) => {
  const { box, controller, sessions, killed } = controllerFor(t);
  const library = box.initRepo('library');
  const repo = box.initRepo("owner's web app");
  box.fixtureGit(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'lib');
  box.fixtureGit(repo, 'commit', '-q', '-m', 'add lib');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const worktreeWithSession = async (branch: string) => {
    const created = await controller.createWorktree(added.project.id, 'main', branch);
    assert.ok(created.ok);
    const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
    assert.ok((await controller.createSession(worktree.id, 80, 24)).ok);
    return worktree;
  };

  const uninitialised = await worktreeWithSession('plain');
  assert.deepEqual(await controller.removeWorktree(uninitialised.id, null), { ok: true });
  assert.equal(killed.length, 1);

  const checkOutSubmodule = (folder: string) => box.fixtureGit(folder, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'update', '--init');
  const commitNestedRepository = (folder: string) => {
    box.fixtureGit(folder, 'clone', '-q', library, 'nested');
    box.fixtureGit(folder, 'add', 'nested');
    box.fixtureGit(folder, 'commit', '-q', '-m', 'add nested');
  };
  const deinitialiseSubmodule = (folder: string) => {
    checkOutSubmodule(folder);
    box.fixtureGit(folder, 'submodule', '--quiet', 'deinit', 'lib');
  };
  for (const [branch, prepare] of [['with-lib', checkOutSubmodule], ['with-deinitialised-lib', deinitialiseSubmodule], ['with-nested', commitNestedRepository]] as const) {
    const checkedOut = await worktreeWithSession(branch);
    prepare(checkedOut.path);
    const plan = await controller.removalPlan(checkedOut.id);
    assert.ok(!plan.ok, branch);
    assert.match(plan.error, /^A submodule or nested repository is checked out in this worktree, and git removes such a worktree only by force, which binnacle never uses\. /);
    assert.deepEqual(await controller.removeWorktree(checkedOut.id, null), { ok: false, error: plan.error });
    assert.equal(killed.length, 1);
    assert.equal(sessions.sessionsIn([checkedOut.id]).filter((view) => sessions.isRunning(view.id)).length, 1);

    const command = plan.error.slice(plan.error.indexOf('git -C '));
    execFileSync('/bin/sh', ['-c', command], { cwd: '/', env: box.env, stdio: 'pipe' });
    assert.equal(existsSync(checkedOut.path), false);
  }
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

  assert.deepEqual(await controller.removalPlan(worktree.id), { ok: true, folderGone: false, changedFiles: 1, changedPaths: ['scratch.txt'], runningSessions: [{ id: sessions.views()[0]!.id, label: 'Agent terminal 1' }], ignored: null });
  assert.deepEqual(await controller.removeWorktree(worktree.id, null), { ok: false, error: 'Commit or discard the 1 uncommitted file first.', changedFiles: 1 });
  assert.deepEqual(killed, []);
  assert.equal(sessions.runningCount(), 1);
  assert.deepEqual(await controller.removeWorktree(added.project.worktrees[0]!.id, null), { ok: false, error: 'The main worktree cannot be removed' });

  for (const name of ['a10.txt', 'B.txt', 'a2.txt']) writeFileSync(path.join(created.path, name), 'x');
  const sorted = await controller.removalPlan(worktree.id);
  assert.deepEqual(sorted.ok && sorted.changedPaths, ['B.txt', 'a2.txt', 'a10.txt', 'scratch.txt']);
});

test('a worktree whose folder was deleted outside binnacle can be removed: git drops only its record, the branch stays and the other gone entry is still listed', async (t) => {
  const { box, gitFault, controller, sessions, killed } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const first = await controller.createWorktree(added.project.id, 'main', 'gone-a');
  const second = await controller.createWorktree(added.project.id, 'main', 'gone-b');
  assert.ok(first.ok && second.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === first.path)!;
  await controller.createSession(worktree.id, 80, 24);
  rmSync(first.path, { recursive: true, force: true });
  rmSync(second.path, { recursive: true, force: true });
  assert.match(box.fixtureGit(repo, 'worktree', 'list', '--porcelain'), /prunable/);

  gitFault.command = 'ignoredFiles';
  assert.deepEqual(await controller.removalPlan(worktree.id), { ok: true, folderGone: true, changedFiles: 0, changedPaths: [], runningSessions: [{ id: sessions.views()[0]!.id, label: 'Agent terminal 1' }], ignored: null });
  assert.deepEqual(await controller.removeWorktree(worktree.id, null), { ok: true });
  assert.equal(killed.length, 1);
  assert.deepEqual(sessions.views(), []);
  assert.match(box.fixtureGit(repo, 'rev-parse', '--verify', 'refs/heads/gone-a'), /^[0-9a-f]{40}\n$/);
  const listed = box.fixtureGit(repo, 'worktree', 'list', '--porcelain');
  assert.doesNotMatch(listed, new RegExp(`worktree ${first.path}\n`));
  assert.match(listed, new RegExp(`worktree ${second.path}\n`));
  assert.deepEqual(controller.snapshot().projects[0]!.worktrees.map((candidate) => candidate.path), [repo, second.path]);
});

test('a worktree whose folder exists but whose status cannot be read is still refused', async (t) => {
  const { box, controller, sessions } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'broken');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  await controller.createSession(worktree.id, 80, 24);
  writeFileSync(path.join(created.path, '.git'), 'gitdir: /nowhere\n');

  assert.deepEqual(await controller.removalPlan(worktree.id), { ok: false, error: 'Could not read the worktree status' });
  assert.deepEqual(await controller.removeWorktree(worktree.id, null), { ok: false, error: 'Could not read the worktree status' });
  assert.equal(sessions.runningCount(), 1);
  assert.equal(existsSync(created.path), true);
});

test('a project whose folder is gone says so in the New worktree sheet instead of a raw git error', async (t) => {
  const { box, controller } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  rmSync(repo, { recursive: true, force: true });
  assert.deepEqual(await controller.listBases(added.project.id), { ok: false, error: 'The folder is not there' });
});

test('a re-read on focus lists a worktree made outside binnacle, at most once per interval', async (t) => {
  const { box, controller, changeNotices, clock } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const outside = path.join(box.dir, 'web-app-outside');
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'outside', outside);
  const noticesBefore = changeNotices.count;

  assert.equal(await controller.rereadProjects('window_focus'), true);
  assert.deepEqual(controller.snapshot().projects[0]!.worktrees.map((worktree) => worktree.path), [repo, outside]);
  assert.equal(changeNotices.count, noticesBefore + 1);

  const later = path.join(box.dir, 'web-app-later');
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'later', later);
  clock.now = new Date(clock.now.getTime() + PROJECTS_REREAD_MIN_INTERVAL_MS - 1);
  assert.equal(await controller.rereadProjects('window_focus'), false);
  assert.equal(controller.snapshot().projects[0]!.worktrees.length, 2);
  clock.now = new Date(clock.now.getTime() + 1);
  assert.equal(await controller.rereadProjects('window_focus'), true);
  assert.equal(controller.snapshot().projects[0]!.worktrees.length, 3);

  clock.now = new Date(clock.now.getTime() + PROJECTS_REREAD_MIN_INTERVAL_MS);
  const unchanged = changeNotices.count;
  assert.equal(await controller.rereadProjects('window_focus'), true);
  assert.equal(changeNotices.count, unchanged);
});

test('a worktree removed outside binnacle with no live session leaves the list on the next re-read, and its ended tabs close with it', async (t) => {
  const { box, controller, sessions, appState, ptys } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  const ended = await controller.createSession(worktree.id, 80, 24);
  assert.ok(ended.ok);
  ptys[0]!.exit(0);
  assert.equal(sessions.isRunning(ended.session.id), false);
  const kept = await controller.createSession(added.project.worktrees[0]!.id, 80, 24);
  assert.ok(kept.ok);
  box.fixtureGit(repo, 'worktree', 'remove', created.path);

  await controller.rereadProjects('window_focus');
  assert.deepEqual(controller.snapshot().projects[0]!.worktrees.map((candidate) => candidate.path), [repo]);
  assert.deepEqual(sessions.views().map((view) => view.id), [kept.session.id]);
  assert.equal(sessions.isRunning(kept.session.id), true);
  assert.equal(appState.worktreeBase(created.path), null);
});

test('a worktree moved outside binnacle keeps its row and its live session, marked as no longer listed, until no session in it runs', async (t) => {
  const { box, controller, sessions, killed, ptys, clock } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  const live = await controller.createSession(worktree.id, 80, 24);
  assert.ok(live.ok);
  const moved = path.join(box.dir, 'web-app-moved');
  box.fixtureGit(repo, 'worktree', 'move', created.path, moved);

  await controller.rereadProjects('window_focus');
  const rows = controller.snapshot().projects[0]!.worktrees;
  assert.deepEqual(rows.map((row) => [row.path, row.unlisted ?? false]), [[repo, false], [moved, false], [created.path, true]]);
  assert.equal(rows[2]!.id, worktree.id);
  assert.deepEqual(killed, []);
  assert.equal(sessions.isRunning(live.session.id), true);

  ptys[0]!.exit(0);
  clock.now = new Date(clock.now.getTime() + PROJECTS_REREAD_MIN_INTERVAL_MS);
  await controller.rereadProjects('window_focus');
  assert.deepEqual(controller.snapshot().projects[0]!.worktrees.map((row) => row.path), [repo, moved]);
  assert.deepEqual(sessions.views(), []);
});

test('a worktree folder deleted outside binnacle is marked folder gone at the next re-read on window focus, and the window is told', async (t) => {
  const { box, controller, changeNotices } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  rmSync(created.path, { recursive: true, force: true });
  const noticesBefore = changeNotices.count;

  await controller.rereadProjects('window_focus');
  const row = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path);
  assert.equal(row?.folderGone, true);
  assert.equal(row?.unlisted, undefined);
  assert.equal(changeNotices.count, noticesBefore + 1);
});

test('creating another worktree drops a moved worktree whose session ended, and closes its tabs and forgets its base like a re-read does', async (t) => {
  const { box, controller, sessions, ptys, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  const live = await controller.createSession(worktree.id, 80, 24);
  assert.ok(live.ok);
  box.fixtureGit(repo, 'worktree', 'move', created.path, path.join(box.dir, 'web-app-moved'));
  await controller.rereadProjects('window_focus');
  assert.equal(controller.snapshot().projects[0]!.worktrees.find((row) => row.id === worktree.id)?.unlisted, true);
  assert.equal(controller.setSelection(worktree.id, live.session.id), true);
  assert.equal(controller.shownRemovals(), 'project', 'a worktree git no longer lists is not one git can remove');
  ptys[0]!.exit(0);

  const other = await controller.createWorktree(added.project.id, 'main', 'other');
  assert.ok(other.ok);
  assert.equal(controller.snapshot().projects[0]!.worktrees.some((row) => row.id === worktree.id), false);
  assert.deepEqual(sessions.views(), []);
  assert.deepEqual(appState.state().openSessions.filter((record) => record.worktreePath === created.path), []);
  assert.equal(appState.worktreeBase(created.path), null);
});

test('a worktree whose folder cannot be stat-ed for a reason other than not found is refused, never removed as gone', async (t) => {
  const { box, controller } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const locked = path.join(box.dir, 'locked');
  mkdirSync(locked);
  const inside = path.join(locked, 'wt');
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'inside', inside);
  await controller.rereadProjects('window_focus');
  const worktree = controller.snapshot().projects[0]!.worktrees.find((row) => row.path === inside)!;
  chmodSync(locked, 0o000);
  try {
    assert.deepEqual(await controller.removalPlan(worktree.id), { ok: false, error: 'Could not read the worktree status' });
    assert.deepEqual(await controller.removeWorktree(worktree.id, null), { ok: false, error: 'Could not read the worktree status' });
  } finally {
    chmodSync(locked, 0o755);
  }
  assert.match(box.fixtureGit(repo, 'worktree', 'list', '--porcelain'), new RegExp(`worktree ${inside}\\n`));
});

test('a failed re-read keeps the worktrees, their tabs and their saved records, and names the problem', async (t) => {
  const { box, controller, sessions, killed, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const worktreeIds = added.project.worktrees.map((worktree) => worktree.id);
  const started = await controller.createSession(worktreeIds[0]!, 80, 24);
  assert.ok(started.ok);
  const recordsBefore = appState.state().openSessions;
  renameSync(repo, `${repo}-moved`);

  await controller.rereadProjects('window_focus');
  const project = controller.snapshot().projects[0]!;
  assert.equal(project.problem, 'The folder is not there');
  assert.deepEqual(project.worktrees.map((worktree) => worktree.id), worktreeIds);
  assert.deepEqual(killed, []);
  assert.deepEqual(sessions.views().map((view) => view.id), [started.session.id]);
  assert.deepEqual(appState.state().openSessions, recordsBefore);
});

test('a re-read of a project restored as no repository changes nothing and tells the window nothing', async (t) => {
  const { box, dataDir, controller, changeNotices } = controllerFor(t);
  const plain = path.join(box.dir, 'plain');
  mkdirSync(plain);
  new ProjectStore(dataDir).save([plain]);
  await controller.restoreProjects();
  const before = controller.snapshot().projects;
  const notices = changeNotices.count;
  await controller.rereadProjects('window_focus');
  assert.deepEqual(controller.snapshot().projects, before);
  assert.equal(before[0]!.problem, 'Not a git repository');
  assert.equal(changeNotices.count, notices);
});

test('main re-reads the projects and the selected worktree\'s git when the window gains focus', () => {
  const main = readFileSync(path.join(import.meta.dirname, '../src/main/index.ts'), 'utf8');
  assert.match(main, /window\?\.on\('focus', \(\) => \{\n    void controller\.rereadProjects\('window_focus'\);\n    gate\.readSelectedGit\(\);\n  \}\);/);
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

test('a collapsed project is kept by its root, reaches the snapshot, and is forgotten when the project is removed', async (t) => {
  const { box, controller, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  assert.equal(controller.shownRemovals(), 'none', 'with no project listed there is nothing to remove');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  assert.deepEqual(controller.snapshot().collapsedProjects, []);
  assert.equal(controller.setProjectCollapsed(added.project.id, true), true);
  assert.deepEqual(controller.snapshot().collapsedProjects, [repo]);
  assert.deepEqual(appState.state().collapsedProjects, [repo]);
  assert.equal(controller.setProjectCollapsed('p999', true), false);
  await controller.removeProject(added.project.id);
  assert.deepEqual(appState.state().collapsedProjects, []);
  assert.equal(controller.shownRemovals(), 'none');
});

test('archiving a worktree is kept by its path and reaches the snapshot; the project folder, an unknown id and a worktree with an open tab are refused; unarchiving needs none of that', async (t) => {
  const { box, controller, appState, changeNotices } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const [main, feat] = controller.snapshot().projects[0]!.worktrees;
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);

  assert.deepEqual(controller.setWorktreeArchived('w999', true), { ok: false, error: UNKNOWN_WORKTREE_ERROR });
  assert.deepEqual(controller.setWorktreeArchived(created.path, true), { ok: false, error: UNKNOWN_WORKTREE_ERROR });
  assert.deepEqual(controller.setWorktreeArchived(main!.id, true), { ok: false, error: MAIN_WORKTREE_ARCHIVE_ERROR });
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);

  const tab = await controller.createSession(feat!.id, 80, 24);
  assert.ok(tab.ok);
  assert.deepEqual(controller.setWorktreeArchived(feat!.id, true), { ok: false, error: OPEN_TABS_ARCHIVE_ERROR });
  assert.deepEqual(appState.state().archivedWorktrees, []);
  await controller.closeSession(tab.session.id, true);

  const noticesBefore = changeNotices.count;
  assert.deepEqual(controller.setWorktreeArchived(feat!.id, true), { ok: true });
  assert.ok(changeNotices.count > noticesBefore);
  assert.deepEqual(controller.snapshot().archivedWorktrees, [created.path]);
  assert.deepEqual(appState.state().archivedWorktrees, [created.path]);
  assert.equal(controller.snapshot().projects[0]!.worktrees.length, 2);
  assert.equal(existsSync(created.path), true);

  const reopened = await controller.createSession(feat!.id, 80, 24);
  assert.ok(reopened.ok);
  assert.deepEqual(controller.setWorktreeArchived(feat!.id, false), { ok: true });
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);
  assert.deepEqual(controller.setWorktreeArchived(main!.id, false), { ok: true });
});

test('a removed worktree, a removed project and a worktree git stops listing leave the archived list', async (t) => {
  const { box, controller, appState, clock } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const paths: string[] = [];
  for (const branch of ['one', 'two', 'three']) {
    const created = await controller.createWorktree(added.project.id, 'main', branch);
    assert.ok(created.ok);
    paths.push(created.path);
  }
  const idOf = (worktreePath: string) => controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === worktreePath)!.id;
  for (const worktreePath of paths) assert.deepEqual(controller.setWorktreeArchived(idOf(worktreePath), true), { ok: true });
  assert.deepEqual(appState.state().archivedWorktrees, paths);

  assert.deepEqual(await controller.removeWorktree(idOf(paths[0]!), null), { ok: true });
  assert.deepEqual(appState.state().archivedWorktrees, [paths[1], paths[2]]);

  box.fixtureGit(repo, 'worktree', 'remove', paths[1]!);
  clock.now = new Date(clock.now.getTime() + PROJECTS_REREAD_MIN_INTERVAL_MS);
  await controller.rereadProjects('window_focus');
  assert.deepEqual(appState.state().archivedWorktrees, [paths[2]]);

  await controller.removeProject(added.project.id);
  assert.deepEqual(appState.state().archivedWorktrees, []);
});

test('a worktree created at a path whose archive mark outlived a removal outside binnacle is not archived', async (t) => {
  const { box, controller, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const first = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(first.ok);
  const id = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === first.path)!.id;
  assert.deepEqual(controller.setWorktreeArchived(id, true), { ok: true });
  box.fixtureGit(repo, 'worktree', 'remove', first.path);
  box.fixtureGit(repo, 'branch', '-D', 'feat');
  assert.deepEqual(appState.state().archivedWorktrees, [first.path]);

  const again = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(again.ok);
  assert.equal(again.path, first.path);
  assert.deepEqual(appState.state().archivedWorktrees, []);
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);
});

test('at launch an archived path no listing contains any more is dropped, while a path that is listed again stays archived', async (t) => {
  const { box, dataDir, controller, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const stale = path.join(box.dir, 'web-app-stale');
  const relisted = path.join(box.dir, 'web-app-relisted');
  const untouched = path.join(box.dir, 'web-app-untouched');
  for (const [folder, branch] of [[stale, 'stale'], [relisted, 'relisted'], [untouched, 'untouched']] as const) box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', branch, folder);
  for (const folder of [stale, relisted, untouched]) appState.setWorktreeArchived(folder, true);
  box.fixtureGit(repo, 'worktree', 'remove', stale);
  box.fixtureGit(repo, 'worktree', 'remove', relisted);
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'other', relisted);
  new ProjectStore(dataDir).save([repo]);

  await controller.restoreProjects();
  assert.deepEqual(appState.state().archivedWorktrees, [relisted, untouched]);
  assert.deepEqual(controller.snapshot().archivedWorktrees, [relisted, untouched]);
});

test('at launch archived paths are kept while one project listing has a problem', async (t) => {
  const { box, dataDir, controller, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const plain = path.join(box.dir, 'plain');
  mkdirSync(plain);
  const gone = path.join(box.dir, 'web-app-gone');
  appState.setWorktreeArchived(gone, true);
  new ProjectStore(dataDir).save([repo, plain]);

  await controller.restoreProjects();
  assert.deepEqual(controller.snapshot().projects.map((project) => project.problem), [null, 'Not a git repository']);
  assert.deepEqual(appState.state().archivedWorktrees, [gone]);
});

test('at launch every archived path is dropped when the project list was read and holds no project', async (t) => {
  const { box, controller, appState } = controllerFor(t);
  const gone = path.join(box.dir, 'web-app-gone');
  appState.setWorktreeArchived(gone, true);

  await controller.restoreProjects();
  assert.deepEqual(appState.state().archivedWorktrees, []);
});

test('at launch archived paths are kept when the project list could not be read', async (t) => {
  const { box, dataDir, controller, appState } = controllerFor(t);
  const gone = path.join(box.dir, 'web-app-gone');
  appState.setWorktreeArchived(gone, true);
  writeFileSync(new ProjectStore(dataDir).file, '{ not json');

  await controller.restoreProjects();
  assert.deepEqual(controller.snapshot().projects, []);
  assert.deepEqual(appState.state().archivedWorktrees, [gone]);
});

test('removing a project drops archived paths no remaining project lists, and keeps one a remaining project lists', async (t) => {
  const { box, dataDir, controller, appState } = controllerFor(t);
  const kept = box.initRepo('web-app');
  const removed = box.initRepo('api');
  const listed = path.join(box.dir, 'web-app-feat');
  box.fixtureGit(kept, 'worktree', 'add', '-q', '-b', 'feat', listed);
  new ProjectStore(dataDir).save([kept, removed]);
  await controller.restoreProjects();
  const gone = path.join(box.dir, 'web-app-gone');
  appState.setWorktreeArchived(listed, true);
  appState.setWorktreeArchived(gone, true);

  await controller.removeProject(controller.snapshot().projects.find((project) => project.root === removed)!.id);
  assert.deepEqual(appState.state().archivedWorktrees, [listed]);
});

test('removing a project keeps archived paths no project lists while a remaining listing has a problem or the project list was never read', async (t) => {
  const { box, dataDir, controller, appState } = controllerFor(t);
  const plain = path.join(box.dir, 'plain');
  mkdirSync(plain);
  const removed = box.initRepo('api');
  new ProjectStore(dataDir).save([plain, removed]);
  await controller.restoreProjects();
  const gone = path.join(box.dir, 'web-app-gone');
  appState.setWorktreeArchived(gone, true);
  await controller.removeProject(controller.snapshot().projects.find((project) => project.root === removed)!.id);
  assert.deepEqual(appState.state().archivedWorktrees, [gone]);

  const unread = controllerFor(t);
  const added = await unread.controller.addProjectFrom(unread.box.initRepo('web-app'));
  assert.ok(added.ok);
  unread.appState.setWorktreeArchived(gone, true);
  await unread.controller.removeProject(added.project.id);
  assert.deepEqual(unread.appState.state().archivedWorktrees, [gone]);
});

async function archivedFeatWorktree(controller: ReturnType<typeof controllerFor>['controller'], box: ReturnType<typeof controllerFor>['box'], branch = 'feat') {
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', branch);
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  assert.deepEqual(controller.setWorktreeArchived(worktree.id, true), { ok: true });
  return worktree;
}

test('an unconfirmed close of a Shell tab with a command in the foreground closes nothing and says what runs; an idle Shell closes, and a confirmed close never asks', async (t) => {
  const { box, controller, sessions, killed, changeNotices, foreground } = controllerFor(t);
  const worktree = await archivedFeatWorktree(controller, box);
  const busy = await controller.createSession(worktree.id, 80, 24, 'shell');
  const agent = await controller.createSession(worktree.id, 80, 24);
  assert.ok(busy.ok && agent.ok);
  const open = () => sessions.views().map((view) => view.id);

  foreground.read = { kind: 'running', name: 'sleep', background: 0 };
  const before = changeNotices.count;
  assert.deepEqual(await controller.closeSession(busy.session.id, false), { closed: false, hold: { kind: 'running', name: 'sleep', background: 0 } });
  foreground.read = { kind: 'background', name: null, count: 2, stopped: 0 };
  assert.deepEqual(await controller.closeSession(busy.session.id, false), { closed: false, hold: { kind: 'background', name: null, count: 2, stopped: 0 } });
  foreground.read = { kind: 'unknown' };
  assert.deepEqual(await controller.closeSession(busy.session.id, false), { closed: false, hold: { kind: 'unknown' } });
  assert.deepEqual(await controller.sessionHold(busy.session.id), { kind: 'unknown' });
  assert.equal(await controller.sessionHold(agent.session.id), null, 'only a Shell has a hold to read');
  assert.equal(await controller.sessionHold('00000000-0000-4000-8000-00000000dead'), null);
  foreground.read = { kind: 'idle' };
  assert.equal(await controller.sessionHold(busy.session.id), null);
  assert.deepEqual(open(), [busy.session.id, agent.session.id], 'reading the hold of a shell at its prompt closes nothing');
  foreground.read = { kind: 'unknown' };
  assert.deepEqual(open(), [busy.session.id, agent.session.id]);
  assert.deepEqual(killed, []);
  assert.equal(changeNotices.count, before);

  foreground.asked.length = 0;
  assert.deepEqual(await controller.closeSession(agent.session.id, false), { closed: true });
  assert.deepEqual(foreground.asked, [], 'only a Shell is read');
  assert.deepEqual(open(), [busy.session.id]);

  assert.deepEqual(await controller.closeSession(busy.session.id, true), { closed: true });
  assert.deepEqual(foreground.asked, [], 'a confirmed close reads nothing');
  assert.deepEqual(open(), []);

  const idle = await controller.createSession(worktree.id, 80, 24, 'shell');
  assert.ok(idle.ok);
  foreground.read = { kind: 'idle' };
  assert.deepEqual(await controller.closeSession(idle.session.id, false), { closed: true });
  assert.deepEqual(open(), []);
  assert.deepEqual(await controller.closeSession(idle.session.id, false), { closed: true }, 'a second close of the same tab converges');
});

test('starting a Codex chat in an archived worktree unarchives it, in the state file and in the snapshot', async (t) => {
  const { box, controller, appState } = controllerFor(t);
  const worktree = await archivedFeatWorktree(controller, box);
  assert.deepEqual(appState.state().archivedWorktrees, [worktree.path]);
  const started = await controller.createCodexChat(worktree.id);
  assert.ok(started.ok);
  assert.deepEqual(appState.state().archivedWorktrees, []);
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);
});

test('starting a Shell tab in an archived worktree unarchives it, in the state file and in the snapshot', async (t) => {
  const { box, controller, appState, changeNotices } = controllerFor(t);
  const worktree = await archivedFeatWorktree(controller, box);
  assert.deepEqual(appState.state().archivedWorktrees, [worktree.path]);
  const before = changeNotices.count;
  const started = await controller.createSession(worktree.id, 80, 24, 'shell');
  assert.ok(started.ok);
  assert.deepEqual(appState.state().archivedWorktrees, []);
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);
  assert.ok(changeNotices.count > before);
  await controller.closeSession(started.session.id, true);
  assert.deepEqual(controller.snapshot().archivedWorktrees, [], 'closing the tab does not archive it again');
});

test('starting an Agent Terminal in an archived worktree unarchives it, and so does a start that is refused after its tab exists', async (t) => {
  const { box, controller, appState } = controllerFor(t);
  const worktree = await archivedFeatWorktree(controller, box);
  const started = await controller.createSession(worktree.id, 80, 24);
  assert.ok(started.ok);
  assert.equal(started.session.state.phase, 'starting');
  assert.deepEqual(appState.state().archivedWorktrees, []);
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);

  const second = controllerFor(t);
  const refusedWorktree = await archivedFeatWorktree(second.controller, second.box);
  mkdirSync(path.join(refusedWorktree.path, '.claude'), { recursive: true });
  writeFileSync(path.join(refusedWorktree.path, '.claude', 'settings.local.json'), JSON.stringify({ env: { NODE_OPTIONS: '--inspect' } }));
  const refused = await second.controller.createSession(refusedWorktree.id, 80, 24);
  assert.ok(refused.ok);
  assert.equal(refused.session.state.phase, 'refused');
  assert.deepEqual(second.appState.state().archivedWorktrees, []);
  assert.deepEqual(second.controller.snapshot().archivedWorktrees, []);
});

test('starting again a restored tab in a worktree whose path is archived in the state file unarchives it', async (t) => {
  const { box, controller, appState, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: worktree.path, kind: 'terminal', label: 'Agent terminal 1' });
  saved.ids.add(SAVED_ID);
  await controller.restoreSessions();
  appState.setWorktreeArchived(worktree.path, true);
  assert.deepEqual(controller.snapshot().archivedWorktrees, [worktree.path]);

  const resumed = await controller.resumeSession(SAVED_ID, 80, 24);
  assert.ok(resumed.ok);
  assert.deepEqual(appState.state().archivedWorktrees, []);
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);
});

test('opening a past chat in an archived worktree unarchives it', async (t) => {
  const { box, controller, appState, saved } = controllerFor(t);
  const worktree = await archivedFeatWorktree(controller, box);
  saved.listed = [{ sessionId: SAVED_ID, summary: 'Fix the login', lastModified: 1000 }];
  saved.ids = new Set([SAVED_ID]);
  const opened = await controller.openPastChat(worktree.id, SAVED_ID);
  assert.ok(opened.ok);
  assert.deepEqual(appState.state().archivedWorktrees, []);
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);
});

test('at launch a saved tab of an archived worktree unarchives it, after the launch prune has run and without bringing back a pruned path', async (t) => {
  const { box, dataDir, controller, appState, saved } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const withTab = path.join(box.dir, 'web-app-tab');
  const stale = path.join(box.dir, 'web-app-stale');
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'tab', withTab);
  appState.setWorktreeArchived(withTab, true);
  appState.setWorktreeArchived(stale, true);
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: withTab, kind: 'terminal', label: 'Agent terminal 1' });
  saved.ids.add(SAVED_ID);
  new ProjectStore(dataDir).save([repo]);

  await controller.restoreProjects();
  assert.deepEqual(appState.state().archivedWorktrees, [withTab]);
  await controller.restoreSessions();
  assert.deepEqual(controller.snapshot().sessions.map((view) => view.id), [SAVED_ID]);
  assert.deepEqual(appState.state().archivedWorktrees, []);
  assert.deepEqual(controller.snapshot().archivedWorktrees, []);
});

test('a start that is refused before any tab exists leaves the worktree archived', async (t) => {
  const { box, controller, appState, sessions } = controllerFor(t);
  const worktree = await archivedFeatWorktree(controller, box);
  assert.deepEqual(await controller.createChat(worktree.id), { ok: false, error: 'Chat is not available' });
  assert.deepEqual(sessions.views(), []);
  assert.deepEqual(appState.state().archivedWorktrees, [worktree.path]);

  rmSync(worktree.path, { recursive: true, force: true });
  assert.deepEqual(await controller.createSession(worktree.id, 80, 24, 'shell'), { ok: false, error: 'The folder is not there' });
  assert.deepEqual(await controller.createSession(worktree.id, 80, 24), { ok: false, error: 'The folder is not there' });
  assert.deepEqual(sessions.views(), []);
  assert.deepEqual(appState.state().archivedWorktrees, [worktree.path]);
  assert.deepEqual(controller.snapshot().archivedWorktrees, [worktree.path]);
});

test('the dragged diff drawer height is stored and reaches the snapshot, so the next launch starts at it', (t) => {
  const { controller, appState } = controllerFor(t);
  assert.equal(controller.snapshot().diffDrawerHeight, null);
  assert.equal(controller.setDiffDrawerHeight(480), true);
  assert.equal(controller.snapshot().diffDrawerHeight, 480);
  const reloaded = new AppStateStore(path.dirname(appState.file));
  reloaded.load();
  assert.equal(reloaded.state().diffDrawerHeight, 480);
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

test('the controller reports the user settings file that turns permission prompts off, and none when no user file does', (t) => {
  const { box, controller } = controllerFor(t);
  const userSettings = path.join(box.dir, 'home', '.claude', 'settings.json');
  assert.equal(controller.permissionPromptsDeniedIn(), null);

  mkdirSync(path.dirname(userSettings), { recursive: true });
  writeFileSync(userSettings, '{"permissions":{"denyInsteadOfPrompting":true}}');
  assert.equal(controller.permissionPromptsDeniedIn(), userSettings);

  writeFileSync(userSettings, '{"permissions":{"denyInsteadOfPrompting":false}}');
  assert.equal(controller.permissionPromptsDeniedIn(), null);
});

test('the user plugin dirs refuse a session until the owner presses Use this value in the owner window, which then persists', async (t) => {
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
  assert.match(ownerWindowText(dialog.shown[0]!.blocks), /value: \/Users\/owner\/plugins/);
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

test('a user apiKeyHelper is pinned only when the owner window returns the confirm button; the renderer sees no value and state.json keeps only the digest', async (t) => {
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
  assert.match(ownerWindowText(dialog.shown[0]!.blocks), /^value: \/Users\/owner\/bin\/OWNERHELPER --profile work$/m);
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
  assert.deepEqual(await controller.removeWorktree(worktree.id, null), { ok: true });
  assert.equal(appState.worktreeBase(created.path), null);
});

test('keel missing: a repo whose real origin is listed in the overlay registry is refused, an unlisted one starts', async (t) => {
  const overlay = mkdtempSync(path.join(os.tmpdir(), 'binnacle-overlay-'));
  t.after(() => rmSync(overlay, { recursive: true, force: true }));
  writeFileSync(path.join(overlay, 'gated-repos.tsv'), 'origin\tgate\tintegration_base\trisk_rules\ttests\nacme/app\tcode\tmain\tacme\trequired\n');
  const { box, controller, sessions, keel } = controllerFor(t, { KEEL_OVERLAY_DIR: overlay });
  t.after(() => sessions.closeAll());
  keel.missing = true;
  keel.clock = new Date(KEEL_SECOND_CHECK);
  const listed = box.initRepo('app');
  box.fixtureGit(listed, 'remote', 'add', 'origin', 'git@github.com:Acme/App.git');
  const unlisted = box.initRepo('tool');
  box.fixtureGit(unlisted, 'remote', 'add', 'origin', 'https://github.com/team/tool.git');
  const noOrigin = box.initRepo('scratch');

  const startIn = async (repo: string) => {
    const added = await controller.addProjectFrom(repo);
    assert.ok(added.ok);
    const result = await controller.createSession(added.project.worktrees[0]!.id, 80, 24);
    assert.ok(result.ok);
    return result.session.state;
  };
  assert.deepEqual(await startIn(listed), {
    phase: 'refused',
    refusal: { kind: 'keel_missing', cause: 'not_installed', causeDetail: '', reason: 'listed', detail: 'acme/app' },
  });
  assert.equal((await startIn(noOrigin)).phase, 'refused');
  assert.equal((await startIn(unlisted)).phase, 'starting');
  assert.deepEqual(controller.snapshot().keelSetup, {
    state: 'read',
    checks: [KEEL_CHECKOUT_FOUND],
    checkedAt: KEEL_SECOND_CHECK,
    missing: true,
    status: 'not_installed',
    registry: { kind: 'rows', count: 1 },
    update: { kind: 'not_checked' },
    firstRun: true,
    dismissed: false,
    installAvailable: true,
    updateScriptAvailable: true,
  });
});

function overlayListing(t: test.TestContext, ...keys: string[]): string {
  const overlay = mkdtempSync(path.join(os.tmpdir(), 'binnacle-overlay-'));
  t.after(() => rmSync(overlay, { recursive: true, force: true }));
  const rows = keys.map((key) => `${key}\tcode\tmain\t-\trequired\n`).join('');
  writeFileSync(path.join(overlay, 'gated-repos.tsv'), `origin\tgate\tintegration_base\trisk_rules\ttests\n${rows}`);
  return overlay;
}

function realKeelController(t: test.TestContext, dataDirs: { CLAUDE_CONFIG_DIR?: string } = {}) {
  const run = controllerFor(t, { KEEL_OVERLAY_DIR: overlayListing(t, 'acme/app'), ...dataDirs }, true, true, { realKeel: true });
  t.after(() => run.sessions.closeAll());
  const repoWithOrigin = (name: string, origin: string) => {
    const repo = run.box.initRepo(name);
    run.box.fixtureGit(repo, 'remote', 'add', 'origin', origin);
    return repo;
  };
  const worktreeIds = new Map<string, string>();
  const startIn = async (repo: string) => {
    if (!worktreeIds.has(repo)) {
      const added = await run.controller.addProjectFrom(repo);
      assert.ok(added.ok);
      worktreeIds.set(repo, added.project.worktrees[0]!.id);
    }
    const result = await run.controller.createSession(worktreeIds.get(repo)!, 80, 24);
    assert.ok(result.ok);
    return result.session.state;
  };
  return { ...run, install: run.install!, repoWithOrigin, startIn };
}

const listedRefusal = (cause: string, causeDetail: string) => ({
  phase: 'refused',
  refusal: { kind: 'keel_missing', cause, causeDetail, reason: 'listed', detail: 'acme/app' },
});

test('hole, end to end: with the keel CLI present and bin/link clean but the plugin absent, the real detection refuses a packaged terminal in a listed repo', async (t) => {
  const { install, repoWithOrigin, startIn } = realKeelController(t);
  const listed = repoWithOrigin('app', 'https://github.com/acme/app.git');
  assert.deepEqual(await startIn(listed), listedRefusal('not_installed', 'plugin keel@keel enabled'));
  install.setPlugin(true);
  assert.equal((await startIn(listed)).phase, 'starting');
});

test('keel detection is not cached: flipping the plugin and the link check between starts flips the result', async (t) => {
  const { install, repoWithOrigin, startIn } = realKeelController(t);
  const listed = repoWithOrigin('app', 'git@github.com:acme/app.git');
  install.setPlugin(true);
  assert.equal((await startIn(listed)).phase, 'starting');
  install.setPlugin(false);
  assert.deepEqual(await startIn(listed), listedRefusal('not_installed', 'plugin keel@keel enabled'));
  install.setPlugin(true);
  install.setLinkExit(1);
  assert.deepEqual(await startIn(listed), listedRefusal('link_drift', 'exit 1 (drift)'));
  install.setLinkExit(0);
  assert.equal((await startIn(listed)).phase, 'starting');
});

test('the plugin check reads the settings of the config dir sessions get: CLAUDE_CONFIG_DIR without keel is missing even when ~/.claude enables it', async (t) => {
  const configDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-config-'));
  t.after(() => rmSync(configDir, { recursive: true, force: true }));
  const { install, repoWithOrigin, startIn } = realKeelController(t, { CLAUDE_CONFIG_DIR: configDir });
  const listed = repoWithOrigin('app', 'https://github.com/acme/app');
  install.setPlugin(true);
  assert.deepEqual(await startIn(listed), listedRefusal('not_installed', 'plugin keel@keel enabled'));
  install.setPlugin(true, configDir);
  assert.equal((await startIn(listed)).phase, 'starting');
});

test('disableAllHooks in a project, local or user settings file makes keel missing: a listed repo is refused, and false leaves keel on', async (t) => {
  const configDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-hooks-off-'));
  t.after(() => rmSync(configDir, { recursive: true, force: true }));
  const { install, repoWithOrigin, startIn } = realKeelController(t, { CLAUDE_CONFIG_DIR: configDir });
  install.setPlugin(true, configDir);
  for (const file of ['settings.json', 'settings.local.json']) {
    for (const [index, value] of [true, 'true', 1].entries()) {
      const listed = repoWithOrigin(`app-${file}-${index}`, 'https://github.com/acme/app.git');
      mkdirSync(path.join(listed, '.claude'));
      writeFileSync(path.join(listed, '.claude', file), JSON.stringify({ disableAllHooks: value }));
      assert.deepEqual(await startIn(listed), listedRefusal('hooks_disabled', path.join(listed, '.claude', file)), `${file} ${String(value)}`);
    }
  }
  const kept = repoWithOrigin('app-kept', 'https://github.com/acme/app.git');
  mkdirSync(path.join(kept, '.claude'));
  writeFileSync(path.join(kept, '.claude', 'settings.json'), JSON.stringify({ disableAllHooks: false }));
  assert.equal((await startIn(kept)).phase, 'starting');

  const userFile = path.join(configDir, 'settings.json');
  const userSettings = JSON.parse(readFileSync(userFile, 'utf8')) as Record<string, unknown>;
  writeFileSync(userFile, JSON.stringify({ ...userSettings, disableAllHooks: true }));
  const afterUserChange = repoWithOrigin('app-user', 'https://github.com/acme/app.git');
  assert.deepEqual(await startIn(afterUserChange), listedRefusal('hooks_disabled', userFile));
});

test('a project or local settings file that disables keel@keel makes keel missing for that worktree only', async (t) => {
  const { install, repoWithOrigin, startIn } = realKeelController(t);
  install.setPlugin(true);
  for (const file of ['settings.json', 'settings.local.json']) {
    const listed = repoWithOrigin(`app-${file}`, 'https://github.com/acme/app.git');
    mkdirSync(path.join(listed, '.claude'));
    writeFileSync(path.join(listed, '.claude', file), JSON.stringify({ enabledPlugins: { 'keel@keel': false } }));
    assert.deepEqual(await startIn(listed), listedRefusal('project_disabled', path.join(listed, '.claude', file)), file);
  }
  const unlisted = repoWithOrigin('tool', 'https://github.com/team/tool.git');
  mkdirSync(path.join(unlisted, '.claude'));
  writeFileSync(path.join(unlisted, '.claude', 'settings.local.json'), JSON.stringify({ enabledPlugins: { 'keel@keel': false } }));
  assert.equal((await startIn(unlisted)).phase, 'starting');
  const plain = repoWithOrigin('app-plain', 'https://github.com/acme/app.git');
  assert.equal((await startIn(plain)).phase, 'starting');
});

test('install opens only the bundled script with a fixed open -a Terminal argv, and never from a dev build', async (t) => {
  const packaged = controllerFor(t);
  assert.deepEqual(await packaged.controller.installKeel(), { ok: true });
  assert.deepEqual(packaged.keel.opened, [['/usr/bin/open', '-a', 'Terminal', '/Applications/binnacle.app/Contents/Resources/keel-install.command']]);

  packaged.keel.script = null;
  assert.equal((await packaged.controller.installKeel()).ok, false);
  assert.equal(packaged.keel.opened.length, 1);

  const dev = controllerFor(t, {}, true, false);
  const refused = await dev.controller.installKeel();
  assert.equal(refused.ok, false);
  assert.deepEqual(dev.keel.opened, []);
  const devView = await dev.controller.checkKeel();
  assert.equal(devView.state === 'read' && devView.installAvailable, false);
});

const checkedAtOf = (view: KeelSetupView) => (view.state === 'read' ? view.checkedAt : null);

test('the keel view carries the time of the latest check, which only another check moves', async (t) => {
  const { controller, keel } = controllerFor(t);
  assert.equal(checkedAtOf(await controller.checkKeel()), KEEL_FIRST_CHECK);
  keel.clock = new Date(KEEL_SECOND_CHECK);
  assert.equal(checkedAtOf(controller.snapshot().keelSetup), KEEL_FIRST_CHECK);
  assert.equal(checkedAtOf(await controller.checkKeel()), KEEL_SECOND_CHECK);
});

const updateOf = (view: KeelSetupView) => (view.state === 'read' ? view.update : null);

test('checking keel also looks for a newer keel without holding up the answer, and a session start does not', async (t) => {
  const { controller, keel, box } = controllerFor(t);
  keel.update = KEEL_UPDATE_AVAILABLE;
  assert.deepEqual(updateOf(await controller.checkKeel()), { kind: 'checking' });
  await setImmediatePromise();
  assert.deepEqual(updateOf(controller.snapshot().keelSetup), KEEL_UPDATE_AVAILABLE);
  assert.ok(keel.logged.includes('keel.update_check'));
  assert.equal(keel.updateReads, 1);

  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const started = await controller.createSession(added.project.worktrees[0]!.id, 80, 24);
  assert.ok(started.ok);
  assert.equal(keel.updateReads, 1);
});

test('the six-hourly recheck asks origin again, so a binnacle left open sees a keel released later', async (t) => {
  const { controller, keel } = controllerFor(t);
  await controller.checkKeel();
  await setImmediatePromise();
  assert.deepEqual(updateOf(controller.snapshot().keelSetup), { kind: 'current', head: 'a'.repeat(40) });

  keel.update = KEEL_UPDATE_AVAILABLE;
  controller.startKeelUpdateCheck();
  await setImmediatePromise();
  assert.deepEqual(updateOf(controller.snapshot().keelSetup), KEEL_UPDATE_AVAILABLE);
  assert.equal(KEEL_UPDATE_RECHECK_MS, 21_600_000);
  const main = readFileSync(path.join(import.meta.dirname, '../src/main/index.ts'), 'utf8');
  assert.ok(main.includes('setInterval(() => controller.startKeelUpdateCheck(), KEEL_UPDATE_RECHECK_MS);'));
});

test('a slow earlier update check never replaces the answer of a later one, and Check again drops the old answer at once', async (t) => {
  const { controller, keel } = controllerFor(t);
  let finishStartupCheck: (result: KeelUpdateResult) => void = () => {};
  keel.slowUpdates.push(new Promise((resolve) => (finishStartupCheck = resolve)));
  await controller.checkKeel();

  keel.update = { kind: 'current', head: 'c'.repeat(40) };
  assert.deepEqual(updateOf(await controller.checkKeel()), { kind: 'checking' });
  await setImmediatePromise();
  assert.deepEqual(updateOf(controller.snapshot().keelSetup), { kind: 'current', head: 'c'.repeat(40) });

  finishStartupCheck({ kind: 'unknown', detail: 'origin not reached: git exit null' });
  await setImmediatePromise();
  assert.deepEqual(updateOf(controller.snapshot().keelSetup), { kind: 'current', head: 'c'.repeat(40) });
  assert.deepEqual(keel.updatesRead, [{ kind: 'current', head: 'c'.repeat(40) }]);
  assert.deepEqual(keel.updateButtonUsableAtRead, [true]);
});

test('an update check that throws ends as could-not-check, not as checking forever', async (t) => {
  const { controller, keel } = controllerFor(t);
  keel.slowUpdates.push(Promise.reject(new Error('spawn EAGAIN')));
  await controller.checkKeel();
  await setImmediatePromise();
  assert.deepEqual(updateOf(controller.snapshot().keelSetup), { kind: 'unknown', detail: 'the check itself failed: spawn EAGAIN' });
});

test('with no keel checkout at ~/git/keel no update is looked for', async (t) => {
  const { controller, keel, install } = controllerFor(t, {}, true, true, { realKeel: true });
  rmSync(path.join(install!.home, 'git', 'keel'), { recursive: true });
  await controller.checkKeel();
  await setImmediatePromise();
  assert.deepEqual(updateOf(controller.snapshot().keelSetup), { kind: 'not_checked' });
  assert.equal(keel.updateReads, 0);
});

test('update opens only the bundled update script with the fixed open -a Terminal argv, and never from a dev build', async (t) => {
  const packaged = controllerFor(t);
  assert.deepEqual(await packaged.controller.updateKeel(), { ok: true });
  assert.deepEqual(packaged.keel.opened, [['/usr/bin/open', '-a', 'Terminal', '/Applications/binnacle.app/Contents/Resources/keel-update.command']]);
  assert.ok(packaged.keel.logged.includes('keel.update_opened'));

  packaged.keel.updateScript = null;
  assert.deepEqual(await packaged.controller.updateKeel(), { ok: false, error: 'The update script is missing from the app bundle.' });
  assert.equal(packaged.keel.opened.length, 1);

  const dev = controllerFor(t, {}, true, false);
  const refused = await dev.controller.updateKeel();
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? '' : refused.error, /~\/git\/keel\/bin\/keel update/);
  assert.deepEqual(dev.keel.opened, []);
  const devView = await dev.controller.checkKeel();
  assert.equal(devView.state === 'read' && devView.updateScriptAvailable, false);
  await setImmediatePromise();
  assert.deepEqual(dev.keel.updateButtonUsableAtRead, [false]);
  await packaged.controller.checkKeel();
  await setImmediatePromise();
  assert.deepEqual(packaged.keel.updateButtonUsableAtRead, [false]);
});

test('a check that finds keel healthy ends the first run without a sheet, so a check that fails later is not treated as a first run', async (t) => {
  const { controller, appState, keel } = controllerFor(t);
  const healthy = await controller.checkKeel();
  assert.equal(healthy.state === 'read' && !healthy.firstRun && !healthy.dismissed, true);
  assert.equal(appState.state().keelSetupSeen, true);

  keel.missing = true;
  const later = await controller.checkKeel();
  assert.equal(later.state === 'read' && later.missing && !later.firstRun, true);
});

test('a check that finds keel present with a failed check leaves the first run open', async (t) => {
  const { controller, appState, keel } = controllerFor(t);
  keel.failedChecks = [{ ...KEEL_CHECKOUT_FOUND, ok: false, detail: 'not found' }];
  const view = await controller.checkKeel();
  assert.equal(view.state === 'read' && !view.missing && view.firstRun, true);
  assert.equal(appState.state().keelSetupSeen, false);
});

test('dismissing the keel sheet marks it seen for later launches and copy goes through main', async (t) => {
  const { controller, appState, keel } = controllerFor(t);
  keel.missing = true;
  assert.deepEqual(controller.snapshot().keelSetup, { state: 'checking' });
  const view = await controller.checkKeel();
  assert.equal(view.state === 'read' && view.firstRun, true);
  controller.dismissKeelSetup();
  const after = controller.snapshot().keelSetup;
  assert.equal(after.state === 'read' && after.dismissed && !after.firstRun, true);
  assert.equal(appState.state().keelSetupSeen, true);
  assert.equal(controller.copyKeelCommands(), true);
  assert.equal(keel.copied, 1);
  assert.ok(keel.logged.includes('keel.setup') && keel.logged.includes('keel.commands_copied'));
});

const SAVED_ID = '22222222-2222-4222-8222-222222222222';
const SAVED_HISTORY: ChatItem[] = [{ kind: 'message', id: 'h1', author: 'You', text: 'Add a limiter' }];

test('after a relaunch a recorded chat comes back as a resumable tab with its history, in the worktree it ran in', async (t) => {
  const { box, controller, sessions, appState, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: worktree.path, kind: 'chat', label: 'Chat 2' });
  saved.ids.add(SAVED_ID);
  saved.history = SAVED_HISTORY;

  await controller.restoreSessions();
  assert.deepEqual(controller.snapshot().sessions, [{ id: SAVED_ID, worktreeId: worktree.id, kind: 'chat', label: 'Chat 2', state: { phase: 'ended', exitCode: 0 }, resumable: true }]);
  assert.deepEqual(sessions.chatItems(SAVED_ID), SAVED_HISTORY);
  assert.equal(sessions.runningCount(), 0);
});

test('a record whose worktree is gone or whose conversation was never saved is dropped; one that could not be read is kept for the next launch', async (t) => {
  const { box, controller, appState, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktreePath = added.project.worktrees[0]!.path;
  const unsaved = '33333333-3333-4333-8333-333333333333';
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: '/repos/removed', kind: 'chat', label: 'Chat 1' });
  await controller.restoreSessions();
  assert.equal(appState.state().openSessions.length, 1, 'kept while the project list was not read');
  await controller.restoreProjects();
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: '/repos/removed', kind: 'chat', label: 'Chat 1' });
  appState.rememberOpenSession({ sessionId: unsaved, worktreePath, kind: 'terminal', label: 'Agent terminal 1' });
  saved.ids.add(SAVED_ID);

  await controller.restoreSessions();
  assert.deepEqual(controller.snapshot().sessions, []);
  assert.deepEqual(appState.state().openSessions, []);

  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath, kind: 'chat', label: 'Chat 1' });
  saved.unreadable = true;
  await controller.restoreSessions();
  assert.deepEqual(controller.snapshot().sessions, []);
  assert.equal(appState.state().openSessions.length, 1);
});

test('a project whose worktree list cannot be read keeps the records of unlisted worktrees', async (t) => {
  const { controller, appState, dataDir } = controllerFor(t);
  const notARepo = path.join(dataDir, 'not-a-repo');
  mkdirSync(notARepo);
  new ProjectStore(dataDir).save([notARepo]);
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: path.join(notARepo, 'feature'), kind: 'chat', label: 'Chat 1' });

  await controller.restoreProjects();
  assert.notEqual(controller.snapshot().projects[0]?.problem, null);
  await controller.restoreSessions();
  assert.equal(appState.state().openSessions.length, 1);
});

test('nothing is restored when binnacle and its sessions read different Claude config dirs', async (t) => {
  const { box, controller, appState } = controllerFor(t, {}, true, true, { savedSessionsOff: true });
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: added.project.worktrees[0]!.path, kind: 'chat', label: 'Chat 1' });
  await controller.restoreSessions();
  assert.deepEqual(controller.snapshot().sessions, []);
  assert.equal(appState.state().openSessions.length, 1);
});

test('resume starts the restored terminal in place, refuses when claude saved nothing, and closing the tab forgets the record', async (t) => {
  const { box, controller, sessions, appState, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  const started = await controller.createSession(worktree.id, 80, 24);
  assert.ok(started.ok);
  assert.deepEqual(appState.state().openSessions, [{ sessionId: started.session.id, worktreePath: worktree.path, kind: 'terminal', label: 'Agent terminal 1' }]);
  assert.deepEqual(await controller.resumeSession(started.session.id, 80, 24), { ok: false, error: 'This session cannot be resumed' });

  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: worktree.path, kind: 'terminal', label: 'Agent terminal 2' });
  saved.ids.add(SAVED_ID);
  await controller.restoreSessions();
  saved.ids.delete(SAVED_ID);
  assert.deepEqual(await controller.resumeSession(SAVED_ID, 80, 24), { ok: false, error: NOTHING_SAVED_ERROR });

  saved.ids.add(SAVED_ID);
  const resumed = await controller.resumeSession(SAVED_ID, 100, 30);
  assert.ok(resumed.ok);
  assert.equal(resumed.session.id, SAVED_ID);
  assert.deepEqual(resumed.session.state, { phase: 'starting' });
  assert.equal(sessions.views().length, 2);

  await controller.closeSession(SAVED_ID, true);
  assert.deepEqual(appState.state().openSessions.map((record) => record.sessionId), [started.session.id]);
});

test('a resume passes the same start checks as a new session: a forbidden env refuses it and starts nothing', async (t) => {
  const { box, controller, sessions, appState, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: worktree.path, kind: 'terminal', label: 'Agent terminal 1' });
  saved.ids.add(SAVED_ID);
  await controller.restoreSessions();
  mkdirSync(path.join(worktree.path, '.claude'), { recursive: true });
  writeFileSync(path.join(worktree.path, '.claude', 'settings.local.json'), JSON.stringify({ env: { NODE_OPTIONS: '--inspect' } }));

  const refused = await controller.resumeSession(SAVED_ID, 80, 24);
  assert.ok(refused.ok);
  assert.equal(refused.session.state.phase, 'refused');
  assert.notEqual(refused.session.id, SAVED_ID);
  assert.equal(sessions.runningCount(), 0);
  assert.deepEqual(sessions.views().find((view) => view.id === SAVED_ID)?.state, { phase: 'ended', exitCode: 0 });
});

test('opening a worktree runs the fixed open command on the path main holds, and reports a failed open', async (t) => {
  const { box, controller, openedInMacOs, macOsOpen } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;

  assert.deepEqual(await controller.openWorktree(worktree.id, 'terminal'), { ok: true });
  assert.deepEqual(await controller.openWorktree(worktree.id, 'finder'), { ok: true });
  assert.deepEqual(openedInMacOs, [['/usr/bin/open', '-a', 'Terminal', worktree.path], ['/usr/bin/open', '-R', worktree.path]]);
  assert.deepEqual(await controller.openWorktree(worktree.id, 'editor'), { ok: false, error: 'No editor is chosen in Settings' });
  assert.equal(openedInMacOs.length, 2);
  controller.setPreferences({ editor: 'cursor' });
  assert.deepEqual(await controller.openWorktree(worktree.id, 'editor'), { ok: true });
  assert.deepEqual(openedInMacOs.at(-1), ['/usr/bin/open', '-a', 'Cursor', worktree.path]);
  openedInMacOs.length = 2;
  macOsOpen.exitCode = 1;
  assert.deepEqual(await controller.openWorktree(worktree.id, 'editor'), { ok: false, error: 'macOS could not open Cursor, the editor chosen in Settings. Check that it is installed.' });
  macOsOpen.exitCode = 0;
  openedInMacOs.length = 2;
  assert.deepEqual(await controller.openWorktree('w999', 'terminal'), { ok: false, error: 'Unknown worktree' });
  assert.equal(openedInMacOs.length, 2);
  macOsOpen.exitCode = 1;
  assert.deepEqual(await controller.openWorktree(worktree.id, 'finder'), { ok: false, error: OPEN_FAILED_ERROR });
});

test('opening a worktree whose folder is gone says the folder is not there instead of a macOS failure', async (t) => {
  const { box, controller, macOsOpen } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  rmSync(created.path, { recursive: true, force: true });
  macOsOpen.exitCode = 1;
  assert.deepEqual(await controller.openWorktree(worktree.id, 'terminal'), { ok: false, error: 'The folder is not there' });
});

test('a start or a resume in a worktree whose folder is gone is refused with the folder text before anything spawns, even before a re-read marks it', async (t) => {
  const { box, controller, sessions, appState, saved, ptys } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const worktree = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!;
  appState.rememberOpenSession({ sessionId: SAVED_ID, worktreePath: worktree.path, kind: 'terminal', label: 'Agent terminal 1' });
  saved.ids.add(SAVED_ID);
  await controller.restoreSessions();
  assert.equal(sessions.views().find((view) => view.id === SAVED_ID)?.resumable, true);
  rmSync(created.path, { recursive: true, force: true });
  assert.equal(controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.id === worktree.id)?.folderGone, undefined);

  assert.deepEqual(await controller.createSession(worktree.id, 80, 24), { ok: false, error: 'The folder is not there' });
  assert.deepEqual(await controller.createChat(worktree.id), { ok: false, error: 'The folder is not there' });
  assert.deepEqual(await controller.resumeSession(SAVED_ID, 80, 24), { ok: false, error: 'The folder is not there' });
  assert.equal(ptys.length, 0);
  assert.deepEqual(sessions.views().map((view) => view.id), [SAVED_ID]);
  assert.equal(sessions.runningCount(), 0);
});

test('saved preferences persist, apply the theme and tell the renderer; a change to one field keeps the others', (t) => {
  const { controller, dataDir, appliedThemes, changeNotices } = controllerFor(t);
  assert.deepEqual(controller.snapshot().preferences, { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 5000, terminalScreenReader: false, checkForUpdates: true, noticeSound: true, editor: 'none' });
  const chosen: Preferences = { theme: 'dark', terminalFontFamily: 'Menlo', terminalFontSize: 15, terminalScrollback: 10_000, terminalScreenReader: false, checkForUpdates: false, noticeSound: true, editor: 'none' };
  const noticesBefore = changeNotices.count;
  assert.equal(controller.setPreferences(chosen), true);
  assert.deepEqual(controller.snapshot().preferences, chosen);
  assert.deepEqual(appliedThemes, ['dark']);
  assert.equal(changeNotices.count, noticesBefore + 1);

  controller.setTheme('light');
  assert.deepEqual(appliedThemes, ['dark', 'light']);
  controller.setPreferences({ terminalFontFamily: 'Monaco' });
  controller.setPreferences({ terminalFontSize: 18 });
  controller.setPreferences({ checkForUpdates: true });
  assert.deepEqual(appliedThemes, ['dark', 'light', 'light', 'light', 'light']);
  const reloaded = new AppStateStore(dataDir);
  reloaded.load();
  assert.deepEqual(reloaded.state().preferences, { theme: 'light', terminalFontFamily: 'Monaco', terminalFontSize: 18, terminalScrollback: 10_000, terminalScreenReader: false, checkForUpdates: true, noticeSound: true, editor: 'none' });
});

test('a selection is stored by worktree path and comes back in the snapshot, and none is taken once quitting has begun', async (t) => {
  const { box, controller, sessions, appState, shownWorktreeChanges } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  const started = await controller.createSession(worktree.id, 80, 24);
  assert.ok(started.ok);
  assert.equal(controller.shownTabCount(), null, 'before any selection main does not know which worktree is shown');
  assert.equal(controller.shownRemovals(), null, 'a project is listed, and main does not know which worktree is shown');
  assert.equal(controller.setSelection(worktree.id, started.session.id), true);
  assert.equal(controller.shownTabCount(), 1);
  assert.equal(controller.shownRemovals(), 'project', 'the project folder itself is not a worktree git can remove');
  assert.deepEqual(appState.state().selection, { worktreePath: worktree.path, sessionId: started.session.id });
  assert.equal(sessionIsOnScreen(started.session.id, appState.state().selection?.sessionId ?? null, true), true);
  assert.deepEqual(controller.snapshot().lastSelection, { kind: 'restored', worktreeId: worktree.id, sessionId: started.session.id });
  assert.equal(controller.setSelection('w999', null), false);
  assert.equal(controller.shownTabCount(), null, 'a refused selection leaves the shown worktree unknown');
  assert.equal(shownWorktreeChanges.count, 2, 'each selection, taken or refused, says the shown worktree changed');
  assert.equal(controller.setSelection(worktree.id, started.session.id), true);
  assert.equal(controller.shownTabCount(), 1);

  await sessions.closeAll();
  assert.equal(controller.setSelection(worktree.id, null), false);
  assert.equal(controller.shownTabCount(), null);
  assert.deepEqual(appState.state().selection, { worktreePath: worktree.path, sessionId: started.session.id });
  appState.flush();
  const reloaded = new AppStateStore(path.dirname(appState.file));
  reloaded.load();
  assert.deepEqual(reloaded.state().selection, { worktreePath: worktree.path, sessionId: started.session.id });
});

test('a shell tab starts the login shell in the worktree after the data directories are confirmed, with no claude or keel check, and is refused for a folder that is gone', async (t) => {
  const { box, controller, sessions, ptys, keel } = controllerFor(t, {}, false);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  assert.deepEqual(await controller.createSession(worktree.id, 80, 24, 'shell'), { ok: false, error: 'Confirm the data directories first' });
  controller.confirmDataDirs();
  keel.missing = true;

  const started = await controller.createSession(worktree.id, 80, 24, 'shell');
  assert.ok(started.ok);
  assert.deepEqual([started.session.kind, started.session.label, started.session.state.phase], ['shell', 'Shell 1', 'open']);
  assert.deepEqual([ptys[0]!.file, ptys[0]!.args, ptys[0]!.options.cwd], ['/bin/zsh', ['-l'], worktree.path]);
  assert.deepEqual(await controller.resumeSession(started.session.id, 80, 24), { ok: false, error: 'This session cannot be resumed' }, 'a live Shell is not started twice');

  ptys[0]!.exit(0);
  const again = await controller.resumeSession(started.session.id, 91, 31);
  assert.ok(again.ok);
  assert.deepEqual([again.session.id, again.session.label, again.session.state], [started.session.id, 'Shell 1', { phase: 'open' }]);
  assert.deepEqual([ptys.length, ptys[1]!.file, ptys[1]!.args, ptys[1]!.options.cwd, ptys[1]!.options.cols, ptys[1]!.options.rows], [2, '/bin/zsh', ['-l'], worktree.path, 91, 31]);

  ptys[1]!.exit(0);
  rmSync(worktree.path, { recursive: true, force: true });
  assert.deepEqual(await controller.createSession(worktree.id, 80, 24, 'shell'), { ok: false, error: 'The folder is not there' });
  assert.deepEqual(await controller.resumeSession(started.session.id, 80, 24), { ok: false, error: 'The folder is not there' }, 'an ended Shell is not started again in a folder that is gone');
  assert.equal(sessions.views().length, 1);
  assert.equal(ptys.length, 2);
});

test('a Codex chat starts in the worktree with the codex that was found and the pinned environment, with no claude check, also where keel is missing; it is refused before the data directories are confirmed, without codex, for an unknown worktree and for a folder that is gone', async (t) => {
  const { box, controller, sessions, ptys, keel, codex, changeNotices } = controllerFor(t, {}, false);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  assert.deepEqual(await controller.createCodexChat(worktree.id), { ok: false, error: 'Confirm the data directories first' });
  controller.confirmDataDirs();
  keel.missing = true;

  codex.path = null;
  assert.deepEqual(await controller.createCodexChat(worktree.id), { ok: false, error: CODEX_NOT_FOUND_ERROR });
  assert.equal(CODEX_NOT_FOUND_ERROR, 'codex was not found at /opt/homebrew/bin/codex or /usr/local/bin/codex. Install the Codex CLI there to use Codex Chat.');
  codex.path = '/usr/local/bin/codex';
  assert.deepEqual(await controller.createCodexChat('no-such-worktree'), { ok: false, error: 'Unknown worktree' });
  assert.equal(sessions.views().length, 0);

  const noticesBefore = changeNotices.count;
  const started = await controller.createCodexChat(worktree.id);
  assert.ok(started.ok);
  assert.deepEqual([started.session.kind, started.session.label, started.session.worktreeId], ['codex', 'Codex 1', worktree.id]);
  assert.equal(changeNotices.count, noticesBefore + 1);
  assert.equal(sessions.chat(started.session.id)?.send('hello'), true);
  assert.equal(codex.turns.length, 1);
  assert.deepEqual([codex.turns[0]!.codexPath, codex.turns[0]!.cwd, codex.turns[0]!.threadId, codex.turns[0]!.prompt], ['/usr/local/bin/codex', worktree.path, null, 'hello']);
  assert.equal(codex.turns[0]!.env.HOME, path.join(box.dir, 'home'));
  assert.equal(ptys.length, 0);
  assert.deepEqual(await controller.resumeSession(started.session.id, 80, 24), { ok: false, error: 'This session cannot be resumed' });

  rmSync(worktree.path, { recursive: true, force: true });
  assert.deepEqual(await controller.createCodexChat(worktree.id), { ok: false, error: 'The folder is not there' });
  assert.equal(sessions.views().length, 1);
  assert.deepEqual(keel.logged.filter((logEvent) => logEvent.startsWith('session.refused')), ['session.refused_data_dirs_unconfirmed', 'session.refused_folder_gone']);
});

const CODEX_TAB = '44444444-4444-4444-8444-444444444444';
const CODEX_THREAD = '01a26d9e-9e66-7263-a188-580142d3960d';

test('after a relaunch a recorded Codex tab comes back ended, resumable and without messages, without asking the saved Claude sessions, and a record of an unlisted worktree is left alone', async (t) => {
  const { box, controller, sessions, appState, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  saved.unreadable = true;
  const unlisted = { sessionId: '66666666-6666-4666-8666-666666666666', worktreePath: '/repos/removed', kind: 'codex' as const, label: 'Codex 2', codexThreadId: '01a26d9e-9e66-7263-a188-580142d3960e' };
  appState.rememberOpenSession({ sessionId: CODEX_TAB, worktreePath: worktree.path, kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD });
  appState.rememberOpenSession(unlisted);

  await controller.restoreSessions();
  assert.deepEqual(controller.snapshot().sessions, [{ id: CODEX_TAB, worktreeId: worktree.id, kind: 'codex', label: 'Codex 1', state: { phase: 'ended', exitCode: 0 }, resumable: true }]);
  assert.deepEqual(sessions.chatItems(CODEX_TAB), []);
  assert.equal(sessions.runningCount(), 0);
  assert.deepEqual(appState.state().openSessions.map((record) => record.sessionId), [CODEX_TAB, unlisted.sessionId]);
  assert.deepEqual(appState.state().openSessions[1], unlisted);
});

test('at launch a recorded Codex tab of an archived worktree unarchives it, and a Codex record of a worktree that is gone from a complete listing is forgotten', async (t) => {
  const { box, dataDir, controller, appState } = controllerFor(t);
  const repo = box.initRepo('web-app');
  const withTab = path.join(box.dir, 'web-app-codex');
  box.fixtureGit(repo, 'worktree', 'add', '-q', '-b', 'codex-tab', withTab);
  appState.setWorktreeArchived(withTab, true);
  appState.rememberOpenSession({ sessionId: CODEX_TAB, worktreePath: withTab, kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD });
  appState.rememberOpenSession({ sessionId: '66666666-6666-4666-8666-666666666666', worktreePath: path.join(box.dir, 'web-app-removed'), kind: 'codex', label: 'Codex 2', codexThreadId: '01a26d9e-9e66-7263-a188-580142d3960e' });
  new ProjectStore(dataDir).save([repo]);

  await controller.restoreProjects();
  assert.deepEqual(appState.state().archivedWorktrees, [withTab]);
  await controller.restoreSessions();
  assert.deepEqual(controller.snapshot().sessions.map((view) => view.id), [CODEX_TAB]);
  assert.deepEqual(appState.state().archivedWorktrees, []);
  assert.deepEqual(appState.state().openSessions.map((record) => record.sessionId), [CODEX_TAB]);
});

test('a recorded Codex tab is not restored while saved sessions are off, and its record stays', async (t) => {
  const { box, controller, appState } = controllerFor(t, {}, true, true, { savedSessionsOff: true });
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  appState.rememberOpenSession({ sessionId: CODEX_TAB, worktreePath: added.project.worktrees[0]!.path, kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD });
  await controller.restoreSessions();
  assert.deepEqual(controller.snapshot().sessions, []);
  assert.equal(appState.state().openSessions.length, 1);
});

test('resuming a restored Codex tab runs the create checks, starts Codex in the saved thread, and closing the tab forgets the record', async (t) => {
  const { box, controller, sessions, ptys, appState, codex } = controllerFor(t, {}, false);
  const repo = box.initRepo('web-app');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'main', 'feat');
  assert.ok(created.ok);
  const [main, feat] = [added.project.worktrees[0]!, controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!];
  const goneTab = '77777777-7777-4777-8777-777777777777';
  appState.rememberOpenSession({ sessionId: CODEX_TAB, worktreePath: main.path, kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD });
  appState.rememberOpenSession({ sessionId: goneTab, worktreePath: feat.path, kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD });
  await controller.restoreSessions();
  assert.equal(sessions.views().filter((view) => view.resumable === true).length, 2);

  assert.deepEqual(await controller.resumeSession(CODEX_TAB, 80, 24), { ok: false, error: 'Confirm the data directories first' });
  controller.confirmDataDirs();
  codex.path = null;
  assert.deepEqual(await controller.resumeSession(CODEX_TAB, 80, 24), { ok: false, error: CODEX_NOT_FOUND_ERROR });
  codex.path = '/usr/local/bin/codex';
  rmSync(feat.path, { recursive: true, force: true });
  assert.deepEqual(await controller.resumeSession(goneTab, 80, 24), { ok: false, error: 'The folder is not there' });
  assert.equal(sessions.runningCount(), 0);
  assert.equal(codex.turns.length, 0);

  const resumed = await controller.resumeSession(CODEX_TAB, 80, 24);
  assert.ok(resumed.ok);
  assert.equal(resumed.session.id, CODEX_TAB);
  assert.deepEqual(resumed.session.state, { phase: 'waiting', estimated: false });
  assert.equal(sessions.chat(CODEX_TAB)?.send('go on'), true);
  assert.deepEqual([codex.turns[0]!.codexPath, codex.turns[0]!.cwd, codex.turns[0]!.threadId, codex.turns[0]!.prompt], ['/usr/local/bin/codex', main.path, CODEX_THREAD, 'go on']);
  assert.equal(ptys.length, 0);
  assert.equal(sessions.views().length, 2);

  await controller.closeSession(CODEX_TAB, true);
  assert.deepEqual(appState.state().openSessions.map((record) => record.sessionId), [goneTab]);
});

test('a Codex tab that has no thread id yet is refused a resume with the not-resumable error and starts nothing', async (t) => {
  const { box, controller, sessions, appState, codex } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const started = await controller.createCodexChat(added.project.worktrees[0]!.id);
  assert.ok(started.ok);
  assert.deepEqual(appState.state().openSessions, []);
  assert.deepEqual(await controller.resumeSession(started.session.id, 80, 24), { ok: false, error: 'This session cannot be resumed' });
  assert.deepEqual(await controller.resumeSession('99999999-9999-4999-8999-999999999999', 80, 24), { ok: false, error: 'This session cannot be resumed' });
  assert.equal(sessions.views().length, 1);
  assert.equal(codex.turns.length, 0);
});

test('a Codex chat is recorded in the state file with its thread id once the first turn reports it, and not before', async (t) => {
  const { box, controller, sessions, appState, codex } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  const started = await controller.createCodexChat(worktree.id);
  assert.ok(started.ok);
  assert.equal(sessions.chat(started.session.id)?.send('hello'), true);
  assert.deepEqual(appState.state().openSessions, []);

  codex.handlers[0]!.event({ type: 'thread', threadId: CODEX_THREAD });
  assert.deepEqual(appState.state().openSessions, [{ sessionId: started.session.id, worktreePath: worktree.path, kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD }]);
});

test('a tab a chat starts goes through the controller\'s own start checks and the session cap, and a claude chat it starts gets no start or send tools', async (t) => {
  const chats = fakeChatStarter(7800);
  const { box, controller, codex, sessions } = controllerFor(t, {}, true, true, { startChat: chats.starter, tabsStartedByChats: true });
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  const owner = await controller.createChat(worktree.id);
  assert.ok(owner.ok);
  assert.deepEqual([owner.session.kind, owner.session.label], ['chat', 'Chat 1']);
  const coordination = chats.started[0]!.request.coordination!;

  assert.deepEqual(await coordination.start('claude'), { ok: true, label: 'Chat 2' });
  assert.equal(chats.started.length, 2);
  assert.equal(chats.started[1]!.request.coordination, undefined);
  assert.equal(chats.started[1]!.request.cwd, worktree.path);
  assert.deepEqual(await coordination.start('codex'), { ok: true, label: 'Codex 1' });
  assert.equal(chats.started.length, 2);
  assert.deepEqual(sessions.views().map((view) => [view.kind, view.label]), [['chat', 'Chat 1'], ['chat', 'Chat 2'], ['codex', 'Codex 1']]);
  codex.path = null;
  assert.deepEqual(await coordination.start('codex'), { ok: false, error: CODEX_NOT_FOUND_ERROR });
  codex.path = '/opt/homebrew/bin/codex';

  for (let count = sessions.runningCount(); count < 8; count++) assert.ok((await controller.createSession(worktree.id, 80, 24, 'shell')).ok);
  assert.deepEqual(await coordination.start('claude'), { ok: false, error: 'Session cap reached (8/8 running)' });
  assert.deepEqual(await coordination.start('codex'), { ok: false, error: 'Session cap reached (8/8 running)' });
  assert.equal(chats.started.length, 2);

  rmSync(worktree.path, { recursive: true, force: true });
  assert.deepEqual(await coordination.start('claude'), { ok: false, error: 'The folder is not there' });
});

test('what a Codex chat may be allowed follows the gate and the keel hook for Codex, both read again when it is resumed, and never when a chat started it', async (t) => {
  const chats = fakeChatStarter(7900);
  const { box, controller, sessions, appState, codex } = controllerFor(t, {}, true, true, { startChat: chats.starter, tabsStartedByChats: true });
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  const GUARD: CodexGuard = { hooksFile: '/h/.codex/hooks.json', hooksText: '{}', scripts: [] };
  const READY: GuardReading = { ok: true, guard: GUARD };
  const withHook = { editsRefused: null, commandsRefused: null, guard: GUARD };
  const withoutHook = { editsRefused: null, commandsRefused: noHookText('not installed'), guard: null };
  const writesOf = (label: string): CodexWrites => {
    assert.equal(sessions.chat(sessions.views().find((view) => view.label === label)!.id)?.send('hello'), true);
    return codex.writes.at(-1)!;
  };
  assert.ok((await controller.createCodexChat(worktree.id)).ok);
  codex.gate = { kind: 'gated' };
  assert.ok((await controller.createCodexChat(worktree.id)).ok);
  codex.gate = { kind: 'unknown', detail: 'keel timed out' };
  assert.ok((await controller.createCodexChat(worktree.id)).ok);
  codex.gate = { kind: 'gated' };
  codex.guard = READY;
  assert.ok((await controller.createCodexChat(worktree.id)).ok);
  assert.deepEqual(['Codex 1', 'Codex 2', 'Codex 3', 'Codex 4'].map(writesOf), [withoutHook, noWrites(gatedWithoutHookText('not installed')), noWrites(gateUnreadText('keel timed out')), withHook]);

  codex.gate = { kind: 'ungated' };
  assert.ok((await controller.createChat(worktree.id)).ok);
  assert.ok((await chats.started[0]!.request.coordination!.start('codex')).ok);
  assert.deepEqual(writesOf('Codex 5'), noWrites(STARTED_BY_CHAT_TEXT));
  codex.handlers.at(-1)!.event({ type: 'thread', threadId: CODEX_THREAD });
  const record = appState.state().openSessions.find((tab) => tab.label === 'Codex 5');
  assert.equal(record?.byTool, true);

  const restart = async (byTool: boolean, gate: GateDetection, guard: GuardReading): Promise<CodexWrites> => {
    const next = controllerFor(t);
    const project = await next.controller.addProjectFrom(next.box.initRepo('web-app'));
    assert.ok(project.ok);
    next.appState.rememberOpenSession({ sessionId: CODEX_TAB, worktreePath: project.project.worktrees[0]!.path, kind: 'codex', label: 'Codex 1', codexThreadId: CODEX_THREAD, ...(byTool && { byTool }) });
    await next.controller.restoreSessions();
    next.codex.gate = gate;
    next.codex.guard = guard;
    assert.ok((await next.controller.resumeSession(CODEX_TAB, 80, 24)).ok);
    assert.equal(next.sessions.chat(CODEX_TAB)?.send('go on'), true);
    return next.codex.writes.at(-1)!;
  };
  assert.deepEqual(await restart(false, { kind: 'gated' }, READY), withHook);
  assert.deepEqual(await restart(false, { kind: 'ungated' }, { ok: false, detail: 'not installed' }), withoutHook);
  assert.deepEqual(await restart(true, { kind: 'ungated' }, READY), noWrites(STARTED_BY_CHAT_TEXT));
});

test('a shell tab is refused for a worktree binnacle does not know and for a login shell outside the supported list, and nothing is spawned', async (t) => {
  const { box, controller, ptys } = controllerFor(t, {}, true, true, { loginShell: '/tmp/planted-sh' });
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  assert.deepEqual(await controller.createSession('w404', 80, 24, 'shell'), { ok: false, error: 'Unknown worktree' });
  assert.deepEqual(await controller.createSession(added.project.worktrees[0]!.id, 80, 24, 'shell'), { ok: false, error: 'unsupported login shell /tmp/planted-sh' });
  assert.deepEqual(ptys, []);
});

test('push and pull request reach the worktree the id names and get as far as asking keel, and are refused with no owner window when keel is not found; an unknown id is refused', async (t) => {
  const { box, controller, dialog } = controllerFor(t);
  const repo = box.initRepo('web-app');
  box.fixtureGit(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  box.fixtureGit(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  box.fixtureGit(repo, 'checkout', '-q', '-b', 'feat/login');
  const added = await controller.addProjectFrom(repo);
  assert.ok(added.ok);
  const worktreeId = added.project.worktrees[0]!.id;
  const shownBefore = dialog.shown.length;
  assert.deepEqual(await controller.pushWorktree(worktreeId), { ok: false, error: 'Not pushed: keel not found' });
  assert.deepEqual(await controller.openPullRequest(worktreeId), { ok: false, error: 'No pull request opened: keel not found' });
  assert.deepEqual(await controller.pushWorktree('w404'), { ok: false, error: 'Not pushed: Unknown worktree' });
  assert.equal(dialog.shown.length, shownBefore);
  const both = await Promise.all([controller.pushWorktree(worktreeId), controller.openPullRequest(worktreeId)]);
  assert.deepEqual(both, [{ ok: false, error: 'Not pushed: keel not found' }, { ok: false, error: PUBLISH_BUSY_ERROR }]);
  assert.deepEqual(await controller.openPullRequest(worktreeId), { ok: false, error: 'No pull request opened: keel not found' });
});

test('real git: in a single-branch clone a pull request opens for the commit Push has just sent, though git keeps no ref for that branch there', async (t) => {
  const { box, controller, dialog } = controllerFor(t, {}, true, true, { keelApproves: true });
  dialog.answer = async () => CONFIRM_BUTTON;
  const upstream = box.initRepo('upstream');
  const origin = path.join(box.dir, 'origin.git');
  box.fixtureGit(box.dir, 'clone', '-q', '--bare', upstream, origin);
  const clone = path.join(box.dir, 'clone');
  box.fixtureGit(box.dir, 'clone', '-q', '--single-branch', origin, clone);
  const added = await controller.addProjectFrom(clone);
  assert.ok(added.ok);
  const created = await controller.createWorktree(added.project.id, 'origin/main', 'task-s');
  assert.ok(created.ok);
  box.commitFile(created.path, 'a.txt', 'one\n');
  const worktreeId = controller.snapshot().projects[0]!.worktrees.find((candidate) => candidate.path === created.path)!.id;
  assert.deepEqual(await controller.openPullRequest(worktreeId), { ok: false, error: 'No pull request opened: task-s is not on origin yet; push it first' });

  assert.equal((await controller.pushWorktree(worktreeId)).ok, true);
  assert.equal(box.fixtureGit(clone, 'for-each-ref', 'refs/remotes/origin/task-s'), '');
  box.fixtureGit(clone, 'remote', 'set-url', 'origin', 'git@github.com:owner/web-app.git');
  assert.deepEqual(await controller.openPullRequest(worktreeId), { ok: true, url: 'https://github.com/owner/web-app/pull/12' });

  box.commitFile(created.path, 'b.txt', 'two\n');
  assert.deepEqual(await controller.openPullRequest(worktreeId), { ok: false, error: 'No pull request opened: origin has another commit for task-s; push the approved commit first' });
});

test('past chats of a worktree are listed newest first with one-line titles, without the tabs already open; one opens as an ended chat tab holding its history, ready to resume', async (t) => {
  const { box, controller, sessions, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktree = added.project.worktrees[0]!;
  const older = '11111111-1111-4111-8111-111111111111';
  const newer = '22222222-2222-4222-8222-222222222222';
  saved.listed = [
    { sessionId: older, summary: 'Fix the login\nredirect', lastModified: 1000 },
    { sessionId: newer, summary: '', lastModified: 2000 },
  ];
  saved.ids = new Set([older, newer]);
  saved.history = [{ kind: 'message', id: 'h1', author: 'You', text: 'Fix the login redirect' }];
  assert.deepEqual(await controller.pastChats(worktree.id), {
    kind: 'read',
    chats: [
      { sessionId: newer, title: PAST_CHAT_UNTITLED, lastModified: 2000 },
      { sessionId: older, title: 'Fix the login redirect', lastModified: 1000 },
    ],
  });
  assert.deepEqual(saved.listedFor, [[worktree.path, PAST_CHATS_LIMIT]]);

  const opened = await controller.openPastChat(worktree.id, older);
  assert.ok(opened.ok);
  assert.deepEqual([opened.session.id, opened.session.kind, opened.session.label, opened.session.state.phase, opened.session.resumable], [older, 'chat', 'Chat 1', 'ended', true]);
  assert.deepEqual(sessions.chatItems(older), saved.history);
  assert.deepEqual((await controller.pastChats(worktree.id)), { kind: 'read', chats: [{ sessionId: newer, title: PAST_CHAT_UNTITLED, lastModified: 2000 }] });
  assert.deepEqual(await controller.openPastChat(worktree.id, older), { ok: false, error: PAST_CHAT_NOT_LISTED_ERROR });
});

test('past chats left empty by the open tabs are an error when another transcript may not be read, and not when only an open tab has the unreadable one', async (t) => {
  const { box, controller, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktreeId = added.project.worktrees[0]!.id;
  const open = '11111111-1111-4111-8111-111111111111';
  const closed = '22222222-2222-4222-8222-222222222222';
  saved.listed = [{ sessionId: open, summary: 'Fix the login redirect', lastModified: 1000 }];
  saved.ids = new Set([open]);
  assert.ok((await controller.openPastChat(worktreeId, open)).ok);
  assert.deepEqual(await controller.pastChats(worktreeId), { kind: 'read', chats: [] });

  saved.unreadableTranscripts = [open];
  assert.deepEqual(await controller.pastChats(worktreeId), { kind: 'read', chats: [] });
  saved.unreadableTranscripts = [open, closed];
  assert.deepEqual(await controller.pastChats(worktreeId), { kind: 'failed', error: 'transcript unreadable' });
});

test('a past chat opens only if the fresh listing of that worktree names it; an unknown worktree, an unreadable listing and a config dir binnacle does not read all say so', async (t) => {
  const { box, controller, sessions, saved } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  const worktreeId = added.project.worktrees[0]!.id;
  const elsewhere = '33333333-3333-4333-8333-333333333333';
  saved.ids = new Set([elsewhere]);
  assert.deepEqual(await controller.openPastChat(worktreeId, elsewhere), { ok: false, error: PAST_CHAT_NOT_LISTED_ERROR });
  assert.deepEqual(await controller.openPastChat('w404', elsewhere), { ok: false, error: 'Unknown worktree' });
  assert.deepEqual(await controller.pastChats('w404'), { kind: 'failed', error: 'Unknown worktree' });
  saved.unreadable = true;
  assert.deepEqual(await controller.pastChats(worktreeId), { kind: 'failed', error: 'transcript unreadable' });
  assert.deepEqual(sessions.views(), []);

  const off = controllerFor(t, {}, true, true, { savedSessionsOff: true });
  const offAdded = await off.controller.addProjectFrom(off.box.initRepo('web-app'));
  assert.ok(offAdded.ok);
  assert.deepEqual(await off.controller.pastChats(offAdded.project.worktrees[0]!.id), { kind: 'off' });
  assert.deepEqual(await off.controller.openPastChat(offAdded.project.worktrees[0]!.id, elsewhere), { ok: false, error: PAST_CHAT_NOT_LISTED_ERROR });
});

test('the shown tab count is unknown once the shown worktree is no longer in a project', async (t) => {
  const { box, controller } = controllerFor(t);
  const added = await controller.addProjectFrom(box.initRepo('web-app'));
  assert.ok(added.ok);
  assert.equal(controller.setSelection(added.project.worktrees[0]!.id, null), true);
  assert.equal(controller.shownTabCount(), 0);
  await controller.removeProject(added.project.id);
  assert.equal(controller.shownTabCount(), null);
});
