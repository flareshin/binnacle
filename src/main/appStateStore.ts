import type { ClaudeChoiceSave } from './claudeChoice.ts';
import path from 'node:path';
import { isCodexThreadId } from './codex/codexEvents.ts';
import { DATA_DIR_NAMES, type DataDirChange, type DataDirValues, type OpenTabKind } from '../shared/ipc.ts';
import { storedDrawerHeight } from '../shared/drawerHeight.ts';
import { DEFAULT_PANE_WIDTHS, isStoredPaneWidth, PANE_SIDES, type PaneSide, type StoredPaneWidths } from '../shared/paneWidths.ts';
import { isMacText, PROCESS_ONLY_CONFIRMATION_KEY, type ConfirmationKey, type ConfirmationKind } from './confirmationKey.ts';
import { isSessionId } from './ipcArgs.ts';
import { DEFAULT_PREFERENCES, preferencesFromStored, type Preferences } from '../shared/preferences.ts';
import { storedRegistryRows, type RegistryRows } from '../shared/registryRows.ts';
import { readJsonFile, writeJsonFileAtomic } from './jsonFile.ts';
import type { Logger } from './log.ts';
import type { OpenTabs } from './sessionManager.ts';
import { isCredentialHelperKey, type PinnedCredentialHelper } from './settingsEnv.ts';

export const STATE_FILE = 'state.json';
export const LEGACY_STATE_FILE = 'observed.json';
const FORMAT_VERSION = 1;
export const SELECTION_SAVE_DELAY_MS = 400;

