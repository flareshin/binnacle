import { setTimeout as sleepFor } from 'node:timers/promises';
import type { ChatAuth } from '../shared/auth.ts';
import type { ChatControls, ChatItem, ChatUsage } from '../shared/chat.ts';
import type { SessionDelivery } from '../shared/delivery.ts';
import { shellIsBusy, type CloseHold, type CreateSessionResult, type OpenTabKind, type SessionKind, type SessionState, type SessionView, type SettingsFinding, type StartRefusal } from '../shared/ipc.ts';
import { sameLiveState, TerminalActivity } from './activity.ts';
import type { ChatSession, ChatSessionEvents, ChatSessionRequest } from './chat/chatSession.ts';
import { readableItems, readTarget, type ReadTarget, type SessionRead, type SessionsAccess, type SessionSummary, type SessionWait } from './chat/sessionReport.ts';
import { codexAnsweringRefusal, startOutcome, unreachableTarget, type SendOutcome, type SendTarget, type SessionCoordination, type StartableKind, type StartOutcome, type TargetNow } from './chat/sessionSend.ts';
import { waitForTurnEnd } from './chat/sessionWait.ts';
import type { ProgressNotesAccess } from './chat/shellTool.ts';
import type { Transcript } from './chat/transcript.ts';
import type { CodexSessionEvents, CodexSessionRequest } from './codex/codexSession.ts';
import type { ForegroundReader } from './processControl.ts';
import { ShellBusyWatch } from './shellBusyWatch.ts';
import type { KillOptions, KillReport } from './processTree.ts';
import type { WorktreeProgress } from './progressNotes.ts';
import type { PtyProcess, PtySpawner } from './pty.ts';
import type { SettingsWatchHandlers } from './settingsEnv.ts';
import { ShellOutput, type ShellTabReading } from './shellOutput.ts';
import type { SpawnEnv } from './spawnEnv.ts';
import type { TerminalHook, TerminalHooks } from './terminalHooks.ts';

export const SESSION_CAP = 8;
const QUITTING_ERROR = 'binnacle is quitting';
export const NOT_RESUMABLE_ERROR = 'This session cannot be resumed';
const RESTORED_STATE: SessionState = { phase: 'ended', exitCode: 0 };
const RESUMABLE_PHASES: ReadonlySet<SessionState['phase']> = new Set(['ended', 'error']);
const LABEL_NUMBER = /(\d{1,6})$/;
const KIND_LABELS: Record<SessionKind, string> = { terminal: 'Agent terminal', chat: 'Chat', shell: 'Shell', codex: 'Codex' };
const LOGIN_SHELL_ARGS = ['-l'];

export interface SessionManagerDeps {
  spawnPty: PtySpawner;
  killTree: (pid: number, options: KillOptions) => Promise<KillReport>;
  now: () => number;
  sleep?: (ms: number) => Promise<void>;
  newSessionId: () => string;
  log: (event: string, fields: Record<string, unknown>) => void;
  watchSettings?: SettingsWatchStarter;
  records?: SpawnRecords;
  startChat?: ChatStarter;
  startCodex?: CodexStarter;
  openTabs?: OpenTabs;
  readForeground?: ForegroundReader;
  progress?: Pick<WorktreeProgress, 'view' | 'add' | 'file'>;
  startTabForChat?: TabStarter;
  terminalHooks?: Pick<TerminalHooks, 'listen'>;
}

export interface OpenTab {
  sessionId: string;
  cwd: string;
  kind: OpenTabKind;
  label: string;
  codexThreadId?: string;
}

export interface OpenTabs {
  opened(tab: OpenTab): void;
  closed(sessionId: string): void;
}

export type ChatStarter = (request: ChatSessionRequest, events: ChatSessionEvents) => ChatSession;

export type CodexStarter = (request: CodexSessionRequest, events: CodexSessionEvents) => Transcript;

export type TabStarter = (worktreeId: string, kind: StartableKind) => Promise<CreateSessionResult>;

export interface CreateCodexChatRequest {
  worktreeId: string;
  cwd: string;
  codexPath: string;
  env: SpawnEnv;
}

export interface SettingsWatchScope {
  keelPluginFiles: readonly string[];
  keelUserSettingsFile: string | null;
}

export type SettingsWatchStarter = (files: readonly string[], handlers: SettingsWatchHandlers, scope: SettingsWatchScope) => () => void;

