import type { ChatAuth } from '../../shared/auth.ts';
import type { ChatControls, ChatItem, ChatUsage } from '../../shared/chat.ts';
import type { SessionDelivery } from '../../shared/delivery.ts';
import type { CloseHold, OpenTabKind, SessionKind, SessionState, SettingsFinding } from '../../shared/ipc.ts';
import type { ChatSession, ChatSessionEvents, ChatSessionRequest } from '../chat/chatSession.ts';
import type { SessionsAccess } from '../chat/sessionReport.ts';
import type { SessionCoordination } from '../chat/sessionSend.ts';
import type { Transcript } from '../chat/transcript.ts';
import type { CodexWrites } from '../codex/codexWrites.ts';
import type { CodexSessionEvents, CodexSessionRequest } from '../codex/codexSession.ts';
import type { ForegroundReader } from '../processControl.ts';
import type { WorktreeProgress } from '../progressNotes.ts';
import type { PtySpawner } from '../pty.ts';
import type { SettingsWatchHandlers } from '../settingsEnv.ts';
import type { ShellTabReading } from '../shellOutput.ts';
import type { SpawnEnv } from '../spawnEnv.ts';
import type { TerminalHooks } from '../terminalHooks.ts';

export interface AgentPlace {
  worktreeId: string;
  cwd: string;
  env: SpawnEnv;
}

export interface PtySize {
  cols: number;
  rows: number;
}

export interface WatchedSettings {
  settingsFiles?: readonly string[];
  keelPluginFiles?: readonly string[];
  keelUserSettingsFile?: string | null;
}

export type TerminalRequest = AgentPlace & PtySize & WatchedSettings & { claudePath: string };
export type ShellRequest = AgentPlace & PtySize & { shellPath: string };
export type ChatRequest = AgentPlace & WatchedSettings & { claudePath: string; byTool?: boolean };
export type CodexRequest = AgentPlace & { codexPath: string; writes: CodexWrites; byTool?: boolean };

export interface AgentRequests {
  terminal: TerminalRequest;
  chat: ChatRequest;
  shell: ShellRequest;
  codex: CodexRequest;
}

export interface SettingsWatchScope {
  keelPluginFiles: readonly string[];
  keelUserSettingsFile: string | null;
}

export type SettingsWatchStarter = (files: readonly string[], handlers: SettingsWatchHandlers, scope: SettingsWatchScope) => () => void;
export type ChatStarter = (request: ChatSessionRequest, events: ChatSessionEvents) => ChatSession;
export type CodexStarter = (request: CodexSessionRequest, events: CodexSessionEvents) => Transcript;

export interface AgentDeps {
  spawnPty: PtySpawner;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
  watchSettings?: SettingsWatchStarter;
  startChat?: ChatStarter;
  startCodex?: CodexStarter;
  readForeground?: ForegroundReader;
  progress?: Pick<WorktreeProgress, 'view' | 'add' | 'file'>;
  terminalHooks?: Pick<TerminalHooks, 'listen'>;
}

export interface OpenPlace {
  cwd: string;
  kind: OpenTabKind;
  codexThreadId?: string;
  byTool?: true;
}

export interface AgentTab {
  readonly id: string;
  readonly worktreeId: string;
  readonly label: string;
  readonly sessions: SessionsAccess;
  readonly coordination: SessionCoordination | null;
  isOpen(): boolean;
  state(): SessionState;
  setState(state: SessionState): void;
  failToStart(message: string): void;
  processStarted(pid: number): void;
  processEnded(pid: number): void;
  endProcess(): void;
  stopBySettings(finding: SettingsFinding): void;
  permissionsOrHooksChanged(file: string): void;
  recordOpen(place: OpenPlace): void;
  notePrompted(): void;
  shellTabs(lines: number): ShellTabReading[];
  data(data: string): void;
  item(item: ChatItem): void;
  auth(auth: ChatAuth): void;
  controls(controls: ChatControls): void;
  usage(usage: ChatUsage): void;
  delivery(delivery: SessionDelivery): void;
}

export interface SavedAgent {
  codexThreadId: string | null;
  byTool: boolean;
}

export interface Agent<Request> {
  readonly pid: number | null;
  isLive(): boolean;
  canResume(): boolean;
  start(request: Request): void;
  resume(request: Request, history: readonly ChatItem[]): void;
  restore?(saved: SavedAgent): void;
  release(): void;
  transcript?(): Transcript | null;
  write?(data: string): void;
  resize?(cols: number, rows: number): void;
  refresh?(): void;
  ownerTyped?(): boolean;
  closeHold?(): Promise<CloseHold | null>;
  shellReading?(lines: number): ShellTabReading | null;
}

export interface AgentAdapter<Request> {
  readonly name: string;
  readonly startState: SessionState;
  readonly numbering: 'lowest_free' | 'never_reused';
  readonly offersResume: boolean;
  readonly hangUpFirst: boolean;
  readonly takesOneTurnAtATime: boolean;
  unavailable(): string | null;
  open(tab: AgentTab): Agent<Request>;
}

export type AgentAdapters = { [Kind in SessionKind]: AgentAdapter<AgentRequests[Kind]> };

const OVER_PHASES: ReadonlySet<SessionState['phase']> = new Set(['ended', 'error', 'refused', 'stopped']);
const RESUMABLE_PHASES: ReadonlySet<SessionState['phase']> = new Set(['ended', 'error']);

export function isOver(state: SessionState): boolean {
  return OVER_PHASES.has(state.phase);
}

export function endedWhereItCanResume(state: SessionState): boolean {
  return RESUMABLE_PHASES.has(state.phase);
}

export function watchAgentSettings(deps: AgentDeps, tab: AgentTab, request: WatchedSettings): (() => void) | null {
  if (!request.settingsFiles || !deps.watchSettings) return null;
  const handlers: SettingsWatchHandlers = {
    finding: (finding) => tab.stopBySettings(finding),
    permissionsOrHooksChanged: (file) => tab.permissionsOrHooksChanged(file),
  };
  return deps.watchSettings(request.settingsFiles, handlers, { keelPluginFiles: request.keelPluginFiles ?? [], keelUserSettingsFile: request.keelUserSettingsFile ?? null });
}