export interface SaveTimer {
  set(run: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

export interface DelayedSave {
  timer: SaveTimer;
  failed(message: string): void;
}

const SYSTEM_SAVE_TIMER: SaveTimer = { set: (run, delayMs) => setTimeout(run, delayMs), clear: (handle) => clearTimeout(handle as NodeJS.Timeout) };
const WARNED_DELAYED_SAVE: DelayedSave = { timer: SYSTEM_SAVE_TIMER, failed: (message) => process.emitWarning(`${STATE_FILE} not written: ${message}`) };

export function loggedDelayedSave(log: Logger, file: string): DelayedSave {
  return { timer: SYSTEM_SAVE_TIMER, failed: (message) => log('state.save_failed', { file, message }) };
}

export interface SpawnRecord {
  pid: number;
  startedAt: string;
  sessionId: string;
}

export const MAX_SESSION_LABEL_CHARS = 80;
export const MAX_OPEN_SESSION_RECORDS = 64;
export const MAX_COLLAPSED_PROJECTS = 256;
export const MAX_ARCHIVED_WORKTREES = 1024;

export interface OpenSessionRecord {
  sessionId: string;
  worktreePath: string;
  kind: OpenTabKind;
  label: string;
  codexThreadId?: string;
  byTool?: true;
}

export interface StoredSelection {
  worktreePath: string;
  sessionId: string | null;
}

export interface AppState {
  confirmedDataDirs: DataDirValues | null;
  lastSeenDataDirs: DataDirValues | null;
  confirmedPluginDirs: string | null;
  chosenClaudePath: string | null;
  confirmedCredentialHelpers: PinnedCredentialHelper[];
  spawned: SpawnRecord[];
  worktreeBases: Record<string, string>;
  paneWidths: StoredPaneWidths;
  diffDrawerHeight: number | null;
  keelSetupSeen: boolean;
  openSessions: OpenSessionRecord[];
  preferences: Preferences;
  selection: StoredSelection | null;
  collapsedProjects: string[];
  archivedWorktrees: string[];
  lastSeenRegistryRows: RegistryRows | null;
}

type ConfirmedField = 'confirmedDataDirs' | 'confirmedPluginDirs' | 'chosenClaudePath' | 'confirmedCredentialHelpers';
type UnconfirmedState = Omit<AppState, ConfirmedField>;

interface Confirmation<T> {
  record: T;
  mac: string | null;
  madeThisRun: boolean;
}

interface Confirmations {
  dataDirs: Confirmation<DataDirValues> | null;
  pluginDirs: Confirmation<string> | null;
  claudePath: Confirmation<string> | null;
  credentialHelpers: Confirmation<PinnedCredentialHelper>[];
}

export type ConfirmationStatus = 'none' | 'confirmed' | 'unsigned' | 'refused';

export interface ConfirmationCheck {
  dataDirs: ConfirmationStatus;
  pluginDirs: ConfirmationStatus;
  claudePath: ConfirmationStatus;
  credentialHelpers: Record<ConfirmationStatus, number>;
}

const EMPTY_STATE: UnconfirmedState = {
  lastSeenDataDirs: null,
  spawned: [],
  worktreeBases: {},
  paneWidths: { ...DEFAULT_PANE_WIDTHS },
  diffDrawerHeight: null,
  keelSetupSeen: false,
  openSessions: [],
  preferences: { ...DEFAULT_PREFERENCES },
  selection: null,
  collapsedProjects: [],
  archivedWorktrees: [],
  lastSeenRegistryRows: null,
};
const SHA256_HEX = /^[0-9a-f]{64}$/;

export class AppStateStore {
  readonly #file: string;
  readonly #legacyFile: string;
  readonly #delayed: DelayedSave;
  #state: UnconfirmedState = structuredClone(EMPTY_STATE);
  #confirmations: Confirmations = noConfirmations();
  #key: ConfirmationKey = PROCESS_ONLY_CONFIRMATION_KEY;
  #pendingSave: unknown = null;

  constructor(dataDir: string, delayed: DelayedSave = WARNED_DELAYED_SAVE) {
    this.#file = path.join(dataDir, STATE_FILE);
    this.#legacyFile = path.join(dataDir, LEGACY_STATE_FILE);
    this.#delayed = delayed;
  }

  get file(): string {
    return this.#file;
  }

  load(): { ok: true } | { ok: false; error: string } {
    try {
      const stored = readJsonFile(this.#file) ?? readJsonFile(this.#legacyFile);
      if (stored === undefined) {
        this.#state = structuredClone(EMPTY_STATE);
        this.#confirmations = noConfirmations();
      } else ({ state: this.#state, confirmations: this.#confirmations } = parseState(stored));
      return { ok: true };
    } catch (error) {
      this.#state = structuredClone(EMPTY_STATE);
      this.#confirmations = noConfirmations();
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  useConfirmationKey(key: ConfirmationKey): ConfirmationCheck {
    this.#key = key;
    const { dataDirs, pluginDirs, claudePath, credentialHelpers } = this.#confirmations;
    const counts: Record<ConfirmationStatus, number> = { none: 0, confirmed: 0, unsigned: 0, refused: 0 };
    for (const helper of credentialHelpers) counts[this.#status('credential_helper', helper, helperRecord)]++;
    return { dataDirs: this.#status('data_dirs', dataDirs, dataDirsRecord), pluginDirs: this.#status('plugin_dirs', pluginDirs, pluginDirsRecord), claudePath: this.#status('claude_path', claudePath, claudePathRecord), credentialHelpers: counts };
  }

  get confirmationStorage() {
    return this.#key.storage;
  }

  get pendingConfirmationSave() {
    return this.#key.pendingSave;
  }

  state(): AppState {
    const { dataDirs, pluginDirs, claudePath, credentialHelpers } = this.#confirmations;
    return structuredClone({
      ...this.#state,
      confirmedDataDirs: this.#holds('data_dirs', dataDirs, dataDirsRecord) ? dataDirs!.record : null,
      confirmedPluginDirs: this.#holds('plugin_dirs', pluginDirs, pluginDirsRecord) ? pluginDirs!.record : null,
      chosenClaudePath: this.#holds('claude_path', claudePath, claudePathRecord) ? claudePath!.record : null,
      confirmedCredentialHelpers: credentialHelpers.filter((helper) => this.#holds('credential_helper', helper, helperRecord)).map((helper) => helper.record),
    });
  }

  seeDataDirs(current: DataDirValues | null): DataDirChange[] {
    const changes = dataDirChanges(this.#state.lastSeenDataDirs, current);
    if (current !== null) {
      this.#state.lastSeenDataDirs = { ...current };
      this.#save();
    }
    return changes;
  }

  confirmDataDirs(values: DataDirValues): void {
    this.#confirmations.dataDirs = this.#confirmedNow('data_dirs', { ...values }, dataDirsRecord);
    this.#save();
  }

  dataDirsConfirmedFor(values: DataDirValues): boolean {
    const confirmed = this.state().confirmedDataDirs;
    return confirmed !== null && DATA_DIR_NAMES.every((name) => (confirmed[name] ?? null) === (values[name] ?? null));
  }

  confirmPluginDirs(value: string): void {
    this.#confirmations.pluginDirs = this.#confirmedNow('plugin_dirs', value, pluginDirsRecord);
    this.#save();
  }

  chooseClaude(file: string): ClaudeChoiceSave {
    if (!this.#key.keptAcrossRuns) return 'unsigned';
    const chosen = this.#confirmedNow('claude_path', file, claudePathRecord);
    if (chosen.mac === null) return 'unsigned';
    const before = this.#confirmations.claudePath;
    this.#confirmations.claudePath = chosen;
    try {
      this.#save();
    } catch {
      this.#confirmations.claudePath = before;
      return 'not_written';
    }
    return 'saved';
  }

  clearClaudeChoice(): boolean {
    const before = this.#confirmations.claudePath;
    this.#confirmations.claudePath = null;
    try {
      this.#save();
    } catch {
      this.#confirmations.claudePath = before;
      return false;
    }
    return true;
  }

  pinCredentialHelper(pinned: PinnedCredentialHelper): void {
    const others = this.#confirmations.credentialHelpers.filter((entry) => entry.record.file !== pinned.file || entry.record.key !== pinned.key);
    this.#confirmations.credentialHelpers = [...others, this.#confirmedNow('credential_helper', { file: pinned.file, key: pinned.key, sha256: pinned.sha256 }, helperRecord)];
    this.#save();
  }

  #confirmedNow<T>(kind: ConfirmationKind, record: T, signed: (record: T) => unknown): Confirmation<T> {
    return { record, mac: this.#key.sign(kind, signed(record)), madeThisRun: true };
  }

  #holds<T>(kind: ConfirmationKind, confirmation: Confirmation<T> | null, signed: (record: T) => unknown): boolean {
    return confirmation !== null && (confirmation.madeThisRun || this.#key.verifies(kind, signed(confirmation.record), confirmation.mac));
  }

  #status<T>(kind: ConfirmationKind, confirmation: Confirmation<T> | null, signed: (record: T) => unknown): ConfirmationStatus {
    if (confirmation === null) return 'none';
    if (this.#holds(kind, confirmation, signed)) return 'confirmed';
    return confirmation.mac === null ? 'unsigned' : 'refused';
  }

  addSpawn(record: SpawnRecord): void {
    this.#state.spawned = [...this.#state.spawned.filter((existing) => existing.pid !== record.pid), record];
    this.#save();
  }

  removeSpawn(pid: number): void {
    if (!this.#state.spawned.some((record) => record.pid === pid)) return;
    this.#state.spawned = this.#state.spawned.filter((record) => record.pid !== pid);
    this.#save();
  }

  recordWorktreeBase(worktreePath: string, baseRef: string): void {
    this.#state.worktreeBases = { ...this.#state.worktreeBases, [worktreePath]: baseRef };
    this.#save();
  }

  worktreeBase(worktreePath: string): string | null {
    return Object.hasOwn(this.#state.worktreeBases, worktreePath) ? this.#state.worktreeBases[worktreePath]! : null;
  }

  forgetWorktreeBase(worktreePath: string): void {
    if (!Object.hasOwn(this.#state.worktreeBases, worktreePath)) return;
    const { [worktreePath]: _forgotten, ...rest } = this.#state.worktreeBases;
    this.#state.worktreeBases = rest;
    this.#save();
  }

  setPaneWidth(side: PaneSide, px: number | null): void {
    this.#state.paneWidths = { ...this.#state.paneWidths, [side]: px };
    this.#save();
  }

  setDiffDrawerHeight(px: number | null): void {
    this.#state.diffDrawerHeight = px;
    this.#save();
  }

  setPreferences(preferences: Preferences): void {
    this.#state.preferences = { ...preferences };
    this.#save();
  }

  setSelection(selection: StoredSelection): void {
    const current = this.#state.selection;
    if (current !== null && current.worktreePath === selection.worktreePath && current.sessionId === selection.sessionId) return;
    this.#state.selection = { ...selection };
    this.#saveSoon();
  }

  setProjectCollapsed(projectRoot: string, collapsed: boolean): void {
    const current = this.#state.collapsedProjects;
    if (current.includes(projectRoot) === collapsed) return;
    this.#state.collapsedProjects = withPathListed(current, projectRoot, collapsed, MAX_COLLAPSED_PROJECTS);
    this.#save();
  }

  setWorktreeArchived(worktreePath: string, archived: boolean): void {
    const current = this.#state.archivedWorktrees;
    if (current.includes(worktreePath) === archived) return;
    this.#state.archivedWorktrees = withPathListed(current, worktreePath, archived, MAX_ARCHIVED_WORKTREES);
    this.#save();
  }

  rememberRegistryRows(rows: RegistryRows): void {
    this.#state.lastSeenRegistryRows = structuredClone(rows);
    this.#save();
  }

  flush(): void {
    if (this.#pendingSave === null) return;
    this.#saveReportingFailure();
  }

  markKeelSetupSeen(): void {
    if (this.#state.keelSetupSeen) return;
    this.#state.keelSetupSeen = true;
    this.#save();
  }

  rememberOpenSession(record: OpenSessionRecord): void {
    const others = this.#state.openSessions.filter((existing) => existing.sessionId !== record.sessionId);
    this.#state.openSessions = [...others, { ...record }].slice(-MAX_OPEN_SESSION_RECORDS);
    this.#save();
  }

  forgetOpenSession(sessionId: string): void {
    if (!this.#state.openSessions.some((record) => record.sessionId === sessionId)) return;
    this.#state.openSessions = this.#state.openSessions.filter((record) => record.sessionId !== sessionId);
    this.#save();
  }

  clearSpawns(): void {
    this.#state.spawned = [];
    this.#save();
  }

  #saveSoon(): void {
    if (this.#pendingSave !== null) this.#delayed.timer.clear(this.#pendingSave);
    this.#pendingSave = this.#delayed.timer.set(() => this.#saveReportingFailure(), SELECTION_SAVE_DELAY_MS);
  }

  #saveReportingFailure(): void {
    try {
      this.#save();
    } catch (error) {
      this.#delayed.failed(error instanceof Error ? error.message : String(error));
    }
  }

  #save(): void {
    if (this.#pendingSave !== null) this.#delayed.timer.clear(this.#pendingSave);
    this.#pendingSave = null;
    const { dataDirs, pluginDirs, claudePath, credentialHelpers } = this.#confirmations;
    writeJsonFileAtomic(this.#file, {
      version: FORMAT_VERSION,
      ...this.#state,
      confirmedDataDirs: dataDirs?.record ?? null,
      confirmedDataDirsMac: dataDirs?.mac ?? null,
      confirmedPluginDirs: pluginDirs?.record ?? null,
      confirmedPluginDirsMac: pluginDirs?.mac ?? null,
      chosenClaudePath: claudePath?.record ?? null,
      chosenClaudePathMac: claudePath?.mac ?? null,
      confirmedCredentialHelpers: credentialHelpers.map((helper) => ({ ...helper.record, mac: helper.mac })),
    });
  }
}

function noConfirmations(): Confirmations {
  return { dataDirs: null, pluginDirs: null, claudePath: null, credentialHelpers: [] };
}

function dataDirsRecord(values: DataDirValues): Record<string, string | null> {
  return Object.fromEntries(DATA_DIR_NAMES.map((name) => [name, values[name] ?? null]));
}

function pluginDirsRecord(value: string): { value: string } {
  return { value };
}

function claudePathRecord(file: string): { path: string } {
  return { path: file };
}

function helperRecord(pinned: PinnedCredentialHelper): PinnedCredentialHelper {
  return { file: pinned.file, key: pinned.key, sha256: pinned.sha256 };
}

function loadedConfirmation<T>(record: T | null, mac: unknown): Confirmation<T> | null {
  return record === null ? null : { record, mac: isMacText(mac) ? mac : null, madeThisRun: false };
}

export function openTabsIn(store: AppStateStore): OpenTabs {
  return {
    opened: (tab) => store.rememberOpenSession({ sessionId: tab.sessionId, worktreePath: tab.cwd, kind: tab.kind, label: tab.label, ...(tab.codexThreadId !== undefined && { codexThreadId: tab.codexThreadId }), ...(tab.byTool === true && { byTool: true }) }),
    closed: (sessionId) => store.forgetOpenSession(sessionId),
  };
}

export function dataDirChanges(previous: DataDirValues | null, current: DataDirValues | null): DataDirChange[] {
  if (previous === null || current === null) return [];
  return DATA_DIR_NAMES.filter((name) => (previous[name] ?? null) !== (current[name] ?? null)).map((name) => ({
    name,
    previous: previous[name] ?? null,
    current: current[name] ?? null,
  }));
}

function parseState(stored: unknown): { state: UnconfirmedState; confirmations: Confirmations } {
  if (typeof stored !== 'object' || stored === null) throw new Error(`${STATE_FILE} is not an object`);
  const raw = stored as Record<string, unknown>;
  if (raw.version !== FORMAT_VERSION) throw new Error(`${STATE_FILE} has version ${String(raw.version)}`);
  return { state: parseUnconfirmedState(raw), confirmations: parseConfirmations(raw) };
}

function parseConfirmations(raw: Record<string, unknown>): Confirmations {
  const helpers = Array.isArray(raw.confirmedCredentialHelpers) ? raw.confirmedCredentialHelpers.filter(isPinnedCredentialHelper) : [];
  return {
    dataDirs: loadedConfirmation(parseDataDirs(raw.confirmedDataDirs), raw.confirmedDataDirsMac),
    pluginDirs: loadedConfirmation(typeof raw.confirmedPluginDirs === 'string' ? raw.confirmedPluginDirs : null, raw.confirmedPluginDirsMac),
    claudePath: loadedConfirmation(typeof raw.chosenClaudePath === 'string' ? raw.chosenClaudePath : null, raw.chosenClaudePathMac),
    credentialHelpers: helpers.map((helper) => loadedConfirmation(helperRecord(helper), (helper as PinnedCredentialHelper & { mac?: unknown }).mac)!),
  };
}

function parseUnconfirmedState(raw: Record<string, unknown>): UnconfirmedState {
  return {
    lastSeenDataDirs: parseDataDirs(raw.lastSeenDataDirs),
    spawned: Array.isArray(raw.spawned) ? raw.spawned.filter(isSpawnRecord) : [],
    worktreeBases: parseWorktreeBases(raw.worktreeBases),
    paneWidths: parsePaneWidths(raw.paneWidths),
    diffDrawerHeight: storedDrawerHeight(raw.diffDrawerHeight),
    keelSetupSeen: raw.keelSetupSeen === true,
    openSessions: Array.isArray(raw.openSessions) ? raw.openSessions.filter(isOpenSessionRecord).slice(-MAX_OPEN_SESSION_RECORDS) : [],
    preferences: preferencesFromStored(raw.preferences),
    selection: isStoredSelection(raw.selection) ? { worktreePath: raw.selection.worktreePath, sessionId: raw.selection.sessionId } : null,
    collapsedProjects: parseAbsolutePaths(raw.collapsedProjects, MAX_COLLAPSED_PROJECTS),
    archivedWorktrees: parseAbsolutePaths(raw.archivedWorktrees, MAX_ARCHIVED_WORKTREES),
    lastSeenRegistryRows: storedRegistryRows(raw.lastSeenRegistryRows),
  };
}

function parsePaneWidths(value: unknown): StoredPaneWidths {
  if (typeof value !== 'object' || value === null) return { ...DEFAULT_PANE_WIDTHS };
  const stored = value as Record<string, unknown>;
  const width = (side: PaneSide) => (isStoredPaneWidth(side, stored[side]) ? stored[side] : null);
  return Object.fromEntries(PANE_SIDES.map((side) => [side, width(side)])) as StoredPaneWidths;
}

function withPathListed(paths: readonly string[], listedPath: string, listed: boolean, cap: number): string[] {
  return listed ? [...paths, listedPath].slice(-cap) : paths.filter((kept) => kept !== listedPath);
}

function parseAbsolutePaths(value: unknown, cap: number): string[] {
  if (!Array.isArray(value)) return [];
  const paths = value.filter((listed): listed is string => typeof listed === 'string' && path.isAbsolute(listed));
  return [...new Set(paths)].slice(-cap);
}

function parseDataDirs(value: unknown): DataDirValues | null {
  if (typeof value !== 'object' || value === null) return null;
  const values: DataDirValues = {};
  for (const name of DATA_DIR_NAMES) {
    const entry = (value as Record<string, unknown>)[name];
    if (typeof entry === 'string') values[name] = entry;
  }
  return values;
}

function parseWorktreeBases(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].startsWith('refs/')));
}

function isPinnedCredentialHelper(value: unknown): value is PinnedCredentialHelper {
  if (typeof value !== 'object' || value === null) return false;
  const { file, key, sha256 } = value as Record<string, unknown>;
  return typeof file === 'string' && isCredentialHelperKey(key) && typeof sha256 === 'string' && SHA256_HEX.test(sha256);
}

function isOpenSessionRecord(value: unknown): value is OpenSessionRecord {
  if (typeof value !== 'object' || value === null) return false;
  const { sessionId, worktreePath, kind, label, codexThreadId, byTool } = value as Record<string, unknown>;
  if (!isSessionId(sessionId) || typeof worktreePath !== 'string' || !path.isAbsolute(worktreePath)) return false;
  if (typeof label !== 'string' || label.length === 0 || label.length > MAX_SESSION_LABEL_CHARS) return false;
  if (kind === 'codex') return isCodexThreadId(codexThreadId) && (byTool === undefined || byTool === true);
  return (kind === 'terminal' || kind === 'chat') && codexThreadId === undefined && byTool === undefined;
}

function isStoredSelection(value: unknown): value is StoredSelection {
  if (typeof value !== 'object' || value === null) return false;
  const { worktreePath, sessionId } = value as Record<string, unknown>;
  return typeof worktreePath === 'string' && path.isAbsolute(worktreePath) && (sessionId === null || isSessionId(sessionId));
}

function isSpawnRecord(value: unknown): value is SpawnRecord {
  if (typeof value !== 'object' || value === null) return false;
  const { pid, startedAt, sessionId } = value as Record<string, unknown>;
  return Number.isInteger(pid) && (pid as number) > 1 && typeof startedAt === 'string' && typeof sessionId === 'string';
}