export interface SpawnRecords {
  spawned(pid: number, sessionId: string): void;
  released(pid: number): void;
}

export interface SessionEvents {
  data(sessionId: string, data: string): void;
  state(sessionId: string, state: SessionState): void;
  chatItem?(sessionId: string, item: ChatItem): void;
  chatAuth?(sessionId: string): void;
  chatControls?(sessionId: string): void;
  chatUsage?(sessionId: string): void;
  chatDelivery?(sessionId: string, delivery: SessionDelivery): void;
  permissionsOrHooksChanged?(sessionId: string, file: string): void;
}

export interface CreateSessionRequest {
  worktreeId: string;
  cwd: string;
  claudePath: string;
  env: SpawnEnv;
  cols: number;
  rows: number;
  settingsFiles?: readonly string[];
  keelPluginFiles?: readonly string[];
  keelUserSettingsFile?: string | null;
}

type PtyPlace = Pick<CreateSessionRequest, 'cwd' | 'env' | 'cols' | 'rows'>;

export interface CreateShellRequest extends PtyPlace {
  worktreeId: string;
  shellPath: string;
}

export type RestartShellRequest = CreateShellRequest & { sessionId: string };
export type CreateChatRequest = Omit<CreateSessionRequest, 'cols' | 'rows'> & { byTool?: boolean };
export type ResumeSessionRequest = CreateSessionRequest & { sessionId: string };
export type ResumeChatRequest = CreateChatRequest & { sessionId: string };

export interface RestoreSessionRequest {
  sessionId: string;
  worktreeId: string;
  kind: OpenTabKind;
  label?: string;
  history: readonly ChatItem[];
  codexThreadId?: string;
}

interface Session {
  view: SessionView;
  pty: PtyProcess | null;
  chat: Transcript | null;
  transcript: Transcript | null;
  restoredHistory: readonly ChatItem[];
  codexThreadId: string | null;
  mayHaveConversation: boolean;
  size: [number, number] | null;
  activity: TerminalActivity;
  hook: TerminalHook | null;
  stopWatching: (() => void) | null;
  shellOutput: ShellOutput | null;
  shellBusy: ShellBusyWatch | null;
}

const TERMINAL_PHASES: ReadonlySet<SessionState['phase']> = new Set(['ended', 'error', 'refused', 'stopped']);

export class SessionManager {
  readonly #deps: SessionManagerDeps;
  readonly #events: SessionEvents;
  readonly #sessions = new Map<string, Session>();
  readonly #labelCounters = new Map<string, number>();
  readonly #pendingKills = new Set<Promise<void>>();
  readonly #worktreeOfSession = new Map<string, string>();
  readonly #promptedChatIds = new Set<string>();
  #closing = false;

  constructor(deps: SessionManagerDeps, events: SessionEvents) {
    this.#deps = deps;
    this.#events = events;
  }

  create(request: CreateSessionRequest): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const atCap = this.#capRefusal();
    if (atCap !== null) return { ok: false, error: atCap };

    const session = this.#addSession(request.worktreeId, 'terminal', { phase: 'starting' });
    this.#spawnTerminal(session, request, ['--session-id', session.view.id]);
    this.#recordOpenTab(session, request.cwd);
    return { ok: true, session: { ...session.view } };
  }

  createShell(request: CreateShellRequest): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const atCap = this.#capRefusal();
    if (atCap !== null) return { ok: false, error: atCap };

    const session = this.#addSession(request.worktreeId, 'shell', { phase: 'open' });
    this.#spawnInPty(session, request.shellPath, LOGIN_SHELL_ARGS, request);
    return { ok: true, session: { ...session.view } };
  }

  restartShell(request: RestartShellRequest): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const session = this.#sessions.get(request.sessionId);
    if (!session || !isEndedShell(session) || session.view.worktreeId !== request.worktreeId) return { ok: false, error: NOT_RESUMABLE_ERROR };
    const atCap = this.#capRefusal();
    if (atCap !== null) return { ok: false, error: atCap };

    session.shellBusy = new ShellBusyWatch();
    this.#setState(request.sessionId, session, { phase: 'open' });
    if (!this.#spawnInPty(session, request.shellPath, LOGIN_SHELL_ARGS, request)) this.#events.state(request.sessionId, session.view.state);
    this.#deps.log('shell.restarted', { sessionId: request.sessionId, cwd: request.cwd, started: session.pty !== null });
    return { ok: true, session: { ...session.view } };
  }

  createChat(request: CreateChatRequest): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    if (!this.#deps.startChat) return { ok: false, error: 'Chat is not available' };
    const atCap = this.#capRefusal();
    if (atCap !== null) return { ok: false, error: atCap };

    const session = this.#addSession(request.worktreeId, 'chat', { phase: 'starting' });
    this.#startChat(session, request, this.#deps.startChat, null);
    this.#recordOpenTab(session, request.cwd);
    this.#deps.log('chat.created', { sessionId: session.view.id, cwd: request.cwd });
    return { ok: true, session: { ...session.view } };
  }

  createCodexChat(request: CreateCodexChatRequest): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    if (!this.#deps.startCodex) return { ok: false, error: 'Codex is not available' };
    const atCap = this.#capRefusal();
    if (atCap !== null) return { ok: false, error: atCap };

    const session = this.#addSession(request.worktreeId, 'codex', { phase: 'starting' });
    this.#startCodex(session, request, this.#deps.startCodex);
    this.#deps.log('codex.created', { sessionId: session.view.id, cwd: request.cwd });
    return { ok: true, session: { ...session.view } };
  }

  resumeCodexChat(request: CreateCodexChatRequest & { sessionId: string }): CreateSessionResult {
    if (!this.#deps.startCodex) return { ok: false, error: 'Codex is not available' };
    const session = this.#resumableSession(request.sessionId, 'codex');
    if (typeof session === 'string') return { ok: false, error: session };
    this.#setState(request.sessionId, session, { phase: 'starting' });
    this.#startCodex(session, request, this.#deps.startCodex);
    this.#deps.log('codex.resumed', { sessionId: request.sessionId, cwd: request.cwd });
    return { ok: true, session: { ...session.view } };
  }

  #startCodex(session: Session, request: CreateCodexChatRequest, startCodex: CodexStarter): void {
    const id = session.view.id;
    const progressFile = this.#deps.progress?.file(request.worktreeId) ?? null;
    session.chat = session.transcript = startCodex(
      { sessionId: id, cwd: request.cwd, codexPath: request.codexPath, env: request.env, ...(progressFile !== null && { progressFile }), ...(session.codexThreadId !== null && { threadId: session.codexThreadId }) },
      {
        item: (item) => this.#events.chatItem?.(id, item),
        state: (state) => this.#setState(id, session, state),
        started: (pid) => this.#handleChatStarted(id, pid, 'codex'),
        exited: (pid) => this.#deps.records?.released(pid),
        auth: () => undefined,
        delivery: () => undefined,
        thread: (codexThreadId) => {
          session.codexThreadId = codexThreadId;
          this.#deps.openTabs?.opened({ sessionId: id, cwd: request.cwd, kind: 'codex', label: session.view.label, codexThreadId });
        },
      },
    );
  }

  restore(request: RestoreSessionRequest): SessionView | null {
    if (this.#closing || this.#sessions.has(request.sessionId)) return null;
    const session = this.#addSession(request.worktreeId, request.kind, RESTORED_STATE, { id: request.sessionId, label: request.label });
    session.restoredHistory = request.history;
    session.codexThreadId = request.codexThreadId ?? null;
    session.mayHaveConversation = request.kind !== 'codex' || session.codexThreadId !== null;
    if (request.kind === 'chat') this.#promptedChatIds.add(request.sessionId);
    this.#deps.log('session.restored', { sessionId: request.sessionId, worktreeId: request.worktreeId, kind: request.kind, historyItems: request.history.length });
    return isResumable(session) ? { ...session.view, resumable: true } : { ...session.view };
  }

  resume(request: ResumeSessionRequest): CreateSessionResult {
    const session = this.#resumableSession(request.sessionId, 'terminal');
    if (typeof session === 'string') return { ok: false, error: session };
    session.activity = new TerminalActivity();
    this.#setState(request.sessionId, session, { phase: 'starting' });
    this.#spawnTerminal(session, request, ['--resume', request.sessionId]);
    if (!session.pty) {
      session.mayHaveConversation = true;
      this.#events.state(request.sessionId, session.view.state);
    }
    this.#recordOpenTab(session, request.cwd);
    this.#deps.log('session.resumed', { sessionId: request.sessionId, cwd: request.cwd, started: session.pty !== null });
    return { ok: true, session: { ...session.view } };
  }

  resumeChat(request: ResumeChatRequest): CreateSessionResult {
    if (!this.#deps.startChat) return { ok: false, error: 'Chat is not available' };
    const session = this.#resumableSession(request.sessionId, 'chat');
    if (typeof session === 'string') return { ok: false, error: session };
    const history = this.chatItems(request.sessionId);
    this.#setState(request.sessionId, session, { phase: 'starting' });
    this.#startChat(session, request, this.#deps.startChat, { history });
    this.#recordOpenTab(session, request.cwd);
    this.#deps.log('chat.resumed', { sessionId: request.sessionId, cwd: request.cwd, historyItems: history.length });
    return { ok: true, session: { ...session.view } };
  }

  #recordOpenTab(session: Session, cwd: string): void {
    const kind = session.view.kind;
    if (!isLive(session) || kind === 'shell' || kind === 'codex') return;
    this.#deps.openTabs?.opened({ sessionId: session.view.id, cwd, kind, label: session.view.label });
  }

  #resumableSession(sessionId: string, kind: SessionKind): Session | string {
    if (this.#closing) return QUITTING_ERROR;
    const session = this.#sessions.get(sessionId);
    if (!session || session.view.kind !== kind || !isResumable(session)) return NOT_RESUMABLE_ERROR;
    return this.#capRefusal() ?? session;
  }

  #capRefusal(): string | null {
    const running = this.runningCount();
    return running >= SESSION_CAP ? `Session cap reached (${running}/${SESSION_CAP} running)` : null;
  }

  #spawnTerminal(session: Session, request: CreateSessionRequest, claudeArgs: string[]): void {
    const id = session.view.id;
    session.hook = this.#deps.terminalHooks?.listen((event) => {
      session.activity.noteEvent(event);
      this.#deps.log('session.hook', { sessionId: id, kind: event.kind });
      this.#refreshLivePhase(id);
    }) ?? null;
    const hookArgs = session.hook === null ? [] : ['--settings', session.hook.settings];
    if (!this.#spawnInPty(session, request.claudePath, [...claudeArgs, ...hookArgs], request)) {
      this.#stopHook(session);
      return;
    }
    this.#watchSettings(session.view.id, session, request.settingsFiles, { keelPluginFiles: request.keelPluginFiles ?? [], keelUserSettingsFile: request.keelUserSettingsFile ?? null });
  }

  #spawnInPty(session: Session, file: string, args: readonly string[], request: PtyPlace): boolean {
    const id = session.view.id;
    try {
      session.pty = this.#deps.spawnPty(file, args, {
        cwd: request.cwd,
        env: request.env,
        cols: request.cols,
        rows: request.rows,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      session.view.state = { phase: 'error', message };
      session.mayHaveConversation = false;
      this.#deps.log('session.spawn_failed', { sessionId: id, message });
      return false;
    }

    const pid = session.pty.pid;
    session.size = [request.cols, request.rows];
    this.#deps.log('session.spawned', { sessionId: id, pid, cwd: request.cwd, cols: request.cols, rows: request.rows });
    this.#deps.records?.spawned(pid, id);
    session.pty.onData((data) => this.#handleOutput(id, data));
    session.pty.onExit(({ exitCode, signal }) => this.#handleExit(id, pid, exitCode, signal));
    return true;
  }

  #startChat(session: Session, request: CreateChatRequest, startChat: ChatStarter, resume: { history: readonly ChatItem[] } | null): void {
    const id = session.view.id;
    session.chat = session.transcript = startChat(
      {
        sessionId: id,
        cwd: request.cwd,
        claudePath: request.claudePath,
        env: request.env,
        ...(resume ? { resume } : {}),
        readShellTabs: (lines) => this.shellTabs(session.view.worktreeId, lines),
        ...this.#progressNotesOf(session),
        sessions: this.#sessionsAccessOf(session),
        ...this.#coordinationOf(session, request.byTool !== true && resume === null),
      },
      {
        item: (item) => this.#events.chatItem?.(id, item),
        state: (state) => this.#handleChatState(id, state),
        started: (pid) => this.#handleChatStarted(id, pid, 'chat'),
        auth: (auth) => this.#handleChatAuth(id, auth),
        controls: (controls) => this.#handleChatControls(id, controls),
        usage: (usage) => this.#handleChatUsage(id, usage),
        delivery: (delivery) => this.#events.chatDelivery?.(id, delivery),
      },
    );
    this.#watchSettings(id, session, request.settingsFiles, { keelPluginFiles: request.keelPluginFiles ?? [], keelUserSettingsFile: request.keelUserSettingsFile ?? null });
  }

  #progressNotesOf(session: Session): { progress?: ProgressNotesAccess } {
    const progress = this.#deps.progress;
    if (progress === undefined) return {};
    const { worktreeId, label } = session.view;
    return { progress: { read: () => progress.view(worktreeId), add: (text) => progress.add(worktreeId, label, text) } };
  }

  #sessionsAccessOf(caller: Session): SessionsAccess {
    const callerId = caller.view.id;
    const worktreeId = caller.view.worktreeId;
    return {
      list: () => this.#sessionSummaries(worktreeId, callerId),
      read: (tab, items) => this.#readSession(worktreeId, callerId, tab, items),
      wait: (tab, items, seconds, signal) => this.#waitForSession(worktreeId, callerId, { tab, items, seconds, signal }),
    };
  }

  #sessionSummaries(worktreeId: string, callerId: string): SessionSummary[] {
    return this.#viewsIn(worktreeId).map((view) => ({ label: view.label, kind: view.kind, phase: view.state.phase, self: view.id === callerId }));
  }

  #readSession(worktreeId: string, callerId: string, tab: string, items: number): SessionRead {
    const chosen = this.#readTargetIn(worktreeId, callerId, tab);
    if (!chosen.ok) return chosen;
    return { ok: true, tab, ...readableItems(this.chatItems(chosen.target.id), items) };
  }

  #readTargetIn(worktreeId: string, callerId: string, tab: string) {
    const tabs = this.#viewsIn(worktreeId).map((view) => ({ id: view.id, label: view.label, kind: view.kind, self: view.id === callerId }));
    return readTarget(tabs, tab);
  }

  async #waitForSession(worktreeId: string, callerId: string, { tab, items, seconds, signal }: { tab: string; items: number; seconds: number; signal: AbortSignal }): Promise<SessionWait> {
    const chosen = this.#readTargetIn(worktreeId, callerId, tab);
    if (!chosen.ok) return chosen;
    const targetId = chosen.target.id;
    const end = await waitForTurnEnd({
      phaseOf: () => this.#sessions.get(targetId)?.view.state.phase ?? null,
      seconds,
      now: this.#deps.now,
      sleep: this.#deps.sleep ?? ((ms) => sleepFor(ms)),
      signal,
    });
    return { ok: true, tab, end, ...readableItems(this.chatItems(targetId), items) };
  }

  #coordinationOf(caller: Session, ownerStartedFresh: boolean): { coordination?: SessionCoordination } {
    const startTab = this.#deps.startTabForChat;
    if (startTab === undefined || !ownerStartedFresh) return {};
    const { id: callerId, worktreeId, label } = caller.view;
    return {
      coordination: {
        start: (kind) => this.#startTabFor(callerId, worktreeId, kind, startTab),
        target: (tab) => this.#sendTarget(worktreeId, callerId, tab),
        send: (target, message) => this.#sendFrom(callerId, worktreeId, label, target, message),
      },
    };
  }

  async #startTabFor(callerId: string, worktreeId: string, kind: StartableKind, startTab: TabStarter): Promise<StartOutcome> {
    const result = await startTab(worktreeId, kind);
    const outcome = startOutcome(result);
    this.#deps.log('session.started_by_chat', { callerId, kind, sessionId: result.ok ? result.session.id : null, started: outcome.ok });
    return outcome;
  }

  #sendTarget(worktreeId: string, callerId: string, tab: string): ReadTarget<SendTarget> {
    const tabs = this.#viewsIn(worktreeId).map((view) => ({ id: view.id, label: view.label, kind: view.kind, self: view.id === callerId }));
    const chosen = readTarget(tabs, tab, 'send');
    if (!chosen.ok) return chosen;
    const target: SendTarget = { id: chosen.target.id, label: chosen.target.label, kind: chosen.target.kind };
    const refusal = unreachableTarget(target, this.#targetNow(target.id), worktreeId);
    return refusal === null ? { ok: true, target } : { ok: false, error: refusal };
  }

  #sendFrom(callerId: string, worktreeId: string, sender: string, target: SendTarget, message: string): SendOutcome {
    const refusal = unreachableTarget(target, this.#targetNow(target.id), worktreeId);
    const taken = refusal === null && (this.#sessions.get(target.id)?.chat?.sendFromSession(sender, message) ?? false);
    this.#deps.log('session.sent_by_chat', { callerId, targetId: target.id, messageLength: message.length, sent: taken });
    if (refusal !== null) return { ok: false, error: refusal };
    if (!taken) return { ok: false, error: target.kind === 'codex' ? codexAnsweringRefusal(target.label) : `Not sent: "${target.label}" did not take the message.` };
    return { ok: true };
  }

  #targetNow(sessionId: string): TargetNow | null {
    const session = this.#sessions.get(sessionId);
    if (!session) return null;
    const { worktreeId, label, kind, state } = session.view;
    return { worktreeId, label, running: isLive(session), answering: kind === 'codex' && state.phase === 'working' };
  }

  #viewsIn(worktreeId: string): SessionView[] {
    return [...this.#sessions.values()].map(({ view }) => view).filter((view) => view.worktreeId === worktreeId);
  }

  chatItems(sessionId: string): ChatItem[] {
    const session = this.#sessions.get(sessionId);
    if (!session) return [];
    return session.transcript?.items() ?? [...session.restoredHistory];
  }

  chat(sessionId: string): Transcript | null {
    return this.#sessions.get(sessionId)?.transcript ?? null;
  }

  createRefused(worktreeId: string, kind: SessionKind, refusal: StartRefusal): CreateSessionResult {
    if (this.#closing) return { ok: false, error: QUITTING_ERROR };
    const session = this.#addSession(worktreeId, kind, { phase: 'refused', refusal });
    this.#deps.log('session.refused', { sessionId: session.view.id, worktreeId, refusal });
    return { ok: true, session: { ...session.view } };
  }

  async stopBySettings(sessionId: string, finding: SettingsFinding): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (!session || !isLive(session)) return;
    this.#deps.log('session.stopped_by_settings', { sessionId, finding });
    this.#setState(sessionId, session, { phase: 'stopped', finding });
    this.#deps.openTabs?.closed(sessionId);
    await this.#killPty(sessionId, session);
  }

  sessionsIn(worktreeIds: readonly string[]): SessionView[] {
    return this.views().filter((view) => worktreeIds.includes(view.worktreeId));
  }

  isRunning(sessionId: string): boolean {
    const session = this.#sessions.get(sessionId);
    return session !== undefined && isLive(session);
  }

  ownerTypedInto(sessionId: string): boolean {
    return this.#sessions.get(sessionId)?.activity.ownerTyped() ?? false;
  }

  write(sessionId: string, data: string): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.pty) return;
    session.activity.noteWritten(data, this.#deps.now());
    session.shellBusy?.noteActivity();
    session.pty.write(data);
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.pty) return;
    session.pty.resize(cols, rows);
    const from = session.size;
    if (from && from[0] === cols && from[1] === rows) return;
    session.size = [cols, rows];
    this.#deps.log('session.resized', { sessionId, from, to: [cols, rows] });
  }

  refreshEstimates(): void {
    for (const id of this.#sessions.keys()) {
      this.#refreshLivePhase(id);
      this.#refreshShellBusy(id);
    }
  }

  #refreshShellBusy(sessionId: string): void {
    const session = this.#sessions.get(sessionId);
    const readForeground = this.#deps.readForeground;
    if (!session?.pty || !session.shellBusy || !readForeground) return;
    const now = this.#deps.now();
    if (!session.shellBusy.readIsDue(now, shellIsBusy(session.view.state))) return;
    const { pty, shellBusy } = session;
    shellBusy.readStarted(now);
    void readForeground(pty.pid).then((foreground) => {
      shellBusy.readFinished();
      if (this.#sessions.get(sessionId) !== session || session.view.state.phase !== 'open') return;
      const busy = foreground.kind === 'running';
      if (busy === shellIsBusy(session.view.state)) return;
      this.#setState(sessionId, session, busy ? { phase: 'open', busy: true } : { phase: 'open' });
    });
  }

  async closeHold(sessionId: string): Promise<CloseHold | null> {
    const pty = this.#liveShellPty(sessionId);
    if (pty === null || !this.#deps.readForeground) return null;
    const read = await this.#deps.readForeground(pty.pid);
    if (read.kind === 'idle' || this.#liveShellPty(sessionId) !== pty) return null;
    return read;
  }

  #liveShellPty(sessionId: string): PtyProcess | null {
    const session = this.#sessions.get(sessionId);
    return session?.view.kind === 'shell' ? session.pty : null;
  }

  async close(sessionId: string): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    this.#sessions.delete(sessionId);
    this.#deps.openTabs?.closed(sessionId);
    await this.#killPty(sessionId, session);
  }

  async closeAll(): Promise<void> {
    this.#closing = true;
    const sessions = [...this.#sessions.entries()];
    this.#sessions.clear();
    for (const [id, session] of sessions) void this.#killPty(id, session);
    await Promise.allSettled([...this.#pendingKills]);
  }

  isQuitting(): boolean {
    return this.#closing;
  }

  runningCount(): number {
    return this.liveCount() + this.#pendingKills.size;
  }

  liveCount(): number {
    return [...this.#sessions.values()].filter(isLive).length;
  }

  liveShellCount(): number {
    return [...this.#sessions.values()].filter((session) => isLive(session) && session.view.kind === 'shell').length;
  }

  shellTabs(worktreeId: string, lines: number): ShellTabReading[] {
    const tabs: ShellTabReading[] = [];
    for (const { view, shellOutput } of this.#sessions.values()) {
      if (shellOutput === null || view.worktreeId !== worktreeId || view.state.phase === 'error') continue;
      tabs.push({ label: view.label, exitCode: view.state.phase === 'ended' ? view.state.exitCode : null, text: shellOutput.lastLines(lines) });
    }
    return tabs;
  }

  views(): SessionView[] {
    return [...this.#sessions.values()].map((session) => (isResumable(session) ? { ...session.view, resumable: true } : { ...session.view }));
  }

  liveRoots(): Array<{ sessionId: string; label: string; pid: number }> {
    return [...this.#sessions.values()].flatMap((session) => {
      const pid = session.pty?.pid ?? session.chat?.pid ?? null;
      return pid === null ? [] : [{ sessionId: session.view.id, label: session.view.label, pid }];
    });
  }

  worktreeOf(sessionId: string): string | undefined {
    return this.#worktreeOfSession.get(sessionId);
  }

  sessionIdsEverIn(worktreeId: string): string[] {
    return [...this.#worktreeOfSession].filter(([, owner]) => owner === worktreeId).map(([sessionId]) => sessionId);
  }

  promptedChatIdsEverIn(worktreeId: string): string[] {
    return this.sessionIdsEverIn(worktreeId).filter((sessionId) => this.#promptedChatIds.has(sessionId));
  }

  #addSession(worktreeId: string, kind: SessionKind, state: SessionState, restored?: { id: string; label?: string }): Session {
    const id = restored?.id ?? this.#deps.newSessionId();
    const label = restored?.label === undefined ? this.#nextLabel(worktreeId, kind) : this.#keepLabel(worktreeId, kind, restored.label);
    const session: Session = {
      view: { id, worktreeId, kind, label, state },
      pty: null,
      chat: null,
      transcript: null,
      restoredHistory: [],
      codexThreadId: null,
      mayHaveConversation: kind === 'terminal',
      size: null,
      activity: new TerminalActivity(),
      hook: null,
      stopWatching: null,
      shellOutput: kind === 'shell' ? new ShellOutput() : null,
      shellBusy: kind === 'shell' ? new ShellBusyWatch() : null,
    };
    this.#sessions.set(id, session);
    this.#worktreeOfSession.set(id, worktreeId);
    return session;
  }

  #watchSettings(sessionId: string, session: Session, files: readonly string[] | undefined, scope: SettingsWatchScope): void {
    if (!files || !this.#deps.watchSettings) return;
    const handlers: SettingsWatchHandlers = {
      finding: (finding) => void this.stopBySettings(sessionId, finding),
      permissionsOrHooksChanged: (file) => {
        this.#deps.log('session.permissions_or_hooks_changed', { sessionId, file });
        this.#events.permissionsOrHooksChanged?.(sessionId, file);
      },
    };
    session.stopWatching = this.#deps.watchSettings(files, handlers, scope);
  }

  #killPty(sessionId: string, session: Session): Promise<void> {
    const pid = this.#releasePty(session);
    if (pid === null) return Promise.resolve();
    const kill: Promise<void> = this.#deps
      .killTree(pid, { hangUpFirst: session.view.kind === 'shell' })
      .then(
        (report) => this.#deps.log('session.killed', { sessionId, pid, ...report }),
        (error: unknown) => this.#deps.log('session.kill_failed', { sessionId, pid, message: error instanceof Error ? error.message : String(error) }),
      )
      .finally(() => {
        this.#deps.records?.released(pid);
        this.#pendingKills.delete(kill);
      });
    this.#pendingKills.add(kill);
    return kill;
  }

  #stopHook(session: Session): void {
    session.hook?.stop();
    session.hook = null;
  }

  #releasePty(session: Session): number | null {
    this.#stopHook(session);
    session.stopWatching?.();
    session.stopWatching = null;
    const pid = session.pty?.pid ?? session.chat?.pid ?? null;
    session.chat?.close();
    session.pty = null;
    session.chat = null;
    return pid;
  }

  #handleChatStarted(sessionId: string, pid: number, kind: 'chat' | 'codex'): void {
    this.#deps.log('session.spawned', { sessionId, pid, kind });
    this.#deps.records?.spawned(pid, sessionId);
  }

  #handleChatAuth(sessionId: string, auth: ChatAuth): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.view.auth = auth;
    this.#events.chatAuth?.(sessionId);
  }

  #handleChatControls(sessionId: string, controls: ChatControls): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.view.controls = controls;
    this.#events.chatControls?.(sessionId);
  }

  #handleChatUsage(sessionId: string, usage: ChatUsage): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.view.usage = usage;
    this.#events.chatUsage?.(sessionId);
  }

  #handleChatState(sessionId: string, state: SessionState): void {
    const session = this.#sessions.get(sessionId);
    if (!session || TERMINAL_PHASES.has(session.view.state.phase)) return;
    if (state.phase === 'working') {
      this.#promptedChatIds.add(sessionId);
      session.mayHaveConversation = true;
    }
    this.#setState(sessionId, session, state);
    if (TERMINAL_PHASES.has(state.phase)) void this.#killPty(sessionId, session);
  }

  #handleOutput(sessionId: string, data: string): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.activity.noteOutput(this.#deps.now());
    session.shellOutput?.append(data);
    session.shellBusy?.noteActivity();
    this.#events.data(sessionId, data);
    this.#refreshLivePhase(sessionId);
  }

  #handleExit(sessionId: string, pid: number, exitCode: number, signal: number | undefined): void {
    const session = this.#sessions.get(sessionId);
    this.#deps.log('session.exited', { sessionId, exitCode, signal: signal ?? null, open: session !== undefined });
    if (!session) return;
    if (session.pty?.pid === pid) void this.#killPty(sessionId, session);
    if (!TERMINAL_PHASES.has(session.view.state.phase)) this.#setState(sessionId, session, { phase: 'ended', exitCode });
  }

  #refreshLivePhase(sessionId: string): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.pty || session.view.kind === 'shell') return;
    const state = session.activity.stateAt(this.#deps.now());
    if (!sameLiveState(session.view.state, state)) this.#setState(sessionId, session, state);
  }

  #setState(sessionId: string, session: Session, state: SessionState): void {
    session.view.state = state;
    this.#events.state(sessionId, state);
  }

  #nextLabel(worktreeId: string, kind: SessionKind): string {
    if (kind === 'shell') return `${KIND_LABELS.shell} ${lowestFreeNumber(this.#shellNumbersIn(worktreeId))}`;
    const key = `${kind}\u0000${worktreeId}`;
    const next = (this.#labelCounters.get(key) ?? 0) + 1;
    this.#labelCounters.set(key, next);
    return `${KIND_LABELS[kind]} ${next}`;
  }

  #shellNumbersIn(worktreeId: string): number[] {
    return [...this.#sessions.values()].filter(({ view }) => view.kind === 'shell' && view.worktreeId === worktreeId).map(({ view }) => Number(LABEL_NUMBER.exec(view.label)?.[1] ?? 0));
  }

  #keepLabel(worktreeId: string, kind: SessionKind, label: string): string {
    const key = `${kind}\u0000${worktreeId}`;
    const number = Number(LABEL_NUMBER.exec(label)?.[1] ?? 0);
    this.#labelCounters.set(key, Math.max(this.#labelCounters.get(key) ?? 0, number));
    return label;
  }
}

export function lowestFreeNumber(used: readonly number[]): number {
  let candidate = 1;
  while (used.includes(candidate)) candidate++;
  return candidate;
}

function isResumable(session: Session): boolean {
  return !isLive(session) && session.mayHaveConversation && RESUMABLE_PHASES.has(session.view.state.phase);
}

function isEndedShell(session: Session): boolean {
  return session.view.kind === 'shell' && session.view.state.phase === 'ended';
}

function isLive(session: Session): boolean {
  return session.pty !== null || session.chat !== null;
}
